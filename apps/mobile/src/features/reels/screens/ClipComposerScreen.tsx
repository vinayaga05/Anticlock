import { creatorRoute, finishCreation } from '@/shared/publishing/creationNavigation';
import React, { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  Image,
  ScrollView,
  useWindowDimensions,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useIsFocused, useNavigation, useNavigationState, useRoute, type RouteProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { MainTabParamList, RootStackParamList } from '@/shared/navigation/types';
import { ClipUploadSwipeContext } from '@/shared/navigation/ClipUploadSwipeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { VideoPlayer } from '@/features/video/components/VideoPlayer';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { ProfileSwitcherSheet, identityAvatarUrl } from '@/shared/publishing/ProfileSwitcherSheet';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import {
  discardContentDraft,
  ensureContentDraft,
  uploadContentMedia,
  UploadCancelledError,
  usePublishContentMutation,
} from '@/shared/api/publishingHooks';
import { usePublisherSelection } from '@/shared/publishing/usePublisherSelection';
import { useTheme } from '@/shared/hooks/useTheme';
import type { ClipSettings } from '@anticlock/contracts';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import type { PostVisibility } from '@/shared/data/flash/types';
import {
  coverFromExport,
  createCoverUploadFile,
  createVideoUploadFile,
  pickClipCover,
  pickClipSource,
  videoFromExport,
  type PickedClipCover,
  type PickedClipVideo,
} from '@/features/reels/media/clipMediaPicker';
import { STORAGE_KEYS } from '@/shared/constants';
import { storage } from '@/shared/services/storage';
import type { ClipExportResult } from '@anticlock/react-native-clip-editor';
import type { CreationMode } from '@/features/reels/components/CreationCameraShell';
import { ClipCameraScreen, ClipCameraSwipePreview } from '@/features/reels/camera/ClipCameraScreen';
import { ReelEditor, type ClipEditorTool } from '@/features/reels/components/ReelEditor';
import { CLIP_AUDIENCES, ClipComposerButton, ClipOptionRow, ClipPublishOptions, type ClipLocation, type ClipOption } from '@/features/reels/components/ClipPublishOptions';
import { ClipComposerPanel, ClipSuggestionGroup } from '@/features/reels/components/ClipComposerPanel';
import {
  MAX_CLIP_DURATION_MS,
  MAX_CLIP_SEGMENTS,
  buildEditMetadata,
  formatClock,
  createEditState,
  totalDurationMs,
  type ClipEditMetadata,
  type ClipEditState,
  type ClipSource,
} from '@/features/reels/editor/clipEditModel';
import {
  canCancelUpload,
  canRestoreClipPublisherDraft,
  matchesClipPublisher,
  normalizeHashtags,
  normalizeTaggedUserIds,
  uploadProgressPercent,
} from './clipComposerUtils';
import {
  parseDraft,
  serializeEdit,
  type ClipComposerDraftV2,
  type CoverMode,
  type RestoredDraft,
} from './clipComposerDraft';

type UploadPhase =
  | 'idle'
  | 'preparing'
  | 'video'
  | 'cover'
  | 'publishing'
  | 'complete'
  | 'error';

type UploadStatus = {
  phase: UploadPhase;
  progress: number;
  message?: string;
};

type HostedClipComposer = {
  focused: boolean;
  blockSwipe: ((blocked: boolean) => void) | null;
  close: () => void;
  finish: () => void;
  openCreator: (target: ReturnType<typeof creatorRoute>) => void;
};

function loadDraft(): RestoredDraft | null {
  const raw = storage.getString(STORAGE_KEYS.CLIP_COMPOSER_DRAFT);
  if (!raw) return null;
  try {
    return parseDraft(raw);
  } catch {
    storage.remove(STORAGE_KEYS.CLIP_COMPOSER_DRAFT);
    return null;
  }
}

function imageSource(source: string | number) {
  return typeof source === 'number' ? source : { uri: source };
}

function phaseTitle(status: UploadStatus) {
  if (status.message) return status.message;
  switch (status.phase) {
    case 'preparing':
    case 'video':
    case 'cover':
      return `Uploading… ${status.progress}%`;
    case 'publishing':
      return 'Posting…';
    case 'complete':
      return 'Posted';
    default:
      return '';
  }
}

export function ClipComposerScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, 'ClipComposer'>>();
  return <ClipComposer params={params} />;
}

