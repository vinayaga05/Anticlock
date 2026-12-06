import { creatorRoute, finishCreation } from '@/shared/publishing/creationNavigation';
import React, { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardAwareScrollView as ScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { useIsFocused, useNavigation, useNavigationState, useRoute, type RouteProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { MainTabParamList, RootStackParamList } from '@/shared/navigation/types';
import { ClipUploadSwipeContext } from '@/shared/navigation/ClipUploadSwipeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { VideoPlayer } from '@/features/video/components/VideoPlayer';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import {
  discardContentDraft,
  ensureContentDraft,
  uploadContentMedia,
  UploadCancelledError,
  usePublishContentMutation,
} from '@/shared/api/publishingHooks';
import { PostingAsCard } from '@/shared/publishing/PostingAsCard';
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
import { ReelEditor } from '@/features/reels/components/ReelEditor';
import { CLIP_AUDIENCES, ClipComposerButton, ClipComposerPanel, ClipOptionRow, ClipPublishOptions, type ClipLocation, type ClipOption } from '@/features/reels/components/ClipPublishOptions';
import {
  MAX_CLIP_DURATION_MS,
  MAX_CLIP_SEGMENTS,
  buildEditMetadata,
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
  const [hashtagsInput, setHashtagsInput] = useState('');
  const [taggedUserIdsInput, setTaggedUserIdsInput] = useState('');
  const [taggedNames, setTaggedNames] = useState<Record<string, string>>({});
  const [location, setLocation] = useState<ClipLocation | null>(null);
  const [clipSettings, setClipSettings] = useState<ClipSettings>({});
  const [panel, setPanel] = useState<ClipOption | 'preview' | 'cover' | null>(null);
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
  const scrollRef = useRef<ScrollView>(null);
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
      else closeCreator();
      return true;
    });
    return () => back.remove();
  }, [close, closeCreator, focused, stage]);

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
      // Bring the progress (and Cancel) into view.
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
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
      Alert.alert(
        pendingReview ? 'Clip submitted' : 'Clip published',
        pendingReview
          ? `Your clip from ${identity.name} will appear once it is reviewed.`
          : `Your clip is live on ${identity.name}.`,
        [{ text: 'Done' }],
      );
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
  const editClip = () => {
    closePanel();
    setStage(edit ? 'editor' : 'capture');
  };
  const optionAccent = theme.mode === 'dark' ? theme.colors.textPrimary : theme.colors.primary;
  const quickOptions: { option: ClipOption; icon: IconName; label: string; configured: boolean }[] = [
    { option: 'hashtags', icon: 'file-text', label: 'Hashtags', configured: Boolean(hashtagsInput) },
    { option: 'poll', icon: 'chart-columns', label: 'Poll', configured: Boolean(clipSettings.poll) },
    { option: 'prompt', icon: 'message-circle', label: 'Prompt', configured: Boolean(clipSettings.prompt) },
  ];

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top + 4, borderColor: theme.colors.border }]}>
        <View style={styles.headerInner}>
          <Button icon="back" variant="icon" accessibilityLabel="Back to clip editor"
            disabled={isPublishing} onPress={editClip} />
          <Text accessibilityRole="header" style={[theme.typography.section, styles.headerTitle, { color: theme.colors.textPrimary }]}>
            Post a Clip
          </Text>
          <Button icon="close" variant="icon" accessibilityLabel="Close Clip creator" onPress={closeCreator} />
        </View>
      </View>
      <ScrollView ref={scrollRef} style={styles.root}
        keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={[styles.mediaCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
          <PressableScale accessibilityRole="button" accessibilityLabel="Preview clip"
            disabled={!video || isPublishing} onPress={() => setPanel('preview')} style={styles.coverTile}>
            {coverPreview ? <Image source={imageSource(coverPreview.previewSource)} style={styles.coverImage} /> : null}
            <View style={styles.playBadge}><AppIcon name="play" size={20} color="#fff" /></View>
          </PressableScale>
          <View style={styles.mediaCopy}>
            <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>Your video</Text>
            {exportedEdit?.music ? (
              <Text numberOfLines={2} style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                Music · {exportedEdit.music.title}
              </Text>
            ) : null}
            <ClipComposerButton title="Edit video" icon="video" variant="secondary" onPress={editClip} disabled={isPublishing} />
            <ClipComposerButton title="Edit cover" icon="image" variant="secondary"
              onPress={() => setPanel('cover')} disabled={isPublishing} />
          </View>
        </View>

        <View style={[styles.formCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
          <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>Caption</Text>
          <TextInput accessibilityLabel="Clip caption" value={caption} onChangeText={setCaption}
            maxLength={2200} editable={!isPublishing} multiline placeholder="Write a caption…"
            placeholderTextColor={theme.colors.textSecondary}
            style={[theme.typography.body, styles.textArea, { color: theme.colors.textPrimary }]} />
          <View style={styles.quickOptions}>
            {quickOptions.map(({ option, icon, label, configured }) => (
              <PressableScale key={option} accessibilityRole="button" accessibilityLabel={label}
                accessibilityState={{ selected: configured }} disabled={isPublishing}
                onPress={() => setPanel(option)}
                style={[styles.quickOption, { backgroundColor: configured ? theme.colors.primarySoft : theme.colors.surfaceMuted }]}>
                <AppIcon name={icon} size={17} color={configured ? optionAccent : theme.colors.textPrimary} />
                <Text style={[theme.typography.bodySmall, { color: configured ? optionAccent : theme.colors.textPrimary }]}>{label}</Text>
              </PressableScale>
            ))}
          </View>
        </View>

        <View style={[styles.formCard, styles.optionCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
          <ClipOptionRow icon="user" label="Tag people"
            value={selectedIds.length ? `${selectedIds.length} tagged` : undefined}
            disabled={isPublishing} onPress={() => setPanel('people')} />
          <ClipOptionRow icon="map-pin" label="Add location" value={location?.name}
            disabled={isPublishing} onPress={() => setPanel('location')} />
          <ClipOptionRow icon="globe" label="Add link" value={clipSettings.linkUrl ? 'Added' : undefined}
            disabled={isPublishing} onPress={() => setPanel('link')} />
          <ClipOptionRow icon="eye" label="Audience"
            value={CLIP_AUDIENCES.find(audience => audience.id === visibility)?.label}
            disabled={isPublishing} onPress={() => setPanel('audience')} />
          <ClipOptionRow icon="settings" label="More options" disabled={isPublishing} onPress={() => setPanel('more')} />
        </View>

        <PostingAsCard identities={identities} identity={identity} onSelect={publisher.select}
          isLoading={publisher.isLoading} fallbackApplied={publisher.fallbackApplied}
          disabled={isPublishing || Boolean(requestedPublisherId)} />

        {uploadStatus.phase !== 'idle' ? (
          <Card
            style={{
              ...styles.uploadStatus,
              backgroundColor:
                uploadStatus.phase === 'error'
                  ? theme.colors.error + '12'
                  : theme.colors.primarySoft,
            }}
          >
            <Text
              style={[
                theme.typography.bodySmall,
                styles.uploadStatusLabel,
                {
                  color:
                    uploadStatus.phase === 'error'
                      ? theme.colors.error
                      : theme.colors.textPrimary,
                },
              ]}
            >
              {phaseTitle(uploadStatus)}
            </Text>
            {canCancelUpload(uploadStatus.phase) ? (
              <PressableScale
                onPress={cancelUpload}
                accessibilityLabel="Cancel upload"
                style={styles.cancelUpload}
              >
                <AppIcon name="close" size={16} color={theme.colors.textSecondary} />
                <Text
                  style={[
                    theme.typography.bodySmall,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  Cancel
                </Text>
              </PressableScale>
            ) : null}
            {uploadStatus.phase !== 'error' ? (
              <View
                style={[
                  styles.progressTrack,
                  {
                    backgroundColor: theme.colors.backgroundElevated,
                    borderRadius: theme.radius.pill,
                  },
                ]}
              >
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${uploadStatus.progress}%`,
                      backgroundColor: theme.colors.primary,
                      borderRadius: theme.radius.pill,
                    },
                  ]}
                />
              </View>
            ) : null}
          </Card>
        ) : null}
      </ScrollView>

      <View
        style={[
          styles.footer,
          {
            paddingBottom: Math.max(insets.bottom, 16),
            borderTopColor: theme.colors.border,
            backgroundColor: theme.colors.backgroundElevated,
          },
        ]}
      >
        <View style={styles.footerActions}>
          <View style={styles.actionButton}>
            <ClipComposerButton title="Save draft" variant="secondary" onPress={saveDraft} disabled={isPublishing} />
          </View>
          <View style={styles.actionButton}>
            <ClipComposerButton
              title={uploadStatus.phase === 'complete' ? 'Published' : 'Publish clip'}
              onPress={publish}
              loading={isPublishing || publishContent.isPending}
              disabled={!video || !identity || uploadStatus.phase === 'complete'}
            />
          </View>
        </View>
      </View>

      {panel === 'preview' && video ? (
        <ClipComposerPanel title="Clip preview" onClose={closePanel}>
          <View style={styles.fullPreview}>
            <VideoPlayer uri={video.previewSource} resizeMode="contain" muted={false} />
          </View>
        </ClipComposerPanel>
      ) : null}
      {panel === 'cover' ? (
        <ClipComposerPanel title="Clip cover" onClose={closePanel}>
          {coverPreview ? <Image source={imageSource(coverPreview.previewSource)} style={styles.coverSample} /> : null}
          <ClipOptionRow icon="image" label="Choose from photos" onPress={() => { void chooseCover(); }} />
          <ClipOptionRow icon="video" label="Choose a video frame" onPress={() => { setCoverMode('generated'); editClip(); }} />
          {coverMode === 'custom' ? (
            <ClipComposerButton title="Use the video cover" variant="secondary" onPress={() => { setCoverMode('generated'); closePanel(); }} />
          ) : null}
        </ClipComposerPanel>
      ) : null}
      {panel && panel !== 'preview' && panel !== 'cover' ? (
        <ClipPublishOptions key={panel} option={panel} onClose={closePanel}
          viewer={identity ? { id: identity.id, type: identityProfileType(identity) } : null}
          selectedIds={selectedIds} taggedNames={taggedNames} onTag={toggleTag}
          hashtags={hashtagsInput} onHashtags={setHashtagsInput}
          location={location} onLocation={setLocation} audience={visibility} onAudience={setVisibility}
          settings={clipSettings} onSettings={setClipSettings} />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: 16, gap: 14, width: '100%', maxWidth: 640, alignSelf: 'center' },
  header: { borderBottomWidth: StyleSheet.hairlineWidth },
  headerInner: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 6, gap: 10, width: '100%', maxWidth: 640, alignSelf: 'center' },
  headerTitle: { flex: 1, textAlign: 'center' },
  actionButton: { flex: 1 },
  mediaCard: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 22 },
  coverTile: { width: '35%', aspectRatio: 9 / 16, maxHeight: 210, borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: '#14171c' },
  coverImage: { width: '100%', height: '100%', position: 'absolute', resizeMode: 'cover' },
  playBadge: { backgroundColor: '#000a', width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  mediaCopy: { flex: 1, minWidth: 0, gap: 8, alignItems: 'stretch' },
  fullPreview: { width: '100%', maxWidth: 320, aspectRatio: 9 / 16, alignSelf: 'center', borderRadius: 20, overflow: 'hidden', backgroundColor: '#000' },
  coverSample: { width: 130, aspectRatio: 9 / 16, alignSelf: 'center', borderRadius: 16 },
  formCard: { padding: 14, borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, gap: 8 },
  optionCard: { paddingVertical: 4, gap: 0 },
  textArea: { minHeight: 92, paddingVertical: 6, textAlignVertical: 'top' },
  quickOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickOption: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 10, borderRadius: 13 },
  uploadStatus: { gap: 9 },
  uploadStatusLabel: { fontWeight: '700' },
  cancelUpload: {
    position: 'absolute',
    right: 14,
    top: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  progressTrack: { height: 8, overflow: 'hidden' },
  progressFill: { height: '100%' },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  footerActions: { flexDirection: 'row', gap: 10, width: '100%', maxWidth: 608, alignSelf: 'center' },
});