export function ClipUploadTabScreen() {
  const focused = useIsFocused();
  const selected = useNavigationState(state => state.routes[state.index]?.name === 'ClipUpload');
  const navigation = useNavigation<BottomTabNavigationProp<MainTabParamList, 'ClipUpload'>>();
  const blockSwipe = useContext(ClipUploadSwipeContext);
  const [entered, setEntered] = useState(focused);

  useLayoutEffect(() => {
    if (focused) setEntered(true);
    else if (!selected) setEntered(false);
  }, [focused, selected]);

  if (!focused && !(selected && entered)) {
    return <ClipCameraSwipePreview />;
  }

  return (
    <ClipComposer hosted={{
      focused,
      blockSwipe,
      close: () => navigation.jumpTo('PlayFeed'),
      finish: () => navigation.jumpTo('PlayFeed', {
        profileType: undefined,
        profileId: undefined,
        reelId: undefined,
        q: undefined,
      }),
      openCreator: target => {
        const parent = navigation.getParent<NativeStackNavigationProp<RootStackParamList>>();
        if (!parent) return;
        navigation.jumpTo('PlayFeed');
        parent.navigate(target.screen, target.params);
      },
    }} />
  );
}

function ClipComposer({ params, hosted }: {
  params?: RootStackParamList['ClipComposer'];
  hosted?: HostedClipComposer;
}) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const requestedPublisherId = params?.publisherProfileId?.trim();
  const requestedPublisherType = params?.publisherProfileType;
  const insets = useSafeAreaInsets();
  const publishContent = usePublishContentMutation();
  // Persisted per format; a restored draft re-asserts its own profile and
  // nothing resets it to the personal profile afterwards.
  const publisher = usePublisherSelection('clip', requestedPublisherId);
  const {
    identities,
    identity,
    selectedId: identityId,
    restore: restoreIdentity,
  } = publisher;
  const [stage, setStage] = useState<'capture' | 'editor' | 'publish'>(
    'capture',
  );
  const creationMode: CreationMode = 'reel';
  const changeCreationMode = (mode: CreationMode) => {
    if (mode === 'reel') return;
    if (requestedPublisherId && identity?.id !== requestedPublisherId) { Alert.alert('Publishing profile unavailable', 'Wait for the selected profile to load before switching.'); return; }
    const open = () => {
      const target = creatorRoute(mode, identity);
      if (hosted) hosted.openCreator(target);
      else navigation.replace(target.screen, target.params);
    };
    if (segments.length || edit) {
      Alert.alert('Switch creator?', 'Your recorded clip takes will not be transferred. Save your clip draft before switching if you want to keep it.', [{text:'Keep editing',style:'cancel'},{text:'Switch',onPress:open}]);
    } else open();
  };
  /** Takes recorded in the camera (kept when returning from the editor). */
  const [segments, setSegments] = useState<ClipSource[]>([]);
  const [captureBusy, setCaptureBusy] = useState(false);
  /** Current editor state; the source of truth for trim/music/volume. */
  const [edit, setEdit] = useState<ClipEditState | null>(null);
  /** Exported MP4 (what gets uploaded) and the edit that produced it. */
  const [video, setVideo] = useState<PickedClipVideo | null>(null);
  const [exportedEdit, setExportedEdit] = useState<ClipEditMetadata | null>(
    null,
  );
  const [generatedCover, setGeneratedCover] = useState<PickedClipCover | null>(
    null,
  );
  const [coverMode, setCoverMode] = useState<CoverMode>('generated');
  const [cover, setCover] = useState<PickedClipCover | null>(null);
  const [caption, setCaption] = useState('');
  const [captionDraft, setCaptionDraft] = useState('');
  const [hashtagsInput, setHashtagsInput] = useState('');
  const [taggedUserIdsInput, setTaggedUserIdsInput] = useState('');
  const [taggedNames, setTaggedNames] = useState<Record<string, string>>({});
  const [location, setLocation] = useState<ClipLocation | null>(null);
  const [clipSettings, setClipSettings] = useState<ClipSettings>({});
  const [panel, setPanel] = useState<ClipOption | 'caption' | 'profile' | 'cover' | null>(null);
  const [visibility, setVisibility] = useState<PostVisibility>('public');
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>({
    phase: 'idle',
    progress: 0,
  });
  /** In-flight upload: lets the creator cancel and discards its draft. */
  const uploadAbortRef = useRef<AbortController | null>(null);
  const uploadDraftIdRef = useRef<string | null>(null);
  const uploadPhaseRef = useRef(uploadStatus.phase);
  uploadPhaseRef.current = uploadStatus.phase;
  const mountedRef = useRef(true);
  const window = useWindowDimensions();
  const [editorTool, setEditorTool] = useState<ClipEditorTool | null>(null);
  const [previewPaused, setPreviewPaused] = useState(false);
  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  useEffect(() => {
    const draft = loadDraft();
    if (!draft || !canRestoreClipPublisherDraft(draft.identityId, requestedPublisherId)) return;
    restoreIdentity(draft.identityId);
    setCover(draft.cover);
    setCoverMode(draft.coverMode);
    setCaption(draft.caption);
    setHashtagsInput(draft.hashtagsInput);
    setTaggedUserIdsInput(draft.taggedUserIdsInput);
    setLocation(draft.location ?? (draft.locationName ? { name: draft.locationName } : null));
    setTaggedNames(draft.taggedNames ?? {});
    setClipSettings(draft.clipSettings ?? {});
    setVisibility(CLIP_AUDIENCES.some(audience => audience.id === draft.visibility) ? draft.visibility : 'only_me');
    if (draft.edit) {
      setEdit(draft.edit);
      setSegments(draft.edit.sources.filter(s => s.origin === 'camera'));
      setStage('editor');
    }
    // Restore once on mount; `restoreIdentity` is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isPublishing =
    uploadStatus.phase !== 'idle' &&
    uploadStatus.phase !== 'complete' &&
    uploadStatus.phase !== 'error';

  const cancelUpload = useCallback(() => {
    const controller = uploadAbortRef.current;
    if (!controller || controller.signal.aborted) return;
    controller.abort();
    const draftId = uploadDraftIdRef.current;
    uploadDraftIdRef.current = null;
    if (draftId) void discardContentDraft('clip', draftId);
    uploadPhaseRef.current = 'idle';
    if (mountedRef.current) setUploadStatus({ phase: 'idle', progress: 0 });
  }, []);

  const confirmUploadExit = useCallback((exit: () => void) => {
    if (!canCancelUpload(uploadPhaseRef.current)) return;
    Alert.alert('Discard this clip?', 'Your upload will stop.', [
      { text: 'Keep uploading', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          cancelUpload();
          exit();
        },
      },
    ]);
  }, [cancelUpload]);

  const { close, blockSwipe, focused } = hosted ?? {};
  const hasEdits = segments.length > 0 || edit != null;
  const swipeBlocked = captureBusy || hasEdits || stage !== 'capture';
  useLayoutEffect(() => { blockSwipe?.(swipeBlocked); }, [blockSwipe, swipeBlocked]);
  useLayoutEffect(() => () => blockSwipe?.(false), [blockSwipe]);

  const closeCreator = useCallback(() => {
    if (!close) {
      navigation.goBack();
      return;
    }
    if (captureBusy) return;
    const phase = uploadPhaseRef.current;
    if (phase === 'publishing' || canCancelUpload(phase)) {
      confirmUploadExit(close);
      return;
    }
    if (hasEdits && phase !== 'complete') {
      Alert.alert('Discard this clip?', 'Unsaved edits will be lost.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: close },
      ]);
      return;
    }
    close();
  }, [captureBusy, close, confirmUploadExit, hasEdits, navigation]);

  useEffect(() => {
    if (!close || !focused) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stage === 'editor') setStage('capture');
      else if (stage === 'publish' && !isPublishing) setStage('editor');
      else closeCreator();
      return true;
    });
    return () => back.remove();
  }, [close, closeCreator, focused, stage, isPublishing]);

  // Leaving mid-upload would orphan the upload (and its draft) and could let
  // a second upload reuse the same draft. Ask first; cancelling discards it.
  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (event: any) => {
      const phase = uploadPhaseRef.current;
      if (
        phase === 'idle' ||
        phase === 'complete' ||
        phase === 'error'
      ) {
        return;
      }
      event.preventDefault();
      confirmUploadExit(() => navigation.dispatch(event.data.action));
    });
    return unsubscribe;
  }, [confirmUploadExit, navigation]);

  /** Any change to the edit invalidates a previous export. */
  const changeEdit = (next: ClipEditState) => {
    setEdit(next);
    setVideo(null);
    setExportedEdit(null);
    setGeneratedCover(null);
  };

  const openEditor = (sources: ClipSource[]) => {
    if (sources.length === 0) return;
    const sameSources =
      edit &&
      edit.sources.length === sources.length &&
      edit.sources.every((source, index) => source.uri === sources[index].uri);
    if (!sameSources) changeEdit(createEditState(sources));
    setStage('editor');
  };

  const addSources = (extra: ClipSource[]) => {
    const current = edit?.sources ?? segments;
    const sources = [...current, ...extra].slice(0, MAX_CLIP_SEGMENTS);
    const previousTotal = totalDurationMs(current);
    const base = edit ?? createEditState(current);
    const total = totalDurationMs(sources);
    // Extend the window if it was open-ended (covered the whole timeline).
    const trimEndMs =
      !edit || base.trimEndMs >= previousTotal - 1
        ? Math.min(total, base.trimStartMs + MAX_CLIP_DURATION_MS)
        : base.trimEndMs;
    changeEdit({ ...base, sources, trimEndMs });
    setStage('editor');
  };

  const chooseFromGallery = async () => {
    try {
      const selected = await pickClipSource();
      if (!selected) return;
      if (stage === 'editor' || segments.length > 0) {
        addSources([selected]);
      } else {
        changeEdit(createEditState([selected]));
        setStage('editor');
      }
    } catch (error) {
      Alert.alert(
        'Couldn’t choose video',
        error instanceof Error ? error.message : 'Please try again.',
      );
    }
  };

  const removeSource = (id: string) => {
    if (!edit) return;
    const sources = edit.sources.filter(source => source.id !== id);
    setSegments(current => current.filter(source => source.id !== id));
    if (sources.length === 0) {
      changeEdit(createEditState([]));
      setEdit(null);
      setStage('capture');
      return;
    }
    const total = totalDurationMs(sources);
    changeEdit({
      ...edit,
      sources,
      trimStartMs: 0,
      trimEndMs: Math.min(total, MAX_CLIP_DURATION_MS),
      coverAtMs: 0,
    });
  };

  const onExported = (result: ClipExportResult) => {
    if (!edit) return;
    setVideo(videoFromExport(result));
    setGeneratedCover(coverFromExport(result));
    setExportedEdit(buildEditMetadata(edit));
    setEditorTool(null);
    setPreviewPaused(false);
    setStage('publish');
  };

  const chooseCover = async () => {
    try {
      const selected = await pickClipCover();
      if (selected) {
        setCover(selected);
        setCoverMode('custom');
        setPanel(null);
      }
    } catch (error) {
      Alert.alert(
        'Couldn’t choose cover',
        error instanceof Error ? error.message : 'Please try again.',
      );
    }
  };

  const publish = async () => {
    if (!video) {
      Alert.alert('Edit your clip', 'Finish editing your clip before publishing.');
      return;
    }
    if (!identity) {
      Alert.alert(
        'Publishing profile unavailable',
        'Wait for your profile to load, then try again.',
      );
      return;
    }
    if (!matchesClipPublisher(identity, requestedPublisherId, requestedPublisherType)) {
      Alert.alert('Business publishing unavailable', 'This business is no longer available for publishing. Reopen its profile to try again.');
      return;
    }
    if (coverMode === 'custom' && !cover) {
      Alert.alert(
        'Choose a cover',
        'Add a custom cover image or switch to the video-frame cover option.',
      );
      return;
    }

    let hashtags: string[];
    let taggedUserIds: string[];
    try {
      hashtags = normalizeHashtags(hashtagsInput);
      taggedUserIds = normalizeTaggedUserIds(taggedUserIdsInput);
    } catch (error) {
      Alert.alert(
        'Check your post details',
        error instanceof Error ? error.message : 'Please review the details.',
      );
      return;
    }

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    const { signal } = controller;
    const ifActive = (update: () => void) => {
      if (!signal.aborted && mountedRef.current) update();
    };
    try {
      setUploadStatus({ phase: 'preparing', progress: uploadProgressPercent('preparing') });
      // Draft first: owner + publisher are fixed before any upload, and a
      // retry continues the same draft for the same profile. `identity` is
      // captured here, so switching profile later cannot change this post.
      const draftId = await ensureContentDraft({
        format: 'clip',
        mediaType: 'video',
        caption: caption.trim(),
        visibility,
        identity,
        clipSettings,
      });
      uploadDraftIdRef.current = draftId;
      if (signal.aborted) {
        // Cancelled while the draft was being created: discard it too.
        uploadDraftIdRef.current = null;
        void discardContentDraft('clip', draftId);
        throw new UploadCancelledError();
      }
      const uploadFile = await createVideoUploadFile(video);
      ifActive(() =>
        setUploadStatus({ phase: 'video', progress: uploadProgressPercent('video') }),
      );
      const mediaId = await uploadContentMedia(
        identity,
        uploadFile,
        visibility,
        draftId,
        {
          signal,
          onProgress: fraction =>
            ifActive(() =>
              setUploadStatus({
                phase: 'video',
                progress: uploadProgressPercent('video', fraction),
              }),
            ),
        },
      );

      if (video.compatible) {
        await uploadContentMedia(identity, {
          ...await createVideoUploadFile(video.compatible),
          sourceMediaId: mediaId,
        }, visibility, draftId, { signal });
      }

      let thumbnailMediaId: string | null = null;
      const coverToUpload =
        coverMode === 'custom' ? cover : generatedCover;
      if (coverToUpload) {
        const coverFile = await createCoverUploadFile(coverToUpload);
        ifActive(() =>
          setUploadStatus({ phase: 'cover', progress: uploadProgressPercent('cover') }),
        );
        thumbnailMediaId = await uploadContentMedia(
          identity,
          coverFile,
          visibility,
          draftId,
          { signal },
        );
      }

      if (signal.aborted) throw new UploadCancelledError();
      setUploadStatus({ phase: 'publishing', progress: uploadProgressPercent('publishing') });
      const result = await publishContent.mutateAsync({
        draftId,
        format: 'clip',
        mediaType: 'video',
        caption: caption.trim(),
        mediaIds: [mediaId],
        thumbnailMediaId,
        hashtags,
        taggedUserIds,
        location,
        clipSettings,
        visibility,
        edit: exportedEdit ?? undefined,
        identity,
      });
      uploadAbortRef.current = null;
      uploadDraftIdRef.current = null;
      // Opening an explicit business composer can leave a different profile's
      // saved draft untouched. Publishing this Clip must preserve that draft.
      const savedDraft = loadDraft();
      if (!savedDraft || canRestoreClipPublisherDraft(savedDraft.identityId, requestedPublisherId)) {
        storage.remove(STORAGE_KEYS.CLIP_COMPOSER_DRAFT);
      }
      if (!mountedRef.current) return;
      // Navigation dispatches before React commits the completed upload state.
      // Release beforeRemove synchronously once the server confirms publication.
      uploadPhaseRef.current = 'complete';
      setUploadStatus({ phase: 'complete', progress: 100 });
      const pendingReview = result?.post.contentStatus === 'pending_review';
      if (hosted) hosted.finish();
      else finishCreation(navigation, 'clip');
      const message = pendingReview
        ? `Your clip from ${identity.name} will appear once it is reviewed.`
        : visibility === 'only_me'
          ? 'Only you can see this clip.'
          : `Your clip is live on ${identity.name}.`;
      Alert.alert(pendingReview ? 'Clip submitted' : 'Clip published', message, [{ text: 'Done' }]);
    } catch (error) {
      if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
      if (error instanceof UploadCancelledError || signal.aborted) return;
      if (!mountedRef.current) return;
      const message =
        error instanceof Error ? error.message : 'Please try publishing again.';
      setUploadStatus({ phase: 'error', progress: 0, message });
      Alert.alert('Couldn’t publish clip', message);
    }
  };

  const saveDraft = () => {
    const draft: ClipComposerDraftV2 = {
      version: 2,
      identityId,
      edit: serializeEdit(edit),
      cover: cover
        ? {
            id: cover.id,
            label: cover.label,
            filename: cover.filename,
            contentType: cover.contentType,
            width: cover.width,
            height: cover.height,
            localUri: cover.localUri,
            byteSize: cover.byteSize,
          }
        : null,
      coverMode,
      caption,
      hashtagsInput,
      taggedUserIdsInput,
      locationName: location?.name ?? '',
      location,
      taggedNames,
      clipSettings,
      visibility,
    };
    storage.set(STORAGE_KEYS.CLIP_COMPOSER_DRAFT, JSON.stringify(draft));
    Alert.alert(
      'Draft saved',
      'Your Clip edit and details are saved on this device.',
    );
  };

  if (stage === 'capture') {
    return (
      <ClipCameraScreen
        mode={creationMode}
        onModeChange={changeCreationMode}
        onClose={closeCreator}
        onGallery={chooseFromGallery}
        segments={segments}
        onSegmentsChange={setSegments}
        onCaptureBusyChange={hosted ? setCaptureBusy : undefined}
        onDone={takes => {
          // Keep gallery sources already in the edit after the new takes.
          const extras = (edit?.sources ?? []).filter(
            source => source.origin === 'gallery',
          );
          openEditor([...takes, ...extras]);
        }}
      />
    );
  }

  if (stage === 'editor' && edit) {
    return (
      <ReelEditor
        edit={edit}
        profileId={identity?.id}
        initialTool={editorTool}
        onEditChange={changeEdit}
        onBack={() => setStage('capture')}
        onAddClip={chooseFromGallery}
        onRemoveSource={removeSource}
        onExported={onExported}
        paused={focused === false}
      />
    );
  }

  const coverPreview = coverMode === 'custom' ? cover : generatedCover;
  const selectedIds = taggedUserIdsInput.split(/[\s,]+/).filter(Boolean);
  const toggleTag = (person: { id: string; displayName: string }) => {
    if (selectedIds.includes(person.id)) {
      setTaggedUserIdsInput(selectedIds.filter(id => id !== person.id).join(','));
      return;
    }
    if (selectedIds.length >= 20) return;
    setTaggedUserIdsInput([...selectedIds, person.id].join(','));
    setTaggedNames(current => ({ ...current, [person.id]: person.displayName }));
  };
  const closePanel = () => setPanel(null);
  const editClip = (tool: ClipEditorTool | null = null) => {
    closePanel();
    setEditorTool(tool);
    setStage(edit ? 'editor' : 'capture');
  };
  const audienceLabel = CLIP_AUDIENCES.find(audience => audience.id === visibility)?.label ?? 'Only me';
  const canSwitch = !requestedPublisherId && (identities?.length ?? 0) > 1;
  const tools: { panel: ClipOption; icon: IconName; label: string; name: string; value?: string }[] = [
    { panel: 'hashtags', icon: 'hash', label: 'Tags', name: 'Hashtags', value: hashtagsInput },
    { panel: 'people', icon: 'users', label: 'People', name: 'Tag people', value: selectedIds.map(id => taggedNames[id] ?? '1 tagged').join(', ') },
    { panel: 'location', icon: 'map-pin', label: 'Place', name: 'Add location', value: location?.name },
    { panel: 'extras', icon: 'more', label: 'More', name: 'Clip options', value: Object.values(clipSettings).some(Boolean) ? 'Configured' : undefined },
  ];
  const stageHeight = Math.max(170, Math.min(window.height - insets.top - insets.bottom - 263, 640));
  const previewWidth = Math.min(window.width - 32, stageHeight * 9 / 16);
  const status = phaseTitle(uploadStatus);
  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 10) }]}>
      {focused !== false ? <StatusBar barStyle="light-content" /> : null}
      <View style={styles.header}>
        <PressableScale accessibilityLabel="Back to clip editor" disabled={isPublishing} style={styles.roundButton} onPress={() => editClip()}>
          <AppIcon name="back" size={24} color="#fff" />
        </PressableScale>
        <Text accessibilityRole="header" style={styles.heading}>New clip</Text>
        <PressableScale accessibilityLabel="Close Clip creator" style={styles.roundButton} onPress={closeCreator}>
          <AppIcon name="close" size={20} color="#fff" />
        </PressableScale>
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.media, { width: previewWidth, height: stageHeight }]}>
          {video ? <VideoPlayer uri={video.previewSource}
            poster={generatedCover?.localUri ?? undefined}
            paused={previewPaused || Boolean(panel) || isPublishing || focused === false} onPausedChange={setPreviewPaused}
            centeredControls resizeMode="contain" muted={false} /> : null}
          <PressableScale accessibilityLabel="Change clip cover" disabled={isPublishing}
            onPress={() => setPanel('cover')} style={styles.coverButton}>
            <AppIcon name="image" size={15} color="#fff" />
            <Text style={styles.coverText}>Cover</Text>
          </PressableScale>
          {edit ? <View pointerEvents="none" style={styles.duration}><Text style={styles.coverText}>
            {formatClock(edit.trimEndMs - edit.trimStartMs)}
          </Text></View> : null}
        </View>
        <View style={styles.details}>
          <View style={styles.byline}>
            <PressableScale accessibilityLabel={`Posting as ${identity?.name ?? 'unavailable'}`}
              accessibilityState={{disabled: !canSwitch || isPublishing}} disabled={!canSwitch || isPublishing}
              onPress={() => setPanel('profile')} style={styles.publisher}>
              {identity ? <ProfileAvatar name={identity.name} uri={identityAvatarUrl(identity)} size={26} plain /> : null}
              <Text style={styles.publisherName} numberOfLines={1}>{identity?.name ?? (publisher.isLoading ? 'Loading profile…' : 'Profile unavailable')}</Text>
              {canSwitch ? <AppIcon name="chevron-down" size={13} color="#bdc3cd" /> : null}
            </PressableScale>
            <PressableScale accessibilityLabel={`Audience, ${audienceLabel}`} disabled={isPublishing} style={styles.audience} onPress={() => setPanel('audience')}>
              <AppIcon name={visibility === 'public' ? 'globe' : visibility === 'followers' ? 'users' : 'lock'} size={14} color="#d0d9e4" />
              <Text style={styles.audienceText}>{audienceLabel}</Text><AppIcon name="chevron-down" size={12} color="#bdc3cd" />
            </PressableScale>
          </View>
          {publisher.fallbackApplied ? <Text style={styles.warning}>Previous profile unavailable</Text> : null}
          <PressableScale accessibilityLabel="Edit caption" disabled={isPublishing} style={styles.captionButton} onPress={() => {
            setCaptionDraft(caption);
            setPanel('caption');
          }}>
            <Text numberOfLines={2} style={[styles.caption, !caption && styles.placeholder]}>{caption || 'Add a caption…'}</Text>
            <AppIcon name="edit" size={16} color="#aab2c2" />
          </PressableScale>
          <View style={styles.tools}>
            {tools.map(tool => (
              <PressableScale key={tool.panel} accessibilityLabel={tool.value ? `${tool.name}, ${tool.value}` : tool.name}
                accessibilityState={{selected: Boolean(tool.value)}} disabled={isPublishing} style={[styles.tool, Boolean(tool.value) && styles.toolSet]}
                onPress={() => setPanel(tool.panel)}>
                <AppIcon name={tool.icon} size={16} color={tool.value ? '#a5dbc9' : '#e6e8ec'} />
                <Text numberOfLines={1} style={[styles.toolText, Boolean(tool.value) && styles.toolTextSet]}>{tool.label}</Text>
              </PressableScale>
            ))}
          </View>
        </View>
      </ScrollView>
      <View style={styles.footer}>
        {status ? <View style={styles.upload} accessibilityLiveRegion="polite">
          <Text style={styles.status}>{status}</Text>
          {canCancelUpload(uploadStatus.phase) ? <PressableScale accessibilityLabel="Cancel upload" onPress={cancelUpload} style={styles.cancel}>
            <Text style={styles.toolText}>Cancel</Text></PressableScale> : null}
        </View> : null}
        <View style={styles.footerActions}>
          <ClipComposerButton title="Draft" accessibilityLabel="Save draft" variant="secondary" icon="bookmark"
            style={styles.draft} foregroundColor="#fff" onPress={saveDraft} disabled={isPublishing} />
          <View style={styles.actionButton}>
            <ClipComposerButton title={uploadStatus.phase === 'complete' ? 'Posted' : 'Post clip'} icon="arrow-right" iconPosition="right"
              style={styles.post} foregroundColor="#112c28" onPress={publish} loading={isPublishing || publishContent.isPending}
              disabled={!video || !identity || uploadStatus.phase === 'complete'} />
          </View>
        </View>
      </View>
      {panel === 'caption' ? (
        <ClipComposerPanel title="Caption" variant="caption" onClose={closePanel} done={() => {
          setCaption(captionDraft);
          closePanel();
        }}>
          <TextInput
            multiline
            accessibilityLabel="Clip caption"
            value={captionDraft}
            onChangeText={setCaptionDraft}
            maxLength={2200}
            placeholder="Add a caption…"
            placeholderTextColor={theme.colors.textSecondary}
            style={[styles.captionInput, {
              color: theme.colors.textPrimary,
              backgroundColor: theme.colors.surfaceMuted,
              borderColor: theme.colors.border,
            }]}
          />
          {!captionDraft.trim() ? (
            <ClipSuggestionGroup title="Caption starters" items={CAPTION_STARTERS} label={item => item}
              onChoose={item => setCaptionDraft(item)} />
          ) : <Text style={[styles.captionCount, { color: theme.colors.textSecondary }]}>{captionDraft.length}/2200</Text>}
        </ClipComposerPanel>
      ) : null}
      {panel === 'profile' ? <ProfileSwitcherSheet visible onClose={closePanel} title="Post as"
        identities={identities} activeId={identityId} onSelect={publisher.select} /> : null}
      {panel === 'cover' ? (
        <ClipComposerPanel title="Clip cover" variant="cover" onClose={closePanel}>
          {coverPreview ? <Image source={imageSource(coverPreview.previewSource)} style={styles.coverSample} /> : null}
          <ClipOptionRow icon="image" label="Choose from photos" onPress={() => { void chooseCover(); }} />
          <ClipOptionRow icon="video" label="Choose a video frame" onPress={() => { setCoverMode('generated'); editClip('cover'); }} />
          {coverMode === 'custom' ? (
            <ClipComposerButton title="Use the video cover" variant="secondary" onPress={() => { setCoverMode('generated'); closePanel(); }} />
          ) : null}
        </ClipComposerPanel>
      ) : null}
      {panel && panel !== 'caption' && panel !== 'profile' && panel !== 'cover' ? (
        <ClipPublishOptions key={panel} option={panel} onClose={closePanel}
          viewer={identity ? { id: identity.id, type: identityProfileType(identity) } : null}
          selectedIds={selectedIds} taggedNames={taggedNames} onTag={toggleTag}
          caption={caption} hashtags={hashtagsInput} onHashtags={setHashtagsInput}
          location={location} onLocation={setLocation} audience={visibility} onAudience={setVisibility}
          settings={clipSettings} onSettings={setClipSettings} />
      ) : null}
    </View>
  );
}

const CAPTION_STARTERS = [
  'A little behind the scenes.',
  'A moment worth sharing.',
  'What would you do here?',
  'Wait for the ending.',
];

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#111419' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, height: 50 },
  roundButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  heading: { color: '#fff', fontSize: 18, fontWeight: '700' },
  content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 16 },
  media: { backgroundColor: '#050607', overflow: 'hidden', borderRadius: 20 },
  coverButton: { position: 'absolute', bottom: 10, left: 10, minHeight: 44, paddingHorizontal: 12, borderRadius: 22, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#101319cf' },
  duration: { position: 'absolute', right: 12, bottom: 18, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 10, backgroundColor: '#101319bf' },
  coverText: { color: '#fff', fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  details: { width: '100%', maxWidth: 560 },
  byline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  publisher: { flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 7 },
  publisherName: { color: '#fff', fontSize: 14, fontWeight: '700', flexShrink: 1 },
  audience: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44 },
  audienceText: { color: '#d0d9e4', fontSize: 13, fontWeight: '600' },
  captionButton: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingBottom: 2 },
  caption: { color: '#fff', flex: 1, fontSize: 16 }, placeholder: { color: '#b7becb' },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingVertical: 3 },
  tool: { flexGrow: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 8, backgroundColor: '#252a32', borderRadius: 14 },
  toolSet: { backgroundColor: '#203d37' }, toolTextSet: { color: '#b9efdf' },
  toolText: { color: '#e6e8ec', fontWeight: '600', fontSize: 13 },
  warning: { color: '#f5bc72', fontSize: 12 },
  footer: { width: '100%', maxWidth: 592, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 10 },
  footerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  actionButton: { flex: 1 }, draft: { backgroundColor: '#2b3039', borderRadius: 26, minHeight: 50 },
  post: { backgroundColor: '#a8e6d1', borderRadius: 26, minHeight: 50, shadowOpacity: 0, elevation: 0 },
  upload: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 6 },
  status: { color: '#fff', flex: 1, fontSize: 13 }, cancel: { justifyContent: 'center', minHeight: 44, paddingHorizontal: 12 },
  captionInput: { fontSize: 17, minHeight: 86, maxHeight: 176, textAlignVertical: 'top',
    paddingHorizontal: 14, paddingVertical: 12, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  captionCount: { fontSize: 12, alignSelf: 'flex-end', fontVariant: ['tabular-nums'] },
  coverSample: { width: 130, aspectRatio: 9 / 16, alignSelf: 'center', borderRadius: 16 },
});
