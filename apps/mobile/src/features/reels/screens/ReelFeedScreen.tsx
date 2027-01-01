import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useClipSaveStatus, useSetClipSavedMutation } from '@/shared/api/clipSaves';
import { useGenieScreen } from '@/features/assistant/search/useGenieScreen';
import { ClipMetadataPreview, ClipPublishedDetails } from '../components/ClipPublishedDetails';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import { businessProfileLink } from '@/features/business-profile/businessProfileModel';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  VirtualizedList,
  Image,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  Alert,
  AppState,
  ActivityIndicator,
  Share,
  Linking,
  useWindowDimensions,
  View,
  ViewToken,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import {
  useNavigation,
  useRoute,
  useIsFocused,
  type RouteProp,
} from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PortalHost } from 'react-native-teleport';
import { useShallow } from 'zustand/react/shallow';
import { useMainTabVerticalGesture } from '@/shared/navigation/MainTabGestureProvider';
import { MediaGestureBoundary } from '@/shared/components/MediaGestureBoundary';
import { VideoPlayer } from '@/features/video/components/VideoPlayer';
import { getTelemetryPreferences, subscribeTelemetryPreferences, track } from '@/shared/analytics';
import type { EventParams } from '@/shared/analytics/events';
import { getNearFullVideoFrame } from '@/features/video/playback/nearFullVideoFrame';
import { feedMediaMemory } from '@/features/video/playback/feedMediaMemory';
import { useAssistantStore } from '@/features/assistant/store/assistantStore';
import {
  ClipMoreAction,
  ClipMoreSheet,
} from '@/features/reels/components/ClipMoreSheet';
import { ClipSeekBar } from '@/features/reels/components/ClipSeekBar';
import { ClipPollDialog } from '@/features/reels/components/ClipPollDialog';
import { LikesAndViewsSheet } from '@/shared/components/engagement/LikesAndViewsSheet';
import { GuidedReportVideoSheet } from '@/features/reels/components/GuidedReportVideoSheet';
import { ReelItem } from '@/shared/types';
import { resolveClipCommerceAction } from '@/features/reels/feed/clipCommerce';
import {
  blockProfile,
  listBlockedProfiles,
  reportContentPost,
  reportReel,
} from '@/shared/api/reelSafety';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { IconButton } from '@/shared/components/IconButton';
import { ActionFeedback } from '@/shared/components/ActionFeedback';
import { CaptionPreview } from '@/shared/components/CaptionPreview';
import { GlassActionDialog } from '@/shared/components/GlassActionDialog';
import { getCommentsPreviewFrame, useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
import { useEngagementStore } from '@/shared/services/engagementRepository';
import { createClipPlaybackStore } from '@/shared/store/clipPlaybackStore';
import { useQueryClient } from '@tanstack/react-query';
import {
  deleteContentClip,
  useProviderIntroReelQuery,
  useProfileClipReelsQuery,
  useProviderCategoryClipsQuery,
  useReelsQuery,
} from '@/shared/api/hooks';
import { evictDeletedClipFromCaches } from '@/shared/api/clipCacheEviction';
import { useLivePendingClips } from '@/shared/realtime/useLiveContent';
import { clipShareUrl } from '@/features/reels/feed/clipShare';
import { createClipPlaybackTelemetry, type ClipExposure } from '@/features/reels/feed/clipPlaybackTelemetry';
import { chooseKnockShare } from '@/features/messages/shareToKnock';
import { KnockShareSheet } from '@/features/messages/components/KnockShareSheet';
import { canDeleteClip, withoutHiddenClips } from './clipOwnership';
import { useContentProfileQuery } from '@/shared/api/storyHooks';
import { useProfileFollowMutation } from '@/shared/api/profileFollows';
import {
  createAnalyticsEventId,
  recordClipPlaybackPerformance,
  recordReelAnalyticsEvent,
} from '@/shared/api/reelAnalytics';
import { recordContentClipView, recordContentFlashView } from '@/shared/api/contentEngagement';
import {
  contentLikeTarget,
  currentContentReaction,
  requestContentReaction,
  unchangedReaction,
  useContentLikes,
} from '@/shared/services/contentLikeCoordinator';
import { CLIP_SEEK_TAB_GAP, CLIP_SEEK_TOUCH_HEIGHT, useTabBarTopInset } from '@/shared/navigation/tabBarInset';
import type {
  MainTabParamList,
  RootStackParamList,
} from '@/shared/navigation/types';
import { CommentsBottomSheetHost } from '@/shared/navigation/CommentsBottomSheetHost';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { mapApiFlashPost, relativeTimeLabel } from '@/shared/publishing/contentPostMappers';
import { flashVideoRouteParams } from '@/features/flash/flashVideoItems';
import {
  endFlashVideoHandoff,
  flashVideoHostName,
  useFlashVideoHandoff,
  type FlashVideoFullscreenControls,
} from '@/features/flash/flashVideoHandoff';
import { loadSharedKnockPost } from '@/features/messages/chatRichModel';
import { isSharedPostUnavailable } from '@/features/messages/useSharedKnockPost';
import { formatEngagementCount } from '@/shared/utils/formatEngagementCount';
import {
  buildLoopedClipFeed,
  clipFeedPageAt,
  loopCompleteClipsFeedWhenExhausted,
  type ClipFeedPages,
  clipPlayerWindowState,
  visibleClipFeedPage,
  mergeLoadedReelPages,
  selectFlashVideo,
  type LoopedClipFeedEntry,
} from './clipFeedLoop';
import { CLIP_PREVIEW_SECONDS, incomingClipPage, isReverseClipRelease, movingClipPrediction, releasedClipPage } from './clipSwipePrediction';
import { AndroidClipSwipePreview } from './AndroidClipSwipePreview';
import { useClipPreload } from './useClipPreload';
import { useSharedClipPlayback, useSharedClipRefresh } from '../sharedClipPlayback';

const MINIMUM_VIEW_WATCH_MS = 2_000;
const CLIP_CAPTION_PREVIEW_GAP = 12;
const ACTION_RAIL_WIDTH = 56;
const ACTION_ICON_TARGET_HEIGHT = 44;
const ACTION_COUNT_TARGET_HEIGHT = 26;
const ACTION_COUNT_GAP = 5;
const ACTION_ICON_TOP = ACTION_ICON_TARGET_HEIGHT - 24 - ACTION_COUNT_GAP;
const ACTION_COUNT_MAX_SCALE = 1.25;
const EMPTY_REELS: ReelItem[] = [];
type ReelViewer = { id: string; type: 'personal' | 'business' };
type SwipePreview = { session: number; key: string; uri: ReelItem['videoUrl'] };
type ClipSwipeSession = {
  id: number;
  lastOffset: number;
  lastAt: number;
  startedAt: number;
  analyticsStartedAt?: number;
  lastMovement?: { at: number; velocity: number };
  visible: Set<string>;
  previewed: Set<string>;
  settledKey?: string;
};

function traceSwipe(session: number, entry: LoopedClipFeedEntry, phase: string, at = Date.now()) {
  if (__DEV__) console.info('[Clips swipe]', { session, reelId: entry.reel.id, pageKey: entry.key, phase, at });
}

function pagerEventTime(event: NativeSyntheticEvent<NativeScrollEvent>) {
  // Use the native scroll timestamp even when JS receives several events together.
  return (event.nativeEvent as NativeScrollEvent & { timestamp?: number }).timestamp ?? event.timeStamp;
}

function playbackMemoryKey(reel: ReelItem, providerList: boolean) {
  if (providerList) return `provider-video:${reel.id}`;
  if (reel.sourceFormat === 'flash' && reel.activeFlashVideoId) return `flash:${reel.id}:${reel.activeFlashVideoId}`;
  return reel.activeFlashVideoId
    ? `clip:${reel.id}:${reel.activeFlashVideoId}`
    : `clip:${reel.id}`;
}

function engagementType(reel: ReelItem) {
  return reel.sourceFormat === 'flash' ? 'post' as const : 'clip' as const;
}

function clipAnalyticsId(reel: ReelItem | undefined) {
  if (!reel || reel.contentMetadata?.providerId || reel.contentMetadata?.businessId || reel.contentMetadata?.serviceCategoryId ||
      reel.bookTarget?.entityType === 'provider' || reel.bookTarget?.serviceCategoryId || reel.bookTarget?.serviceTreeId ||
      (reel.contentMetadata && reel.contentMetadata.visibility?.toLowerCase() !== 'public')) return undefined;
  return reel.id;
}

/** The inline player moves here without replacing its source or decoder. */
function FlashReelVideoHost({ id, controls }: { id: string; controls: FlashVideoFullscreenControls }) {
  useLayoutEffect(() => {
    useFlashVideoHandoff.getState().updateFullscreen(id, controls);
  }, [id, controls]);
  useLayoutEffect(() => () => {
    useFlashVideoHandoff.getState().updateFullscreen(id, null);
  }, [id]);

  return <PortalHost name={flashVideoHostName(id)} style={StyleSheet.absoluteFill} />;
}

function profileKey(profile: NonNullable<ReelItem['authorProfile']>) {
  return `${profile.type}:${profile.id}`;
}

export function ReelViewerBackHeader({
  title,
  onPress,
  accessibilityLabel,
}: {
  title?: string;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  return (
    <>
      <IconButton name="back" onPress={onPress} accessibilityLabel={accessibilityLabel} variant="over-media" />
      {title ? <Text numberOfLines={1} style={styles.viewerTitle}>{title}</Text> : null}
    </>
  );
}

function ClipBookmarkAction({
  id, fallback, viewer, pending, variant, onChange,
}: {
  id: string;
  fallback: boolean;
  viewer: Parameters<typeof useClipSaveStatus>[2];
  pending: boolean;
  variant: 'over-media' | 'over-media-outline';
  onChange: (saved: boolean) => void;
}) {
  const status = useClipSaveStatus(id, fallback, viewer);
  const saved = status.data?.saved ?? fallback;
  return <IconButton name="bookmark" variant={variant} layout="column"
    accessibilityLabel={saved ? 'Remove from saved Clips' : 'Save Clip'}
    active={saved} filled={saved} animateSelection disabled={pending}
    onPress={() => onChange(!saved)} />;
}

/** Uses the same current publisher query as the relationship buttons. */
function ClipCreatorIdentity({ item, viewer }: { item: ReelItem; viewer?: ReelViewer }) {
  const target = item.authorProfile;
  const query = useContentProfileQuery(target?.type === 'business' ? 'business' : target ? 'personal' : undefined, target?.id, viewer);
  const publisher = query.data?.publisher;
  // A returned null means the photo was removed; do not revive an old feed URL.
  const uri = publisher ? publisher.avatarUrl : item.authorAvatarUrl;
  const name = publisher?.displayName ?? item.author;
  const handle = publisher ? publisher.handle : item.authorHandle;
  return <>
    <ProfileAvatar plain name={name} uri={uri} size={36} business={target?.type === 'business'} onImageError={() => void query.refetch?.()} />
    <Text style={styles.creator} numberOfLines={1}>{handle ? `@${handle}` : name}</Text>
  </>;
}

function ClipCreatorActions({
  item,
  viewer,
  showAlert,
  followWidth,
  engagementSurface,
}: {
  item: ReelItem;
  viewer?: ReelViewer;
  showAlert: typeof Alert.alert;
  followWidth: number;
  engagementSurface: EventParams<'content_engagement'>['surface'];
}) {
  const target = item.authorProfile
    ? {
        id: item.authorProfile.id,
        type: item.authorProfile.type === 'business' ? ('business' as const) : ('personal' as const),
      }
    : null;
  const profileQuery = useContentProfileQuery(target?.type, target?.id, viewer);
  const profile = profileQuery.data;
  const relationship = profile?.relationship;
  const followMutation = useProfileFollowMutation(viewer ?? null, target);
  const isOwnProfile = Boolean(profile?.viewerCanManage) || Boolean(target && viewer && target.id === viewer.id && target.type === viewer.type);

  if (!target || isOwnProfile) return null;

  const status = relationship?.followStatus;
  const label = status === 'following' ? 'Following' : status === 'requested' ? 'Requested' : 'Follow';

  const updateFollow = (action: 'follow' | 'unfollow') => {
    followMutation.mutate(action, {
      onSuccess: result => {
        if (action === 'follow' && result.data.relationship.followStatus === 'following') {
          track('content_engagement', { surface: engagementSurface, content_type: engagementType(item), action: 'follow' });
        }
      },
      onError: error => {
        showAlert('Couldn’t update follow', error instanceof Error ? error.message : 'Please try again.');
      },
    });
  };

  const onFollowPress = () => {
    if (!relationship?.canFollow || followMutation.isPending) return;
    if (status === 'following' || status === 'requested') {
      showAlert(label, undefined, [
        { text: status === 'requested' ? 'Cancel request' : 'Unfollow', style: 'destructive', onPress: () => updateFollow('unfollow') },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }
    updateFollow('follow');
  };

  return (
    <PressableScale
      accessibilityLabel={`${label} ${item.author}`}
      accessibilityState={{ disabled: followMutation.isPending || !relationship?.canFollow, busy: followMutation.isPending, selected: status === 'following' || status === 'requested' }}
      disabled={followMutation.isPending || !relationship?.canFollow}
      onPress={onFollowPress}
      style={[styles.creatorActionButton, { minWidth: followWidth }]}>
      <View style={styles.creatorActionOutline}>
        <Text style={[styles.creatorActionText, followMutation.isPending && styles.followPending]}>{label}</Text>
      </View>
    </PressableScale>
  );
}

type ReelFeedScreenProps = {
  header?: React.ReactNode;
  showCreateAction?: boolean;
  reserveTabBarSpace?: boolean;
  searchPlayback?: {
    reels: ReelItem[];
    initialIndex: number;
    loadNext: () => void;
    refetch: () => Promise<unknown>;
  };
};

export function ReelFeedScreen({ header, showCreateAction = false, reserveTabBarSpace = false, searchPlayback }: ReelFeedScreenProps) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const isFocused = useIsFocused();
  const analyticsEnabled = useSyncExternalStore(subscribeTelemetryPreferences, getTelemetryPreferences).analytics;
  const [showCreateButton, setShowCreateButton] = useState(true);
  const hideCreateOnSwipe = useRef(false);
  const revealCreateButton = useCallback(() => setShowCreateButton(true), []);
  useEffect(() => {
    hideCreateOnSwipe.current = false;
    if (isFocused) revealCreateButton();
  }, [isFocused, revealCreateButton]);
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const appActiveRef = useRef(appActive);
  const assistantOpen = useAssistantStore(s => Boolean(s.open || s.speaking));
  const route = useRoute<
    | RouteProp<MainTabParamList, 'PlayFeed'>
    | RouteProp<RootStackParamList, 'ProfileClips'>
    | RouteProp<RootStackParamList, 'ProviderClips'>
    | RouteProp<RootStackParamList, 'ProviderVideos'>
    | RouteProp<RootStackParamList, 'SharedClip'>
    | RouteProp<RootStackParamList, 'FlashVideos'>
    | RouteProp<RootStackParamList, 'SearchVideos'>
  >();
  const sharedClip = useSharedClipPlayback();
  const sharedClipRefresh = useSharedClipRefresh();
  const flashVideos = route.name === 'FlashVideos' ? route.params : undefined;
  const handoffId = flashVideos?.handoffId;
  // Subscribe only to the transfer identity, not the controls we publish.
  const handoffSource = useFlashVideoHandoff(useShallow(({ transfer }) => {
    if (!transfer || transfer.id !== handoffId) return null;
    return { mediaKey: transfer.mediaKey, uri: transfer.uri, wasActive: transfer.wasActive, frameUri: transfer.frameUri };
  }));
  useLayoutEffect(() => {
    if (handoffId) return () => endFlashVideoHandoff(handoffId);
  }, [handoffId]);
  const sharedViewer = route.name === 'SharedClip' || route.name === 'FlashVideos' || route.name === 'SearchVideos'
    ? route.params.viewer : undefined;
  const providerList = route.name === 'ProviderVideos' ? route.params : undefined;
  const params = route.params as
    | {
        reelId?: string;
        q?: string;
        profileType?: 'personal' | 'business';
        profileId?: string;
        providerId?: string;
        serviceCategoryId?: string;
        exploreSimilar?: boolean;
        providerHasClips?: boolean;
      }
    | undefined;
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight, fontScale = 1 } = useWindowDimensions();
  // Measure the outer pager, independent of the decoder and attachment size.
  const [pagerFrame, setPagerFrame] = useState<{ width: number; height: number }>();
  const pageWidth = Math.max(1, pagerFrame?.width ?? windowWidth);
  const pageHeight = Math.max(1, pagerFrame?.height ?? windowHeight);
  const tabBarTopInset = useTabBarTopInset();
  const nativePagerGesture = useMainTabVerticalGesture();
  const initialIndex = searchPlayback?.initialIndex ?? flashVideos?.initialIndex ?? providerList?.initialIndex;
  const [currentIndex, setCurrentIndex] = useState(initialIndex ?? 0);
  // Undefined means the pager has not reported visibility yet. Null means
  // the initial handoff must pause until a page is visible again.
  const [visibleEntryKey, setVisibleEntryKey] = useState<string | null | undefined>(handoffId ? undefined : null);
  const [playerOwnerKey, setPlayerOwnerKey] = useState<string | null>(null);
  const [readyEntry, setReadyEntry] = useState<{key: string; uri: ReelItem['videoUrl']} | null>(null);
  const [loadedVideoAspects, setLoadedVideoAspects] = useState<Record<string, {
    uri: ReelItem['videoUrl']; ratio: number;
  }>>({});
  const [bufferingEntryKey, setBufferingEntryKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<SwipePreview | null>(null);
  const previewRef = useRef<SwipePreview | null>(null);
  const swipeSession = useRef<ClipSwipeSession | null>(null);
  const swipeSequence = useRef(0);
  const preloadTrace = useRef(new Map<string, {
    uri: ReelItem['videoUrl']; loadStartedAt?: number; displayReadyAt?: number;
  }>());
  const clearPreview = useCallback(() => {
    if (!previewRef.current) return;
    previewRef.current = null;
    setPreview(null);
  }, []);
  const [muted, setMuted] = useState(false);
  const [swipeDirection, setSwipeDirection] = useState<1 | -1>(1);
  const visibleEntryKeyRef = useRef(visibleEntryKey);
  const activation = useRef<{ key: string; uri: ReelItem['videoUrl']; at: number; distance: number } | null>(null);
  const swipeAt = useRef<{ key: string; clipId: string; at: number } | null>(null);
  const playbackTelemetry = useMemo(() => createClipPlaybackTelemetry({
    impression: params => track('clip_impression', params),
    start: params => track('clip_start', params),
    complete: params => track('clip_complete', params),
    summary: params => track('clip_watch_summary', params),
  }), []);
  const bufferingStartedAtRef = useRef<{ key: string; at: number } | null>(null);
  const updateVisibleEntryKey = useCallback((key: string | null) => {
    if (key) setPlayerOwnerKey(key);
    if (visibleEntryKeyRef.current !== key) {
      bufferingStartedAtRef.current = null;
      playbackTelemetry.suspend();
    }
    visibleEntryKeyRef.current = key;
    setVisibleEntryKey(key);
  }, [playbackTelemetry]);
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 80 }).current;
  const [, setMediaStateVersion] = useState(0);
  const [blockingAlertCount, setBlockingAlertCount] = useState(0);
  const [metadataDetails, setMetadataDetails] = useState<ReelItem['contentMetadata']>();
  const [clipDialog, setClipDialog] = useState<{ kind: 'poll' | 'videos'; postId: string } | null>(null);
  const [likedBy, setLikedBy] = useState<{ postId: string; surface: 'flash' | 'clip'; likeCount: number; viewCount?: number } | null>(null);
  useEffect(() => {
    if (!isFocused) setLikedBy(null);
  }, [isFocused]);
  const [selectedFlashVideos, setSelectedFlashVideos] = useState<Record<string, string>>({});
  const [sharedItem, setSharedItem] = useState<ReelItem | null>(null);
  const [externalShareOpen, setExternalShareOpen] = useState(false);
  const showBlockingAlert = useCallback<typeof Alert.alert>((title, message, buttons, options) => {
    setBlockingAlertCount(count => count + 1);
    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      setBlockingAlertCount(count => Math.max(0, count - 1));
    };
    Alert.alert(title, message, (buttons ?? [{ text: 'OK' }]).map(button => ({
      ...button,
      onPress: () => {
        dismiss();
        button.onPress?.();
      },
    })), {
      ...options,
      onDismiss: () => {
        dismiss();
        options?.onDismiss?.();
      },
    });
  }, []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      appActiveRef.current = state === 'active';
      if (!appActiveRef.current) {
        swipeAt.current = null;
        playbackTelemetry.suspend(undefined, true);
      }
      setAppActive(appActiveRef.current);
    });
    return () => subscription.remove();
  }, [playbackTelemetry]);
  const likeStates = useContentLikes(state => state);
  const [menuReelId, setMenuReelId] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<NonNullable<
    ReelItem['reportTarget']
  > | null>(null);
  const [blockedProfileKeys, setBlockedProfileKeys] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const queryClient = useQueryClient();
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [autoScroll, setAutoScroll] = useState(false);
  const [showSimilarProviders, setShowSimilarProviders] = useState(
    params?.exploreSimilar === true,
  );
  useEffect(() => {
    setShowSimilarProviders(params?.exploreSimilar === true);
  }, [params?.exploreSimilar, params?.providerId]);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const viewedReelIds = useRef(new Set<string>());
  const completedReelIds = useRef(new Set<string>());
  const listRef = useRef<VirtualizedList<LoopedClipFeedEntry>>(null);
  const pagerPhase = useRef<'idle' | 'dragging' | 'settling' | 'programmatic'>('idle');
  const pagerOffset = useRef<number | null>(null);
  const pagerRelease = useRef<{ target: number; reversed: boolean } | null>(null);
  const dragDirection = useRef<1 | -1 | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelSettle = useCallback(() => {
    if (settleTimer.current === null) return;
    clearTimeout(settleTimer.current);
    settleTimer.current = null;
  }, []);
  useEffect(() => cancelSettle, [cancelSettle]);
  const currentIndexRef = useRef(currentIndex);
  const clipPagesRef = useRef<ClipFeedPages>({ entries: [], count: 0 });
  const entryAt = useCallback((index: number) => clipFeedPageAt(clipPagesRef.current, index), []);
  const activeReelIdRef = useRef<string | null>(null);
  const openedProfileReelId = useRef<string | null>(null);
  const feedSignatureRef = useRef('');
  const pageFrameRef = useRef({ width: pageWidth, height: pageHeight });
  const analyticsSessionId = useRef<string | null>(null);
  if (!analyticsSessionId.current) {
    analyticsSessionId.current = createAnalyticsEventId();
  }
  const commentsOpen = useCommentsSheetStore(
    s => s.open || s.closing,
  );
  const clipPreviewProgress = useSharedValue(0);
  const clipPreviewOpen = useCommentsSheetStore(
    s => (s.open || s.closing) && s.clipPreviewProgress === clipPreviewProgress,
  );
  const clipPreviewHasDetails = useCommentsSheetStore(
    s => s.clipPreviewProgress === clipPreviewProgress && Boolean(s.postDetails),
  );
  const commentsPreviewPlaying = useCommentsSheetStore(s =>
    (s.open || s.closing) && s.clipPreviewProgress === clipPreviewProgress &&
    !s.postDetails && s.playbackActive,
  );
  const playbackAllowed = isFocused && appActive && (!commentsOpen || commentsPreviewPlaying) && !assistantOpen &&
    !menuReelId && !reportTarget && !sharedItem && !externalShareOpen &&
    !clipDialog && !metadataDetails && !likedBy && blockingAlertCount === 0 && !isPullRefreshing;
  const playbackAllowedRef = useRef(playbackAllowed);
  playbackAllowedRef.current = playbackAllowed;
  const openComments = useCommentsSheetStore(s => s.openComments);
  const commentCounts = useEngagementStore(s => s.commentCounts);
  const playbackStore = useMemo(createClipPlaybackStore, []);
  const {
    setActiveClip,
    updateProgress: updateClipProgress,
    registerSeekController: registerClipSeekController,
    clear: clearClipPlayback,
  } = playbackStore.getState();
  const providerPlayback = route.name === 'ProviderClips';
  const profilePlayback = route.name === 'ProfileClips';
  const finitePlayback = profilePlayback || Boolean(providerList || sharedClip || flashVideos || searchPlayback);
  const useScrollSettleFallback = Boolean(flashVideos || searchPlayback);
  const standalonePlayback = finitePlayback || providerPlayback;
  const commentsHostKey = standalonePlayback ? route.key : undefined;
  useEffect(() => {
    if (!commentsHostKey || !isFocused) return;
    return () => {
      const sheet = useCommentsSheetStore.getState();
      if (sheet.hostKey === commentsHostKey) sheet.completeClose();
    };
  }, [commentsHostKey, isFocused]);
  const isClipsTab = route.name === 'PlayFeed' && !standalonePlayback;
  const mediaBottom = reserveTabBarSpace ? tabBarTopInset : insets.bottom;
  const mediaHeight = Math.max(1, pageHeight - (searchPlayback ? 0 : mediaBottom));
  const extraBottomGapForBlur = searchPlayback ? Math.max(0, tabBarTopInset - mediaBottom) : 0;
  const actionVariant = 'over-media-outline';
  const preloadEnabled = useClipPreload(playbackAllowed && !commentsOpen && !sharedClip);
  useEffect(() => {
    if (!playbackAllowed || commentsOpen) {
      clearPreview();
      bufferingStartedAtRef.current = null;
      setBufferingEntryKey(null);
    }
  }, [clearPreview, commentsOpen, playbackAllowed]);
  const { active: activeViewerProfile } = useActiveProfile();
  const activeViewer = useMemo(
    () =>
      sharedViewer ?? (activeViewerProfile
        ? {
            id: activeViewerProfile.id,
            type: identityProfileType(activeViewerProfile),
          }
        : undefined),
    [activeViewerProfile, sharedViewer],
  );
  const sharedPublisher = sharedItem?.contentMetadata?.visibility === 'public'
    ? sharedItem.authorProfile
    : undefined;
  const sharedProfile = useContentProfileQuery(
    sharedPublisher?.type === 'business' ? 'business' : sharedPublisher ? 'personal' : undefined,
    sharedPublisher?.id,
    activeViewer,
  );
  // The promotions service returns links to separately published public media.
  const publicPromotionLink = sharedItem?.contentMetadata?.visibility === 'public'
    ? sharedItem.promotion?.shareUrl
    : undefined;
  const sharedClipLink = sharedItem && (
    publicPromotionLink || (
      sharedItem.reportTarget?.kind === 'legacy_reel' ||
      (sharedPublisher && !sharedProfile.isError && sharedProfile.data?.isPrivate === false)
        ? clipShareUrl(sharedItem.id, sharedItem.sourceFormat)
        : undefined
    )
  );
  const globalReelsQuery = useReelsQuery(
    !standalonePlayback,
    activeViewer,
  );
  const profileReelsQuery = useProfileClipReelsQuery(
    profilePlayback ? params?.profileType : undefined,
    profilePlayback ? params?.profileId : undefined,
    activeViewer,
  );
  const providerReelsQuery = useProviderCategoryClipsQuery(
    providerPlayback ? params?.providerId : undefined,
    providerPlayback ? params?.serviceCategoryId : undefined,
    activeViewer,
  );
  // `loadedReels` is the one canonical collection used by the global feed.
  // It only contains server-published Clips and preserves page order
  // (publishedAt DESC) while removing overlap caused by refreshes/cursors.
  const loadedReels = useMemo(
    () =>
      mergeLoadedReelPages(
        (globalReelsQuery.data?.pages ?? []).map(page => page.items),
      ),
    [globalReelsQuery.data?.pages],
  );
  const loadedProviderReels = useMemo(
    () =>
      mergeLoadedReelPages(
        (providerReelsQuery.data?.pages ?? []).map(page => page.items),
      ),
    [providerReelsQuery.data?.pages],
  );
  // When the profile still reports zero Clips, keep loading this provider's
  // own rows so an onboarding introduction video can appear before peers.
  const providerOwnReels = useMemo(() => {
    if (!providerPlayback || !params?.providerId) return EMPTY_REELS;
    return loadedProviderReels.filter(
      reel =>
        reel.authorProfile?.id === params.providerId ||
        reel.contentMetadata?.providerId === params.providerId,
    );
  }, [providerPlayback, params?.providerId, loadedProviderReels]);
  const viewerSuffix = activeViewerProfile
    ? `&viewerProfileType=${encodeURIComponent(identityProfileType(activeViewerProfile))}&viewerProfileId=${encodeURIComponent(activeViewerProfile.id)}`
    : '';
  const live = useLivePendingClips({
    enabled: !standalonePlayback,
    loadedReels,
    viewerSuffix,
  });
  const jumpToTopRef = useRef(false);
  const revealedReelIdRef = useRef<string | null>(null);
  // Only show the explicit empty/explore step after the provider feed has
  // loaded and still has no own Clips. A stale providerHasClips=false must
  // not hide an introduction video that the API just published.
  const showingProviderEmptyStep =
    providerPlayback &&
    params?.providerHasClips === false &&
    !showSimilarProviders &&
    !providerReelsQuery.isLoading &&
    Boolean(providerReelsQuery.data) &&
    providerOwnReels.length === 0;
  const providerListReels = useMemo(() => providerList?.videos.map((video): ReelItem => ({
    id: video.id,
    author: video.name,
    authorProfile: { type: 'business', id: video.id },
    title: '',
    caption: '',
    videoUrl: video.url,
    posterUrl: video.poster ?? '',
    likeCount: 0,
    commentCount: 0,
  })), [providerList]);
  const sharedReels = useMemo(() => sharedClip ? [sharedClip] : undefined, [sharedClip]);
  const queriedReels = searchPlayback?.reels ?? sharedReels ?? flashVideos?.reels ?? providerListReels ?? (providerPlayback
    ? params?.providerHasClips === false && !showSimilarProviders
      ? providerOwnReels
      : loadedProviderReels
    : profilePlayback
      ? profileReelsQuery.data
      : loadedReels);
  const refetch = searchPlayback?.refetch ?? sharedClipRefresh ?? (providerPlayback
    ? providerReelsQuery.refetch
    : profilePlayback
      ? profileReelsQuery.refetch
      : globalReelsQuery.refetch);
  const refreshingPlaybackUrlsRef = useRef(false);
  const refreshPlaybackUrls = useCallback(async (item: ReelItem) => {
    if (refreshingPlaybackUrlsRef.current) return;
    refreshingPlaybackUrlsRef.current = true;
    try {
      if (flashVideos && activeViewer && item.activeFlashVideoId) {
        const post = await loadSharedKnockPost('flash', item.id, activeViewer);
        const refreshed = flashVideoRouteParams([mapApiFlashPost(post)], item.id, item.activeFlashVideoId, activeViewer);
        if (!refreshed) throw new Error('This video is no longer available.');
        navigation.setParams({
          reels: flashVideos.reels.flatMap(reel => reel.id !== item.id ? [reel] :
            refreshed.reels.filter(video => video.activeFlashVideoId === reel.activeFlashVideoId)),
        });
      } else {
        await refetch();
      }
    } catch (error) {
      if (flashVideos && isSharedPostUnavailable(error)) {
        setHiddenIds(previous => new Set(previous).add(item.id));
      }
    } finally {
      refreshingPlaybackUrlsRef.current = false;
    }
  }, [activeViewer, flashVideos, navigation, refetch]);
  const pagedQuery = providerPlayback ? providerReelsQuery : globalReelsQuery;
  const restrictingToProviderOwn =
    providerPlayback &&
    params?.providerHasClips === false &&
    !showSimilarProviders;
  const hasNextPage =
    !finitePlayback &&
    !restrictingToProviderOwn &&
    Boolean(pagedQuery.hasNextPage);
  const isFetchingNextPage =
    !finitePlayback &&
    !restrictingToProviderOwn &&
    pagedQuery.isFetchingNextPage;
  const hasReachedEndOfServerFeed = finitePlayback
    ? true
    : restrictingToProviderOwn
      ? Boolean(providerReelsQuery.data)
      : Boolean(pagedQuery.data) &&
        !hasNextPage &&
        !isFetchingNextPage;
  // Content-feed results are already block-filtered on the server. Also hydrate
  // the local block list so newly blocked profiles hide immediately.
  useEffect(() => {
    let active = true;

    listBlockedProfiles()
      .then(blocks => {
        if (!active) return;
        setBlockedProfileKeys(previous => {
          const next = new Set(previous);
          let changed = false;
          for (const block of blocks) {
            const key = profileKey(block);
            if (!next.has(key)) {
              next.add(key);
              changed = true;
            }
          }
          return changed ? next : previous;
        });
      })
      // A signed-out, offline, or older-server session must not prevent the
      // feed from rendering. A newly created local block still hides at once.
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, []);
  // Keep the empty state referentially stable so a loading/refetch transition
  // cannot make FlatList think its data changed and recalculate its viewport.
  const feedReels = queriedReels ?? EMPTY_REELS;
  const feedLoading = providerList || sharedClip || flashVideos || searchPlayback ? false : providerPlayback
    ? providerReelsQuery.isLoading
    : profilePlayback
      ? profileReelsQuery.isLoading
      : globalReelsQuery.isLoading;
  const feedError = providerList || sharedClip || flashVideos || searchPlayback ? null : providerPlayback
    ? providerReelsQuery.error
    : profilePlayback
      ? profileReelsQuery.error
      : globalReelsQuery.error;
  const [searchPhrase,setSearchPhrase] = useState(params?.q ?? '');
  useEffect(()=>setSearchPhrase(params?.q ?? ''),[params?.q]);
  const genieQ = searchPhrase.trim().toLowerCase();
  const reels = useMemo(() => {
    const visibleReels = withoutHiddenClips(feedReels, hiddenIds).filter(
      reel =>
        !reel.authorProfile ||
        !blockedProfileKeys.has(profileKey(reel.authorProfile)),
    );
    if (!genieQ) return visibleReels;
    return visibleReels.filter(
      r =>
        r.title?.toLowerCase().includes(genieQ) ||
        r.caption?.toLowerCase().includes(genieQ) ||
        r.author?.toLowerCase().includes(genieQ) ||
        r.contentMetadata?.hashtags?.some(tag => tag.toLowerCase().includes(genieQ.replace(/^#/, ''))),
    );
  }, [blockedProfileKeys, feedReels, genieQ, hiddenIds]);
  const activeIntro = providerList ? reels[currentIndex] : undefined;
  const introQuery = useProviderIntroReelQuery(activeIntro?.id, activeIntro?.videoUrl, activeViewer);
  useGenieScreen({
    domain:'clips', filters:{q:searchPhrase.trim() || undefined},
    status:feedError?'error':feedLoading?'loading':'ready',
    partial:!hasReachedEndOfServerFeed,
    rows:reels.map(r=>({id:r.id,name:r.title || r.caption || 'Clip',detail:r.author,
      open:()=>navigation.setParams({reelId:r.id})})),
  }, next=>setSearchPhrase(next.q ?? ''), !standalonePlayback);
  const loopedReels = useMemo(
    () => buildLoopedClipFeed(
      reels.map(reel => selectFlashVideo(reel, selectedFlashVideos[reel.id])),
      false,
      flashVideos ? reel => JSON.stringify([reel.id, reel.activeFlashVideoId]) : undefined,
    ),
    [flashVideos, reels, selectedFlashVideos],
  );
  // A virtual next cycle keeps the incoming page/decoder in place through
  // the wrap. Increase the item count as needed without retaining past rows.
  const canLoop = loopCompleteClipsFeedWhenExhausted && !finitePlayback &&
    hasReachedEndOfServerFeed && loopedReels.length > 1;
  const clipPageCount = canLoop ? Math.max(loopedReels.length + 1, currentIndex + 2) : loopedReels.length;
  const clipPages = useMemo(() => ({ entries: loopedReels, count: clipPageCount }), [loopedReels, clipPageCount]);
  clipPagesRef.current = clipPages;
  const currentEntry = clipFeedPageAt(clipPages, currentIndex);
  const engagementSurface = flashVideos ? 'flash' : searchPlayback ? 'search' : sharedClip ? 'share'
    : profilePlayback ? 'profile' : providerList || providerPlayback ? 'needs' : 'clips';
  const entryPoint = flashVideos ? 'flash' : searchPlayback ? 'search' : sharedClip ? 'share'
    : profilePlayback ? 'profile' : providerPlayback ? 'other' : 'clips_feed';
  const pageKey = currentEntry?.key;
  const clipId = analyticsEnabled && isFocused && currentEntry && !providerList && currentEntry.reel.sourceFormat !== 'flash'
    ? currentEntry.reel.id : undefined;
  const analyticsContentId = providerPlayback ? undefined : clipAnalyticsId(currentEntry?.reel);
  const clipExposure = useMemo<ClipExposure | undefined>(() => clipId && pageKey ? {
    clipId, pageKey, params: { entry_point: entryPoint, content_id: analyticsContentId },
  } : undefined, [analyticsContentId, clipId, entryPoint, pageKey]);
  const visibleFlashPost = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!analyticsEnabled) {
      playbackTelemetry.discard();
      swipeAt.current = null;
      visibleFlashPost.current = undefined;
      return;
    }
    if (!isFocused) visibleFlashPost.current = undefined;
    if (!isFocused || !clipExposure) playbackTelemetry.finish();
    if (!playbackAllowed || !currentEntry || currentEntry.key !== visibleEntryKey) {
      playbackTelemetry.suspend(undefined, !playbackAllowed);
      return;
    }
    if (!clipExposure && currentEntry.reel.sourceFormat === 'flash') {
      if (visibleFlashPost.current !== currentEntry.reel.id) {
        visibleFlashPost.current = currentEntry.reel.id;
        track('post_view', { surface: engagementSurface });
      }
    } else {
      visibleFlashPost.current = undefined;
    }
    if (clipExposure) {
      const start = swipeAt.current;
      playbackTelemetry.expose(clipExposure,
        start?.key === clipExposure.pageKey && start.clipId === clipExposure.clipId ? start.at : undefined);
      swipeAt.current = null;
    }
  }, [analyticsEnabled, clipExposure, currentEntry, engagementSurface, isFocused, playbackAllowed, playbackTelemetry, visibleEntryKey]);
  useLayoutEffect(() => () => playbackTelemetry.finish(), [playbackTelemetry]);
  const sourceAspect = currentEntry?.reel.playback?.aspectRatio ?? 0;
  const previewAspect = Number.isFinite(sourceAspect) && sourceAspect > 0 ? sourceAspect : 9 / 16;
  const previewFrame = getCommentsPreviewFrame(pageWidth, pageHeight, insets.top, previewAspect, clipPreviewHasDetails);
  const previewMediaStyle = useAnimatedStyle(() => {
    const progress = clipPreviewProgress.value;
    return {
      width: pageWidth + (previewFrame.width - pageWidth) * progress,
      height: mediaHeight + (previewFrame.height - mediaHeight) * progress,
      left: previewFrame.left * progress,
      top: previewFrame.top * progress,
      borderRadius: CLIP_CAPTION_PREVIEW_GAP * progress,
    };
  });
  const clipChromeStyle = useAnimatedStyle(() => ({
    opacity: 1 - clipPreviewProgress.value,
  }));
  const feedChromeStyle = useAnimatedStyle(() => ({
    opacity: 1 - clipPreviewProgress.value,
  }));
  const dialogItem = clipDialog && loopedReels.find(entry => entry.reel.id === clipDialog.postId)?.reel;
  const adjacentIndex = entryAt(currentIndex + swipeDirection) ? currentIndex + swipeDirection : currentIndex - swipeDirection;
  const preloadIndex = preloadEnabled && currentEntry &&
    bufferingEntryKey !== currentEntry.key && entryAt(adjacentIndex) &&
    readyEntry?.key === currentEntry.key && readyEntry.uri === currentEntry.reel.videoUrl
    ? adjacentIndex
    : undefined;
  const warmedIndex = useRef(preloadIndex);
  warmedIndex.current = preloadIndex;
  const preloadEntry = preloadIndex === undefined ? undefined : entryAt(preloadIndex);
  const nativeSwipeTarget = preloadEntry && !feedMediaMemory.get(playbackMemoryKey(preloadEntry.reel, Boolean(providerList))).paused
    ? preloadEntry : undefined;
  const nativeSwipeConfig = playbackAllowed && !commentsOpen && currentEntry ? {
    activeId: currentEntry.key,
    targetId: nativeSwipeTarget?.key ?? null,
    direction: nativeSwipeTarget && preloadIndex !== undefined ? Math.sign(preloadIndex - currentIndex) : 0,
    pageHeight,
  } : null;
  const nativePaging = Boolean(AndroidClipSwipePreview && nativeSwipeConfig);

  useEffect(() => {
    const signature = reels.map(reel => reel.id).join('|');
    const previousSignature = feedSignatureRef.current;
    feedSignatureRef.current = signature;
    if (!previousSignature || previousSignature === signature) return;

    const current = currentIndexRef.current;
    const activeId = activeReelIdRef.current;
    const retainedIndex = activeId && clipFeedPageAt(clipPagesRef.current, current)?.reel.id === activeId
      ? current
      : reels.findIndex(reel => reel.id === activeId);
    const jumpToTop = jumpToTopRef.current;
    jumpToTopRef.current = false;
    const nextIndex = jumpToTop ? 0 : retainedIndex >= 0
      ? retainedIndex
      : Math.max(0, Math.min(currentIndexRef.current, reels.length - 1));
    // Appending a server page does not move the current row. Scrolling to it
    // again can interrupt its playback and discard the prepared neighbour.
    if (!jumpToTop && retainedIndex === currentIndexRef.current) return;
    cancelSettle();
    clearPreview();
    swipeSession.current = null;
    pagerPhase.current = 'idle';
    pagerOffset.current = null;
    // A previous viewability token is no longer evidence that this row is on
    // screen after an insertion, removal or refresh changes its page offset.
    if (nextIndex !== currentIndexRef.current || reels[nextIndex]?.id !== activeReelIdRef.current) {
      updateVisibleEntryKey(null);
    }
    currentIndexRef.current = nextIndex;
    activeReelIdRef.current = reels[nextIndex]?.id ?? null;
    setCurrentIndex(nextIndex);
    requestAnimationFrame(() => {
      if (reels.length) {
        listRef.current?.scrollToIndex({ index: nextIndex, animated: false });
      }
    });
  }, [cancelSettle, clearPreview, reels, updateVisibleEntryKey]);

  useEffect(() => {
    const activeEntry = clipFeedPageAt(clipPages, currentIndex);
    activeReelIdRef.current = activeEntry?.reel.id ?? null;
    setActiveClip(playbackAllowed && activeEntry && activeEntry.key === visibleEntryKey ? activeEntry.key : null);
  }, [currentIndex, clipPages, playbackAllowed, setActiveClip, visibleEntryKey]);

  useEffect(() => clearClipPlayback, [clearClipPlayback]);

  useEffect(() => {
    const reelId = params?.reelId;
    if (!reelId || !reels.length || sharedClip) return;
    if (profilePlayback && openedProfileReelId.current === reelId) return;
    const idx = reels.findIndex(r => r.id === reelId);
    if (
      idx < 0 &&
      !profilePlayback &&
      !providerPlayback &&
      revealedReelIdRef.current !== reelId &&
      globalReelsQuery.isSuccess
    ) {
      // A shared link can point at a clip that is not in the loaded pages.
      revealedReelIdRef.current = reelId;
      jumpToTopRef.current = true;
      live.revealClip(reelId).then(
        found => {
          if (!found) jumpToTopRef.current = false;
        },
        () => {
          jumpToTopRef.current = false;
        },
      );
      return;
    }
    if (idx >= 0) {
      if (profilePlayback) openedProfileReelId.current = reelId;
      cancelSettle();
      clearPreview();
      swipeSession.current = null;
      pagerPhase.current = 'idle';
      pagerOffset.current = null;
      if (idx !== currentIndexRef.current) updateVisibleEntryKey(null);
      currentIndexRef.current = idx;
      setCurrentIndex(idx);
      requestAnimationFrame(() => {
        listRef.current?.scrollToIndex({ index: idx, animated: false });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params?.reelId, profilePlayback, providerPlayback, reels, sharedClip]);

  const seekBottom = (reserveTabBarSpace ? tabBarTopInset : Math.max(insets.bottom, 8)) + CLIP_SEEK_TAB_GAP;
  // The track is anchored to the bar; keep caption controls above its hit area.
  const bottomSafe = seekBottom + CLIP_SEEK_TOUCH_HEIGHT;
  const railBottom = reserveTabBarSpace
    ? Math.max(bottomSafe + 54, Math.max(insets.bottom, 8) + 140)
    : bottomSafe + 54;
  const followWidth = Math.max(90, Math.ceil(88 * fontScale));
  const stackCreatorControls = pageWidth < 350 || fontScale >= 1.3;

  // Device rotation, split-screen resizing, and Dynamic Type/window changes
  // are legitimate page-frame changes. Re-anchor the current page exactly
  // once for those changes instead of allowing FlatList to retain a stale
  // offset. Normal video ready/play/pause events do not change this frame.
  useEffect(() => {
    const previous = pageFrameRef.current;
    if (previous.width === pageWidth && previous.height === pageHeight) {
      return;
    }

    pageFrameRef.current = { width: pageWidth, height: pageHeight };
    cancelSettle();
    clearPreview();
    swipeSession.current = null;
    pagerPhase.current = 'idle';
    pagerOffset.current = null;
    const frame = requestAnimationFrame(() => {
      listRef.current?.scrollToOffset({
        offset: currentIndexRef.current * pageHeight,
        animated: false,
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [cancelSettle, clearPreview, pageHeight, pageWidth]);

  const trackPlayback = useCallback(
    (reel: ReelItem, watchedMs: number, completed: boolean) => {
      if (!Number.isFinite(watchedMs) || watchedMs < 0) return;

      const reelId = reel.id;
      const contentPostId =
        reel.reportTarget?.kind === 'content_post'
          ? reel.reportTarget.id
          : null;
      const shouldRecordView =
        !viewedReelIds.current.has(reelId) &&
        (watchedMs >= MINIMUM_VIEW_WATCH_MS || completed);
      if (shouldRecordView) {
        viewedReelIds.current.add(reelId);
        if (contentPostId) {
          // Content Clips have a server-owned, idempotent view counter. A
          // completed Clip is still only one view, not a second completion
          // event, so ranking cannot be inflated by a single playback.
          const event = {
            eventId: createAnalyticsEventId(),
            watchedMs: Math.max(MINIMUM_VIEW_WATCH_MS, watchedMs),
          };
          if (flashVideos || reel.sourceFormat === 'flash') {
            if (activeViewer && !reel.viewerCanManage) void recordContentFlashView(contentPostId, event, activeViewer);
          } else {
            void recordContentClipView(contentPostId, event);
          }
          return;
        }

        // Legacy Reels retain their existing analytics contract.
        recordReelAnalyticsEvent(reelId, {
          eventType: 'view',
          watchedMs,
          completed: false,
          sessionId: analyticsSessionId.current ?? undefined,
        }).catch(() => undefined);
      }

      if (contentPostId) return;

      if (completed && !completedReelIds.current.has(reelId)) {
        completedReelIds.current.add(reelId);
        recordReelAnalyticsEvent(reelId, {
          eventType: 'view',
          watchedMs,
          completed: true,
          sessionId: analyticsSessionId.current ?? undefined,
        }).catch(() => undefined);
      }
    },
    [activeViewer, flashVideos],
  );

  const clipLikeTarget = useCallback((item: ReelItem) => {
    const contentPostId = item.reportTarget?.kind === 'content_post' ? item.reportTarget.id : undefined;
    return contentLikeTarget(contentPostId ?? item.id, activeViewer, Boolean(contentPostId));
  }, [activeViewer]);
  const clipLikeBaseline = (item: ReelItem) => ({ reaction: item.liked ? 'like' as const : null, count: item.likeCount });
  const clipLikeState = (item: ReelItem) =>
    likeStates[clipLikeTarget(item).key] ?? unchangedReaction(clipLikeBaseline(item));
  const toggleLike = (item: ReelItem) => {
    const target = clipLikeTarget(item);
    const current = currentContentReaction(target);
    requestContentReaction(target, clipLikeBaseline(item), (current?.liked ?? item.liked) ? null : 'like', () => {
      track('content_engagement', { surface: engagementSurface, content_type: engagementType(item), action: 'like' });
    });
  };
  const likeClip = (item: ReelItem) => {
    requestContentReaction(clipLikeTarget(item), clipLikeBaseline(item), 'like', () => {
      track('content_engagement', { surface: engagementSurface, content_type: engagementType(item), action: 'like' });
    });
  };

  const loadNextSearchPage = searchPlayback?.loadNext;
  const fetchNextServerPage = useCallback(() => {
    if (!playbackAllowedRef.current) return;
    if (loadNextSearchPage) {
      loadNextSearchPage();
      return;
    }
    if (
      finitePlayback ||
      !hasNextPage ||
      isFetchingNextPage ||
      pagedQuery.isFetching
    ) {
      return;
    }
    pagedQuery.fetchNextPage({ cancelRefetch: false }).catch(() => undefined);
  }, [
    hasNextPage,
    isFetchingNextPage,
    pagedQuery,
    finitePlayback,
    loadNextSearchPage,
  ]);
  const fetchNextServerPageRef = useRef(fetchNextServerPage);
  fetchNextServerPageRef.current = fetchNextServerPage;

  const activatePage = useCallback((nextIndex: number, swipeStartedAt?: number) => {
    const entry = entryAt(nextIndex);
    if (!entry) return;
    const previousIndex = currentIndexRef.current;
    if (nextIndex !== previousIndex) {
      swipeAt.current = swipeStartedAt === undefined ? null : { key: entry.key, clipId: entry.reel.id, at: swipeStartedAt };
    }
    if (visibleEntryKeyRef.current !== entry.key && (!activation.current || activation.current.key !== entry.key)) {
      activation.current = { key: entry.key, uri: entry.reel.videoUrl, at: Date.now(), distance: Math.abs(nextIndex - previousIndex) };
    }
    if (nextIndex !== previousIndex) setSwipeDirection(nextIndex > previousIndex ? 1 : -1);
    currentIndexRef.current = nextIndex;
    activeReelIdRef.current = entry.reel.id;
    updateVisibleEntryKey(entry.key);
    setCurrentIndex(nextIndex);

    // Request the following chronological page before a viewer reaches the
    // current tail. The loop sentinel is only appended after the server has
    // explicitly exhausted this cursor, so this never starts a local cycle
    // while another server page is available.
    if (nextIndex >= clipPagesRef.current.count - 3) {
      fetchNextServerPageRef.current();
    }
  }, [entryAt, updateVisibleEntryKey]);

  const pageHeightRef = useRef(pageHeight);
  pageHeightRef.current = pageHeight;
  useLayoutEffect(() => {
    if (appActive || pagerPhase.current === 'idle') return;

    // The OS can cancel a swipe without sending the ScrollView's final event.
    // Return the pager to the last committed clip before a later resume.
    cancelSettle();
    clearPreview();
    swipeSession.current = null;
    pagerRelease.current = null;
    pagerPhase.current = 'idle';
    hideCreateOnSwipe.current = false;
    const index = currentIndexRef.current;
    const offset = index * pageHeightRef.current;
    pagerOffset.current = offset;
    listRef.current?.scrollToOffset({ offset, animated: false });
    updateVisibleEntryKey(entryAt(index)?.key ?? null);
  }, [appActive, cancelSettle, clearPreview, entryAt, updateVisibleEntryKey]);
  const pageAtRest = useCallback((offset: number) => {
    const height = pageHeightRef.current;
    const index = Math.round(offset / height);
    // Native offsets can differ slightly because Android reports physical
    // pixels converted to dp. Partial pages must never start playback.
    if (!entryAt(index) || Math.abs(offset - index * height) > 2) return null;
    return index;
  }, [entryAt]);

  const swipeInput = (offset: number) => ({
    index: currentIndexRef.current,
    pageCount: clipPagesRef.current.count,
    pageHeight: pageHeightRef.current,
    offset,
  });
  const noteIncoming = (index: number | null) => {
    const session = swipeSession.current;
    const entry = index === null ? undefined : entryAt(index);
    if (!session || !entry || session.visible.has(entry.key)) return;
    session.visible.add(entry.key);
    if (__DEV__) {
      const timing = preloadTrace.current.get(entry.key);
      if (timing?.uri === entry.reel.videoUrl) {
        if (timing.loadStartedAt !== undefined) traceSwipe(session.id, entry, 'preload_started', timing.loadStartedAt);
        if (timing.displayReadyAt !== undefined) traceSwipe(session.id, entry, 'display_ready', timing.displayReadyAt);
      }
      traceSwipe(session.id, entry, 'incoming_visible');
    }
  };
  const previewPage = (index: number | null) => {
    if (AndroidClipSwipePreview) return;
    const session = swipeSession.current;
    const entry = index === null ? undefined : entryAt(index);
    if (!session || !entry || !playbackAllowedRef.current || index !== warmedIndex.current ||
        playbackStore.getState().isScrubbing()) return;
    if (session.previewed.has(entry.key)) return;
    session.previewed.add(entry.key);
    const selected = { session: session.id, key: entry.key, uri: entry.reel.videoUrl };
    previewRef.current = selected;
    setPreview(selected);
  };

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      if (pagerPhase.current !== 'idle') return;
      const visiblePage = visibleClipFeedPage(entryAt, viewableItems);
      if (!appActiveRef.current && visiblePage?.index !== currentIndexRef.current) return;
      const offset = pagerOffset.current;
      if (!visiblePage) {
        if (offset === null || pageAtRest(offset) === null) updateVisibleEntryKey(null);
        return;
      }
      if (offset !== null && pageAtRest(offset) !== visiblePage.index) return;
      activatePage(visiblePage.index);
    },
  ).current;

  const settlePage = useCallback((offset: number) => {
    if (!appActiveRef.current || pagerPhase.current === 'dragging' || !Number.isFinite(offset) || !clipPagesRef.current.count) return;
    const measuredIndex = pageAtRest(offset);
    const height = pageHeightRef.current;
    const release = pagerPhase.current === 'settling' ? pagerRelease.current : null;
    const requestedIndex = release?.target;
    const current = currentIndexRef.current;
    const nearestIndex = Math.max(
      0,
      Math.min(clipPagesRef.current.count - 1, Math.round(offset / height)),
    );
    // Android can deliver a stale release sample while its native pager still
    // completes the swipe. Keep that landing unless the finger reversed.
    const useNativeLanding = Platform.OS === 'android' && requestedIndex === current && !release?.reversed &&
      measuredIndex !== null && measuredIndex !== current;
    const skippedPastPrediction = Math.abs(nearestIndex - current) > 1;
    const landingIndex = measuredIndex ?? nearestIndex;
    const nextIndex = useNativeLanding || skippedPastPrediction ? landingIndex : requestedIndex ?? landingIndex;
    const restingOffset = nextIndex * height;
    if (measuredIndex !== nextIndex) {
      // Restore the intended full page before handing it playback ownership.
      // Some Android flings settle at the starting page despite release speed.
      listRef.current?.scrollToOffset({ offset: restingOffset, animated: false });
    }
    if (
      hideCreateOnSwipe.current &&
      pagerPhase.current === 'settling' &&
      nextIndex !== currentIndexRef.current
    ) {
      setShowCreateButton(false);
    }
    hideCreateOnSwipe.current = false;
    cancelSettle();
    pagerOffset.current = restingOffset;
    pagerRelease.current = null;
    pagerPhase.current = 'idle';
    const session = swipeSession.current;
    const entry = entryAt(nextIndex);
    if (session && entry) {
      if (useNativeLanding) traceSwipe(session.id, entry, 'native_landing_used');
      session.settledKey = entry.key;
      traceSwipe(session.id, entry, 'page_settled');
    }
    // Commit in the same render as preview removal. The receiving player
    // keeps the position it reached while muted.
    clearPreview();
    activatePage(nextIndex, session?.analyticsStartedAt);
  }, [activatePage, cancelSettle, clearPreview, entryAt, pageAtRest]);

  const settleIfQuiet = useCallback(() => {
    cancelSettle();
    // A short release may have no native momentum event (especially on iOS).
    // Give an off-grid offset more time to reach its native snap boundary.
    const offset = pagerOffset.current;
    if (offset === null) return;
    const quietTime = pageAtRest(offset) === null ? 300 : 140;
    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      if (pagerOffset.current !== null && (pagerPhase.current === 'settling' || pagerPhase.current === 'programmatic')) {
        settlePage(pagerOffset.current);
      }
    }, quietTime);
  }, [cancelSettle, pageAtRest, settlePage]);

  const onPagerBeginDrag = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!appActiveRef.current || playbackStore.getState().isScrubbing()) return;
    hideCreateOnSwipe.current = isFocused && showCreateAction;
    cancelSettle();
    clearPreview();
    pagerOffset.current = event.nativeEvent.contentOffset.y;
    const at = pagerEventTime(event);
    swipeSession.current = {
      id: ++swipeSequence.current,
      lastOffset: pagerOffset.current,
      lastAt: at,
      startedAt: at,
      analyticsStartedAt: analyticsEnabled ? performance.now() : undefined,
      visible: new Set(),
      previewed: new Set(),
    };
    pagerPhase.current = 'dragging';
    pagerRelease.current = null;
    dragDirection.current = null;
    updateVisibleEntryKey(null);
  };

  const onPagerScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!appActiveRef.current || playbackStore.getState().isScrubbing()) return;
    const session = swipeSession.current;
    const at = pagerEventTime(event);
    if (session && at < session.startedAt) return;
    const offset = event.nativeEvent.contentOffset.y;
    pagerOffset.current = offset;
    const input = swipeInput(offset);
    if (pagerPhase.current === 'dragging') {
      const delta = offset - currentIndexRef.current * pageHeight;
      const direction = delta > 18 ? 1 : delta < -18 ? -1 : null;
      if (direction !== null && direction !== dragDirection.current) {
        dragDirection.current = direction;
        setSwipeDirection(direction);
      }
      const incoming = incomingClipPage(input);
      noteIncoming(incoming);
      if (session) {
        const elapsed = at - session.lastAt;
        const velocity = elapsed > 0 ? (offset - session.lastOffset) / elapsed : 0;
        if (velocity !== 0) session.lastMovement = { at, velocity };
        session.lastAt = at;
        session.lastOffset = offset;
        const previewing = previewRef.current;
        if (previewing && (incoming === null || entryAt(incoming)?.key !== previewing.key ||
            (Math.abs(velocity) > 0.18 && Math.sign(velocity) !== Math.sign(delta)))) {
          clearPreview();
        }
        previewPage(movingClipPrediction(input, velocity));
      }
    } else if (pagerPhase.current !== 'idle') {
      if (pagerPhase.current === 'settling') {
        const incoming = incomingClipPage(input);
        noteIncoming(incoming);
        if (previewRef.current && Math.abs(offset - input.index * input.pageHeight) > input.pageHeight + 8) {
          clearPreview();
        }
      }
      if (!nativePaging || useScrollSettleFallback || pagerPhase.current === 'programmatic') settleIfQuiet();
    }
  };

  const onPagerEndDrag = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (pagerPhase.current !== 'dragging' || playbackStore.getState().isScrubbing()) return;
    const { contentOffset, velocity } = event.nativeEvent;
    const session = swipeSession.current;
    const at = pagerEventTime(event);
    if (!session || at < session.startedAt) return;
    const index = currentIndexRef.current;
    if (nativePaging) {
      pagerOffset.current = contentOffset.y;
      pagerPhase.current = 'settling';
      // A standalone viewer can receive scroll events without a native page-settled
      // callback (for example with an older Android binary). Commit only
      // once scrolling is quiet so an off-page player cannot start early.
      if (useScrollSettleFallback) settleIfQuiet();
      return;
    }
    const distance = contentOffset.y - index * pageHeight;
    // Android can report zero release velocity after a short flick. Use
    // the measured drag speed as a fallback with the same displacement.
    const elapsed = at - session.startedAt;
    const recentElapsed = at - session.lastAt;
    // A stopped drag has no new scroll samples. Don't use its average speed
    // to turn a short pull into a flick after the user has held it in place.
    const releaseVelocity = recentElapsed > 0 && recentElapsed < 160
      ? (contentOffset.y - session.lastOffset) / recentElapsed
      : session.lastAt === session.startedAt && elapsed > 0 ? distance / elapsed : 0;
    // End-drag may repeat the last scroll offset with zero reported velocity.
    // A recent movement sample can still distinguish a flick from a held drag.
    const recentMovement = session.lastMovement;
    const measuredVelocity = releaseVelocity || (
      recentMovement && at - recentMovement.at <= 65 ? recentMovement.velocity : 0
    );
    const nativeVelocity = (velocity?.y ?? 0) * (Platform.OS === 'android' ? -1 : 1);
    const input = swipeInput(contentOffset.y);
    const target = releasedClipPage(input, nativeVelocity || measuredVelocity);
    pagerRelease.current = { target, reversed: isReverseClipRelease(input, nativeVelocity) };
    pagerOffset.current = contentOffset.y;
    pagerPhase.current = 'settling';
    noteIncoming(incomingClipPage(input));
    if (previewRef.current && (target === index || entryAt(target)?.key !== previewRef.current.key)) {
      clearPreview();
    }
    if (target !== index) previewPage(target);
    // A slow drag can already be on its final page when the finger lifts.
    if (velocity?.y === 0 && pageAtRest(contentOffset.y) === target) {
      settlePage(contentOffset.y);
      return;
    }
    settleIfQuiet();
  };

  const onPagerMomentumEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (nativePaging && pagerPhase.current !== 'programmatic') return;
    const session = swipeSession.current;
    if (session && pagerEventTime(event) < session.startedAt) return;
    const offset = event.nativeEvent.contentOffset.y;
    if (Platform.OS === 'android' && pagerPhase.current === 'settling' && pageAtRest(offset) === null) {
      // Replacing a native snap can emit momentum end for the cancelled
      // animation. Wait for the pager to align or actually stop scrolling.
      pagerOffset.current = offset;
      settleIfQuiet();
      return;
    }
    if (pagerPhase.current === 'settling' || pagerPhase.current === 'programmatic') {
      settlePage(offset);
    }
  };

  const onNativePageSettled = ({ nativeEvent: { offset } }: NativeSyntheticEvent<{ offset: number }>) => {
    const landing = pageAtRest(offset);
    if (!appActiveRef.current || !nativePaging || landing === null || playbackStore.getState().isScrubbing() ||
        pagerPhase.current === 'programmatic') return;
    if (pagerPhase.current === 'idle') {
      // A quick native flick can arrive without a React drag event.
      if (landing === currentIndexRef.current) return;
      hideCreateOnSwipe.current = isFocused && showCreateAction;
    }
    pagerPhase.current = 'settling';
    settlePage(offset);
  };

  // Do not connect RefreshControl to React Query's general `isRefetching`
  // flag. It also becomes true for background refreshes while a Reel is
  // playing, and on iOS a programmatic RefreshControl changes the scroll
  // inset. That can make a full-screen page look as if it slid downward.
  const refreshFeed = useCallback(async () => {
    setIsPullRefreshing(true);
    try {
      await refetch();
      cancelSettle();
      clearPreview();
      swipeSession.current = null;
      pagerPhase.current = 'idle';
      pagerOffset.current = null;
      // A refresh starts the next cycle from the newest server page. The
      // incoming pages are reconciled by stable Reel id above.
      if (currentIndexRef.current !== 0) updateVisibleEntryKey(null);
      currentIndexRef.current = 0;
      activeReelIdRef.current = null;
      setCurrentIndex(0);
      requestAnimationFrame(() => {
        // Empty feeds have no rows. scrollToIndex(0) crashes FlatList.
        if (!clipPagesRef.current.count) {
          listRef.current?.scrollToOffset({ offset: 0, animated: false });
          return;
        }
        listRef.current?.scrollToIndex({ index: 0, animated: false });
      });
    } finally {
      setIsPullRefreshing(false);
    }
  }, [cancelSettle, clearPreview, refetch, updateVisibleEntryKey]);

  const shareExternally = useCallback(async (item: ReelItem, url: string, caption?: string) => {
    setExternalShareOpen(true);
    try {
      const result = await Share.share(
        Platform.OS === 'ios'
          ? { url, message: caption || item.caption || item.author }
          : { message: caption ? `${caption}\n${url}` : url, title: item.author },
      );
      if (Platform.OS === 'ios' && result.action === Share.sharedAction && (!providerList || item.reportTarget)) {
        track('content_engagement', { surface: engagementSurface, content_type: engagementType(item), action: 'share' });
      }
    } finally {
      setExternalShareOpen(false);
    }
  }, [engagementSurface, providerList]);

  const shareClip = useCallback((item: ReelItem) => {
    const businessId = providerList && !item.reportTarget ? item.authorProfile?.id : undefined;
    if (!businessId) {
      setSharedItem(item);
      return;
    }
    setExternalShareOpen(true);
    chooseKnockShare(navigation, { kind: 'profile', id: businessId, profileType: 'business' },
      () => shareExternally(item, businessProfileLink(businessId)), () => setExternalShareOpen(false));
  }, [navigation, providerList, shareExternally]);

  const showNewClips = useCallback(() => {
    if (!live.showPending().length) return;
    jumpToTopRef.current = true;
  }, [live]);

  const hideReel = useCallback(
    (reelId: string, providerId?: string) => {
      setHiddenIds(previous => new Set(previous).add(providerId ?? reelId));
      // Local state dies with this screen; also evict the Clip from the
      // shared caches so profile players and other lists don't bring it back.
      evictDeletedClipFromCaches(queryClient, reelId).catch(() => undefined);
    },
    [queryClient],
  );

  const blockClipAuthor = useCallback(
    async (profile: NonNullable<ReelItem['authorProfile']>) => {
      try {
        await blockProfile(profile);
        setBlockedProfileKeys(previous =>
          new Set(previous).add(profileKey(profile)),
        );
        // The local filter removes the clip immediately. Refetching then lets
        // the server apply the same block to future pages and devices.
        await refetch();
      } catch (error) {
        showBlockingAlert(
          'Couldn’t block profile',
          error instanceof Error
            ? error.message
            : 'Please try again in a moment.',
        );
      }
    },
    [refetch, showBlockingAlert],
  );

  const menuReel = useMemo(
    () => providerList
      ? introQuery.data?.id === menuReelId ? introQuery.data : null
      : reels.find(r => r.id === menuReelId) ?? null,
    [introQuery.data, menuReelId, providerList, reels],
  );

  const [bookmarkFailedId, setBookmarkFailedId] = useState<string | null>(null);
  const saveClip = useSetClipSavedMutation(activeViewer);
  const saveStatus = useClipSaveStatus(menuReel?.id ?? null, menuReel?.saved === true, activeViewer);
  const menuSaved = saveStatus.data?.saved ?? menuReel?.saved === true;

  const openClipCaption = useCallback((item: ReelItem, commentsAvailable = true) => {
    const publishedAt = item.contentMetadata?.publishedAt;
    clipPreviewProgress.value = 0;
    openComments({
      sourceType: 'clip',
      analytics: { surface: engagementSurface, content_type: engagementType(item) },
      serverBacked: flashVideos ? item.reportTarget?.kind === 'content_post' : undefined,
      contentId: item.id,
      commentCount: Math.max(item.commentCount, commentCounts[item.id] ?? 0),
      commentsEnabled: commentsAvailable && !item.clipSettings?.commentsDisabled,
      hostKey: commentsHostKey,
      postDetails: {
        authorName: item.author,
        authorAvatarUrl: item.authorAvatarUrl,
        caption: item.caption ?? '',
        timeLabel: publishedAt ? relativeTimeLabel(publishedAt) : undefined,
        hashtags: item.contentMetadata?.hashtags,
        locationName: item.contentMetadata?.location?.name,
      },
      clipPreviewProgress,
    });
  }, [clipPreviewProgress, commentCounts, commentsHostKey, engagementSurface, flashVideos, openComments]);

  const handleMoreAction = useCallback(
    (action: ClipMoreAction) => {
      const reelId = menuReelId;
      if (!reelId) return;
      const reel = menuReel;

      switch (action) {
        case 'save':
          if (saveClip.isPending) break;
          setMenuReelId(null);
          saveClip.mutate({ id: reelId, saved: !menuSaved, previousSaved: menuSaved }, {
            onSuccess: result => {
              if (!menuSaved && result?.saved && reel) {
                track('content_engagement', { surface: engagementSurface, content_type: engagementType(reel), action: 'save' });
              }
            },
            onError: error => showBlockingAlert('Couldn’t update saved Clip', error instanceof Error ? error.message : 'Please try again.'),
          });
          break;
        case 'interested':
          setMenuReelId(null);
          showBlockingAlert('Thanks', 'We’ll show you more clips like this.');
          break;
        case 'not_interested':
          setMenuReelId(null);
          showBlockingAlert('Got it', 'We’ll show fewer clips like this.');
          break;
        case 'report':
          setMenuReelId(null);
          setReportTarget(
            reel?.reportTarget ?? { kind: 'legacy_reel', id: reelId },
          );
          break;
        case 'block': {
          const profile = reel?.authorProfile;
          setMenuReelId(null);
          if (!profile) break;
          const profileKind = profile.type === 'business' ? 'business' : 'user';
          showBlockingAlert(
            `Block ${reel?.author ?? profileKind}?`,
            `You will no longer see videos from this ${profileKind}. You can unblock it later from your settings.`,
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Block',
                style: 'destructive',
                onPress: () => blockClipAuthor(profile),
              },
            ],
          );
          break;
        }
        case 'delete': {
          setMenuReelId(null);
          if (!reel || !canDeleteClip(reel)) break;
          showBlockingAlert(
            'Delete this clip?',
            'It will be removed from your profile and everyone’s feed.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => {
                  deleteContentClip(reel.id)
                    .then(() => hideReel(reel.id, providerList ? reel.authorProfile?.id : undefined))
                    .catch(error =>
                      showBlockingAlert(
                        'Couldn’t delete clip',
                        error instanceof Error
                          ? error.message
                          : 'Please try again.',
                      ),
                    );
                },
              },
            ],
          );
          break;
        }
        case 'caption':
          setMenuReelId(null);
          if (reel) openClipCaption(reel);
          break;
        case 'auto_scroll':
          setAutoScroll(prev => !prev);
          break;
        default:
          setMenuReelId(null);
          break;
      }
    },
    [blockClipAuthor, engagementSurface, hideReel, menuReel, menuReelId, menuSaved, openClipCaption, providerList, saveClip, showBlockingAlert],
  );

  const goToNextReel = useCallback(() => {
    const next = Math.min(currentIndexRef.current + 1, clipPagesRef.current.count - 1);
    if (pagerPhase.current !== 'idle' || reels.length <= 1 || next <= currentIndexRef.current) return;
    clearPreview();
    swipeSession.current = null;
    pagerPhase.current = 'programmatic';
    pagerOffset.current = currentIndexRef.current * pageHeightRef.current;
    updateVisibleEntryKey(null);
    listRef.current?.scrollToIndex({ index: next, animated: true });
    settleIfQuiet();
  }, [clearPreview, reels.length, settleIfQuiet, updateVisibleEntryKey]);

  const renderItem = ({ item: entry, index }: { item: LoopedClipFeedEntry; index: number }) => {
    const intro = providerList && entry.reel.id === activeIntro?.id ? introQuery.data : undefined;
    const item = intro ? {
      ...intro,
      videoUrl: entry.reel.videoUrl,
      posterUrl: intro.posterUrl || entry.reel.posterUrl,
    } : entry.reel;
    const clipActionsAvailable = !providerList || Boolean(intro);
    const playerWindowState = clipPlayerWindowState(index, currentIndex, preloadIndex);
    const mediaKey = playbackMemoryKey(entry.reel, Boolean(providerList));
    const ownsHandoff = handoffSource?.mediaKey === mediaKey && handoffSource.uri === item.videoUrl;
    // The tapped page may mount a frame before the initial viewability event.
    // Preserve the transferred playback only for that initial page, while
    // the pager is idle. Dragging or overlays still revoke playback normally.
    const isOpeningHandoff = ownsHandoff && handoffSource.wasActive && index === flashVideos?.initialIndex &&
      visibleEntryKey === undefined && pagerPhase.current === 'idle';
    const isActivePlayer = playbackAllowed && playerWindowState === 'active' &&
      (entry.key === visibleEntryKey || isOpeningHandoff);
    const mediaState = feedMediaMemory.get(mediaKey);
    const isCurrentPlayback = () => appActiveRef.current && playbackAllowedRef.current &&
      (visibleEntryKeyRef.current === entry.key ||
        (isOpeningHandoff && visibleEntryKeyRef.current === undefined && pagerPhase.current === 'idle')) &&
      entryAt(currentIndexRef.current)?.key === entry.key &&
      entryAt(currentIndexRef.current)?.reel.videoUrl === item.videoUrl;
    const itemLike = clipLikeState(item);
    const isLiked = itemLike.liked;
    const contentPostId = item.reportTarget?.kind === 'content_post' ? item.reportTarget.id : undefined;
    const action = resolveClipCommerceAction(item);
    const showBookAboveCreator = action?.label === 'Book';
    const commerceButton = action ? (
      <PressableScale
        onPress={() => navigation.navigate(action.destination.screen, action.destination.params)}
        accessibilityLabel={action.label === 'Shop' ? 'Shop promoted product' : action.label === 'Buy' ? 'Buy product' : 'Book with business'}
        style={[styles.cta, { backgroundColor: theme.colors.primary, borderRadius: theme.radius.pill }]}
      >
        <AppIcon name={action.icon} size={16} color="#FFFFFF" />
        <Text style={styles.ctaLabel}>{action.label}</Text>
      </PressableScale>
    ) : null;
    const musicLabel = item.title || 'Original audio';
    const flashVideoCount = item.flashVideos?.length ?? 0;
    const flashVideoIndex = Math.max(0, item.flashVideos?.findIndex(video => video.id === item.activeFlashVideoId) ?? 0);
    const settings = item.clipSettings;
    const showLikeCount = clipActionsAvailable && (!settings?.hideLikeCount || item.viewerCanManage);
    const canOpenLikedBy = showLikeCount && Boolean(contentPostId);
    const shareCount = item.contentMetadata?.shareCount ?? 0;
    const showShareCount = clipActionsAvailable && shareCount > 0 &&
      (!settings?.hideShareCount || item.viewerCanManage);
    const canComment = clipActionsAvailable && !settings?.commentsDisabled;
    const displayedCommentCount = Math.max(item.commentCount, commentCounts[item.id] ?? 0);
    const openClipComments = () => {
      if (!canComment) return;
      clipPreviewProgress.value = 0;
      openComments({
        sourceType: 'clip',
        analytics: { surface: engagementSurface, content_type: engagementType(item) },
        serverBacked: flashVideos ? Boolean(contentPostId) : undefined,
        contentId: item.id,
        commentCount: displayedCommentCount,
        hostKey: commentsHostKey,
        clipPreviewProgress,
      });
    };
    const likeLabel = isLiked ? 'Unlike clip' : 'Like clip';
    const preloading = playerWindowState === 'preload';
    const previewSession = playbackAllowed && preloading && !mediaState.paused && preview?.key === entry.key &&
      preview.uri === item.videoUrl ? preview.session : undefined;
    const showPlayer = preloading || (playerWindowState === 'active' && playerOwnerKey === entry.key);
    const isCurrentPage = index === currentIndex;
    const hasClipPreview = clipPreviewOpen && isCurrentPage;
    const openingAspectRatio = item.playback?.aspectRatio ?? 0;
    const loadedVideoAspect = loadedVideoAspects[entry.key];
    const bottomBlurAspect = loadedVideoAspect?.uri === item.videoUrl ? loadedVideoAspect.ratio : openingAspectRatio;
    const bottomBlurFrame = isClipsTab
      ? getNearFullVideoFrame({ width: pageWidth, height: mediaHeight }, bottomBlurAspect, false)
      : undefined;
    const openingPoster = (ownsHandoff ? handoffSource.frameUri : undefined) || item.posterUrl;
    const showOpeningPoster = openingPoster && (!showPlayer || ownsHandoff) &&
      Number.isFinite(openingAspectRatio) && openingAspectRatio > 0;
    const openingFrame = showOpeningPoster
      ? getNearFullVideoFrame({ width: pageWidth, height: mediaHeight }, openingAspectRatio, true, extraBottomGapForBlur, Boolean(searchPlayback))
      : undefined;

    const playbackControls: FlashVideoFullscreenControls = {
      playbackTelemetry: isActivePlayer && clipExposure?.pageKey === entry.key && clipExposure.clipId === item.id ? {
        scope: clipExposure,
        firstVisibleFrame: (at, position) => {
          if (isCurrentPlayback()) playbackTelemetry.firstFrame(clipExposure, at, position);
        },
        progress: (position, at) => {
          if (isCurrentPlayback()) playbackTelemetry.progress(clipExposure, position, at);
        },
        suspend: () => playbackTelemetry.suspend(clipExposure),
        seek: () => playbackTelemetry.seek(clipExposure),
        nativeStopped: at => {
          if (isCurrentPlayback()) playbackTelemetry.nativeStopped(clipExposure, at);
        },
        ended: (duration, at) => {
          if (isCurrentPlayback()) playbackTelemetry.ended(clipExposure, duration, at);
        },
      } : undefined,
      muted: flashVideos ? feedMediaMemory.get(`flash:${item.id}:sound`).muted : muted,
      centeredControls: true,
      nativePreviewId: AndroidClipSwipePreview ? entry.key : undefined,
      controlsEnabled: isActivePlayer,
      paused: !isActivePlayer || mediaState.paused,
      onPlaybackTiming: __DEV__ ? event => {
        const current = entryAt(index);
        if (current?.key !== entry.key || current.reel.videoUrl !== item.videoUrl) return;
        if (preloading && (event.phase === 'load_start' || event.phase === 'display_ready')) {
          const cache = preloadTrace.current;
          if (event.phase === 'load_start') {
            cache.delete(entry.key);
            cache.set(entry.key, { uri: item.videoUrl, loadStartedAt: event.at });
            if (cache.size > 16) cache.delete(cache.keys().next().value!);
          } else {
            const previous = cache.get(entry.key);
            cache.set(entry.key, {
              uri: item.videoUrl, loadStartedAt: previous?.loadStartedAt, displayReadyAt: event.at,
            });
          }
        }
        const session = swipeSession.current;
        if (!session || (event.previewSession !== undefined && event.previewSession !== session.id)) return;
        if (session.settledKey && session.settledKey !== entry.key) return;
        if (!session.visible.has(entry.key) && session.settledKey !== entry.key) return;
        traceSwipe(session.id, entry, event.phase === 'load_start' && preloading ? 'preload_started' : event.phase, event.at);
      } : undefined,
      onMediaPress: isActivePlayer && showCreateAction ? () => {
        if (isCurrentPlayback()) revealCreateButton();
      } : undefined,
      onMediaDoubleTap: isActivePlayer && clipActionsAvailable ? () => {
        if (!isCurrentPlayback()) return;
        if (showCreateAction) revealCreateButton();
        likeClip(item);
      } : undefined,
      onMutedChange: value => {
        if (flashVideos) {
          feedMediaMemory.update(`flash:${item.id}:sound`, { muted: value });
          setMediaStateVersion(version => version + 1);
        } else setMuted(value);
      },
      onPausedChange: paused => {
        feedMediaMemory.update(mediaKey, { paused });
        setMediaStateVersion(version => version + 1);
      },
      onPlaybackReady: isActivePlayer ? timing => {
        if (!isCurrentPlayback()) return;
        setReadyEntry({ key: entry.key, uri: item.videoUrl });
        const active = activation.current?.key === entry.key && activation.current.uri === item.videoUrl
          ? activation.current : null;
        const activatedAt = active?.at ?? timing.playRequestedAt;
        const startupMs = Math.max(0, Math.max(timing.playRequestedAt, timing.firstFrameAt) - activatedAt);
        if (__DEV__) {
          console.info('[Clips startup]', {
            id: item.id,
            distance: active?.distance ?? 0,
            prepared: timing.prepared,
            activationToPlayMs: Math.max(0, timing.playRequestedAt - activatedAt),
            sourceLoadFromActivationMs: timing.sourceStartedAt == null ? null : timing.sourceStartedAt - activatedAt,
            activationToFrameMs: startupMs,
          });
        }
        if (item.reportTarget?.kind !== 'content_post') return;
        recordClipPlaybackPerformance(item.reportTarget.id, {
          eventType: 'first_frame',
          valueMs: startupMs,
          sourceType:
            item.playback?.type ??
            (typeof item.videoUrl === 'string' && item.videoUrl.includes('.m3u8')
              ? 'hls'
              : 'mp4'),
          preloaded: timing.prepared,
          sessionId: analyticsSessionId.current ?? undefined,
        }).catch(() => undefined);
      } : undefined,
      onBufferingChange: isActivePlayer ? isBuffering => {
        if (!isCurrentPlayback()) return;
        setBufferingEntryKey(isBuffering ? entry.key : null);
        if (item.reportTarget?.kind !== 'content_post') return;
        if (isBuffering) {
          bufferingStartedAtRef.current ??= { key: entry.key, at: Date.now() };
          return;
        }
        const buffering = bufferingStartedAtRef.current;
        bufferingStartedAtRef.current = null;
        if (buffering?.key !== entry.key) return;
        recordClipPlaybackPerformance(item.reportTarget.id, {
          eventType: 'rebuffer',
          valueMs: Date.now() - buffering.at,
          sourceType:
            item.playback?.type ??
            (typeof item.videoUrl === 'string' && item.videoUrl.includes('.m3u8')
              ? 'hls'
              : 'mp4'),
          preloaded: false,
          sessionId: analyticsSessionId.current ?? undefined,
        }).catch(() => undefined);
      } : undefined,
      onPlaybackError: isActivePlayer ? message => {
        // Restricted content can use short-lived R2 or Stream playback
        // URLs. Refresh after an HTTP status error so the API can issue
        // a new authorized URL without teaching the client token rules.
        if (!providerList &&
          message.includes('ERROR_CODE_IO_BAD_HTTP_STATUS') &&
          item.reportTarget?.kind === 'content_post'
        ) {
          void refreshPlaybackUrls(item);
        }
      } : undefined,
      seekControllerId: isActivePlayer ? entry.key : undefined,
      onSeekControllerChange: isActivePlayer ? registerClipSeekController : undefined,
      onPlaybackProgress: isActivePlayer ? (currentTime, _duration) => {
        if (!isCurrentPlayback()) return;
        feedMediaMemory.update(mediaKey, { position: currentTime });
        updateClipProgress(entry.key, currentTime, _duration);
        if (clipActionsAvailable) trackPlayback(item, currentTime * 1_000, false);
      } : undefined,
      onPlaybackComplete: isActivePlayer ? duration => {
        if (!isCurrentPlayback() || duration <= 0) {
          return;
        }
        feedMediaMemory.update(mediaKey, { position: 0 });
        if (clipActionsAvailable) trackPlayback(item, duration * 1_000, true);
        if (autoScroll && !commentsOpen) {
          goToNextReel();
        }
      } : undefined,
    };

    return (
      <View style={[styles.reel, { height: pageHeight, width: pageWidth }]}>
        {isClipsTab && item.posterUrl && bottomBlurFrame?.height !== undefined ? (
          <Animated.View
            testID="clip-bottom-blur"
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[styles.bottomBlur, { height: mediaBottom }, isCurrentPage ? clipChromeStyle : undefined]}>
            <Image
              source={{ uri: item.posterUrl }}
              resizeMode="cover"
              blurRadius={24}
              style={{ position: 'absolute', top: -mediaHeight, width: '100%', height: pageHeight, opacity: 0.65 }}
            />
          </Animated.View>
        ) : null}
        <Animated.View
          style={[styles.mediaViewport, { height: mediaHeight }, isCurrentPage ? previewMediaStyle : undefined]}
          pointerEvents={hasClipPreview ? 'none' : 'auto'}
          accessibilityElementsHidden={hasClipPreview}
          importantForAccessibility={hasClipPreview ? 'no-hide-descendants' : 'auto'}
        >
          {searchPlayback && showOpeningPoster && openingFrame ? (
            <Image
              source={{ uri: openingPoster }}
              style={styles.openingPoster}
              resizeMode="cover"
              blurRadius={24}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          ) : null}
          {showOpeningPoster ? (
            <Image source={{ uri: openingPoster }} style={[styles.openingPoster, openingFrame]} resizeMode="contain" />
          ) : null}
          {!item.posterUrl && !showPlayer && !ownsHandoff ? (
            <View pointerEvents="none" style={styles.posterPlaceholder}>
              <AppIcon name="reels" size={34} color="rgba(255,255,255,0.55)" />
            </View>
          ) : null}
          {ownsHandoff && handoffId ? (
            <FlashReelVideoHost
              id={handoffId}
              controls={{ ...playbackControls, resizeMode: 'contain', alignNearFullHeightVideoToBottom: true, openingAspectRatio, pagerGesture: nativePagerGesture }}
            />
          ) : showPlayer ? (
            <VideoPlayer
              key={item.activeFlashVideoId ? `${entry.key}:${item.activeFlashVideoId}` : entry.key}
              uri={item.videoUrl}
              compatibleUri={item.playback?.compatibleUrl ?? (
                item.playback?.fallbackMp4Url && item.playback.fallbackMp4Url !== item.videoUrl
                  ? item.playback.fallbackMp4Url : undefined
              ) ?? undefined}
              poster={item.posterUrl || undefined}
              openingAspectRatio={openingAspectRatio}
              onVideoDimensions={isClipsTab ? (width, height) => {
                const ratio = width / height;
                if (!Number.isFinite(ratio) || ratio <= 0) return;
                setLoadedVideoAspects(previous => {
                  const cached = previous[entry.key];
                  if (cached?.uri === item.videoUrl && cached.ratio === ratio) return previous;
                  return { ...previous, [entry.key]: { uri: item.videoUrl, ratio } };
                });
              } : undefined}
              extraBottomGapForBlur={extraBottomGapForBlur}
              centerVideoInViewport={Boolean(searchPlayback)}
              resizeMode="contain"
              alignNearFullHeightVideoToBottom
              transparentControls
              pinchToZoom
              preloading={preloading}
              showPreparedFrame={!sharedClip}
              previewPlayback={previewSession === undefined ? undefined : {
                session: previewSession, maxSeconds: CLIP_PREVIEW_SECONDS,
              }}
              initialPositionSeconds={mediaState.position}
              {...playbackControls}
            />
          ) : null}
        </Animated.View>

        <Animated.View
          style={[StyleSheet.absoluteFill, isCurrentPage ? clipChromeStyle : undefined]}
          pointerEvents={hasClipPreview ? 'none' : 'box-none'}
          accessibilityElementsHidden={hasClipPreview}
          importantForAccessibility={hasClipPreview ? 'no-hide-descendants' : 'auto'}
        >
          {/* Right engagement */}
          <View
            style={[styles.sideActions, { bottom: railBottom }]}
            pointerEvents="box-none"
          >
            <View style={styles.likeAction} pointerEvents="box-none">
              <IconButton
                name="heart"
                variant={actionVariant}
                layout="column"
                style={canOpenLikedBy ? styles.separateLikeIcon : showLikeCount ? styles.countedRailAction : undefined}
                count={showLikeCount && !canOpenLikedBy ? formatEngagementCount(itemLike.count) : undefined}
                countStyle={styles.railCount}
                countMaxFontSizeMultiplier={ACTION_COUNT_MAX_SCALE}
                active={isLiked}
                filled={isLiked}
                color={isLiked ? palette.like : undefined}
                countColor={palette.white}
                busy={itemLike.pending || Boolean(providerList && introQuery.isPending)}
                disabled={!clipActionsAvailable}
                animateSelection
                accessibilityLabel={showLikeCount && !canOpenLikedBy ? `${likeLabel}, ${itemLike.count} ${itemLike.count === 1 ? 'like' : 'likes'}` : likeLabel}
                onPress={() => toggleLike(item)}
              />
              {canOpenLikedBy && contentPostId ? (
                <PressableScale
                  accessibilityLabel={`View likes and views, ${itemLike.count} ${itemLike.count === 1 ? 'like' : 'likes'}`}
                  onPress={() => setLikedBy({ postId: contentPostId, surface: item.sourceFormat === 'flash' ? 'flash' : 'clip', likeCount: itemLike.count, viewCount: item.contentMetadata?.viewCount })}
                  style={styles.likerCountTarget}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    maxFontSizeMultiplier={ACTION_COUNT_MAX_SCALE}
                    style={styles.railCount}
                  >
                    {formatEngagementCount(itemLike.count)}
                  </Text>
                </PressableScale>
              ) : null}
            </View>
            {!settings?.commentsDisabled ? (
              <IconButton
                name="comment"
                variant={actionVariant}
                layout="column"
                style={canComment ? styles.countedRailAction : undefined}
                count={canComment ? formatEngagementCount(displayedCommentCount) : undefined}
                countStyle={styles.railCount}
                countMaxFontSizeMultiplier={ACTION_COUNT_MAX_SCALE}
                accessibilityLabel={canComment ? `Clip comments, ${displayedCommentCount}` : 'Clip comments'}
                disabled={!canComment}
                onPress={openClipComments}
              />
            ) : null}
            {contentPostId ? (
              <ClipBookmarkAction id={contentPostId} fallback={item.saved === true} viewer={activeViewer}
                pending={saveClip.isPending}
                variant={actionVariant}
                onChange={saved => {
                  setBookmarkFailedId(null);
                  saveClip.mutate({ id: contentPostId, saved, previousSaved: !saved }, {
                    onSuccess: result => {
                      if (saved && result?.saved) {
                        track('content_engagement', { surface: engagementSurface, content_type: engagementType(item), action: 'save' });
                      }
                    },
                    onError: () => setBookmarkFailedId(item.id),
                  });
                }}
              />
            ) : providerList ? (
              <IconButton name="bookmark" variant="over-media" layout="column" accessibilityLabel="Save clip" disabled />
            ) : null}
            <IconButton
              name="send"
              variant={actionVariant}
              layout="column"
              style={showShareCount ? styles.countedRailAction : undefined}
              count={showShareCount ? formatEngagementCount(shareCount) : undefined}
              countStyle={styles.railCount}
              countMaxFontSizeMultiplier={ACTION_COUNT_MAX_SCALE}
              countColor={palette.white}
              accessibilityLabel={clipActionsAvailable
                ? showShareCount ? `Share clip, ${shareCount} ${shareCount === 1 ? 'share' : 'shares'}` : 'Share clip'
                : 'Share business profile'}
              onPress={() => shareClip(item)}
            />
            <IconButton name="more" variant={actionVariant} layout="column" accessibilityLabel="More options" disabled={!clipActionsAvailable} onPress={() => setMenuReelId(item.id)} />
            <ActionFeedback
              message={itemLike.failed ? 'Couldn’t update Like. Try again.' : bookmarkFailedId === item.id ? 'Couldn’t update saved Clip. Try again.' : undefined}
              style={styles.actionFeedback}
            />
          </View>

          <View style={[styles.meta, { bottom: bottomSafe }]} pointerEvents="box-none">
            {item.promotion ? (
              <Text style={styles.affiliate} accessibilityLabel={`Affiliate. ${item.promotion.disclosure}`}>Affiliate</Text>
            ) : null}
            {settings?.aiLabel ? <Text style={styles.infoBadge}>AI-generated</Text> : null}
            {showBookAboveCreator ? commerceButton : null}
            <View style={[styles.creatorHeader, stackCreatorControls && styles.creatorHeaderStacked]} pointerEvents="box-none">
              <PressableScale
                accessibilityLabel={`Open ${item.author} profile`}
                onPress={() =>
                  item.promotion
                    ? navigation.navigate('InfluencerPublic', { username: item.promotion.username })
                    : item.authorProfile
                    ? navigateToProfile(navigation, item.authorProfile)
                    : navigation.navigate('Profile')
                }
                style={styles.creatorRow}
              >
                <ClipCreatorIdentity item={item} viewer={activeViewer} />
              </PressableScale>
              <ClipCreatorActions item={item} viewer={activeViewer} showAlert={showBlockingAlert} followWidth={followWidth} engagementSurface={engagementSurface} />
            </View>
            {item.caption?.trim() ? (
              <CaptionPreview
                text={item.caption}
                maxLines={2}
                textStyle={styles.caption}
                moreStyle={styles.captionMore}
                onMore={() => openClipCaption(item, clipActionsAvailable)}
              />
            ) : null}
            {item.sourceFormat !== 'flash' && item.contentMetadata ? (
              <ClipMetadataPreview details={item.contentMetadata} viewer={activeViewer}
                active={isCurrentPage && isFocused}
                onOpen={() => setMetadataDetails(item.contentMetadata)} />
            ) : null}
            {settings?.prompt || settings?.poll || settings?.linkUrl || flashVideoCount > 1 ? (
              <View style={styles.postActions} pointerEvents="box-none">
                {flashVideoCount > 1 ? (
                  <PressableScale
                    accessibilityLabel={`Choose video. Video ${flashVideoIndex + 1} of ${flashVideoCount}`}
                    style={styles.postAction}
                    onPress={() => setClipDialog({ kind: 'videos', postId: item.id })}
                  >
                    <AppIcon name="video" size={15} color="#fff" />
                    <Text style={styles.infoText}>{flashVideoIndex + 1} of {flashVideoCount}</Text>
                  </PressableScale>
                ) : null}
                {settings?.prompt ? (
                  <PressableScale
                    accessibilityLabel={`Open prompt. ${settings.prompt}`}
                    style={styles.postAction}
                    onPress={() => showBlockingAlert('Prompt', settings.prompt, canComment
                      ? [{ text: 'Close', style: 'cancel' }, { text: 'Open comments', onPress: openClipComments }]
                      : [{ text: 'Close' }])}
                  >
                    <AppIcon name="comment" size={15} color="#fff" />
                    <Text style={styles.infoText}>Prompt</Text>
                  </PressableScale>
                ) : null}
                {settings?.poll && contentPostId ? (
                  <PressableScale
                    accessibilityLabel={`Open poll. ${settings.poll.question}`}
                    style={styles.postAction}
                    onPress={() => setClipDialog({ kind: 'poll', postId: contentPostId })}
                  >
                    <AppIcon name="chart-columns" size={15} color="#fff" />
                    <Text style={styles.infoText}>Poll</Text>
                  </PressableScale>
                ) : null}
                {settings?.linkUrl && /^https:\/\//i.test(settings.linkUrl) ? (
                  <PressableScale
                    accessibilityLabel="Open Clip link"
                    accessibilityRole="link"
                    style={styles.postAction}
                    onPress={() => {
                      const url = settings.linkUrl;
                      if (url) void Linking.openURL(url).catch(() =>
                        showBlockingAlert('Couldn’t open link', 'Please try again.'),
                      );
                    }}
                  >
                    <AppIcon name="link" size={15} color="#fff" />
                    <Text style={styles.infoText}>Link</Text>
                  </PressableScale>
                ) : null}
              </View>
            ) : null}
            <View style={styles.musicRow}>
              <AppIcon name="music" size={13} color="rgba(255,255,255,0.85)" />
              <Text style={styles.musicText} numberOfLines={1}>
                {musicLabel}
              </Text>
            </View>
            {showBookAboveCreator ? null : commerceButton}
          </View>
          <ClipSeekBar
            clipId={entry.key}
            playbackStore={playbackStore}
            active={isActivePlayer}
            pagerGesture={nativePagerGesture}
            onSeekCommitted={seconds => {
              if (!isCurrentPlayback()) return;
              feedMediaMemory.update(mediaKey, { position: seconds });
            }}
            style={[styles.seekBar, { bottom: seekBottom }]}
          />
        </Animated.View>
      </View>
    );
  };

  const emptyMessage =
    feedError instanceof Error
      ? feedError.message
      : providerList
        ? 'No provider videos available.'
      : providerPlayback
        ? 'No clips from this provider yet.'
        : profilePlayback
        ? 'No clips from this profile yet.'
        : 'Tap + to share the first clip.';

  const pager = (
    <MediaGestureBoundary gesture={nativePagerGesture}>
    <GestureDetector gesture={nativePagerGesture}>
      <VirtualizedList
        ref={listRef}
        style={styles.list}
        data={clipPages}
        getItem={(pages: ClipFeedPages, index) => clipFeedPageAt(pages, index)!}
        getItemCount={(pages: ClipFeedPages) => pages.count}
        initialScrollIndex={initialIndex !== undefined && loopedReels.length ? Math.min(initialIndex, loopedReels.length - 1) : undefined}
        keyExtractor={entry => entry.key}
        renderItem={renderItem}
        // Keep the neighboring player surface attached so its first frame
        // can slide in with the row and the same decoder can resume at rest.
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={3}
        removeClippedSubviews={false}
        pagingEnabled={!nativePaging}
        scrollEnabled={!commentsOpen && !likedBy}
        showsVerticalScrollIndicator={false}
        decelerationRate="fast"
        disableIntervalMomentum
        scrollEventThrottle={16}
        onScroll={onPagerScroll}
        onScrollBeginDrag={onPagerBeginDrag}
        onScrollEndDrag={onPagerEndDrag}
        onMomentumScrollEnd={onPagerMomentumEnd}
        getItemLayout={(_, index) => ({
          length: pageHeight,
          offset: pageHeight * index,
          index,
        })}
        onViewableItemsChanged={onViewableItemsChanged}
        onEndReached={fetchNextServerPage}
        onEndReachedThreshold={0.6}
        onScrollToIndexFailed={info => {
          listRef.current?.scrollToOffset({
            offset: Math.max(0, info.index) * pageHeight,
            animated: false,
          });
        }}
        viewabilityConfig={viewabilityConfig}
        // iOS safe-area inset auto-adjust shrinks the scroll viewport after mount
        // and makes full-screen pages drift downward under the tab bar.
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        automaticallyAdjustsScrollIndicatorInsets={false}
        automaticallyAdjustKeyboardInsets={false}
        {...(Platform.OS === 'android'
          ? { overScrollMode: 'never' as const }
          : null)}
        ListEmptyComponent={
          <View
            style={[
              styles.empty,
              { height: pageHeight, width: pageWidth, paddingTop: insets.top + 80 },
            ]}>
            {feedLoading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Text style={styles.emptyTitle}>
                  {feedError
                    ? 'Could not load clips'
                    : providerPlayback
                      ? 'No provider clips yet'
                      : 'No clips yet'}
                </Text>
                <Text style={styles.emptyBody}>{emptyMessage}</Text>
                {showingProviderEmptyStep && !feedError && !feedLoading ? (
                  <PressableScale
                    accessibilityLabel="Explore clips from similar providers"
                    onPress={() => setShowSimilarProviders(true)}
                    style={[
                      styles.emptyCta,
                      { backgroundColor: theme.colors.primary },
                    ]}>
                    <AppIcon name="reels" size={18} color="#042F2E" />
                    <Text style={styles.emptyCtaLabel}>
                      Explore similar providers
                    </Text>
                  </PressableScale>
                ) : null}
                {feedError ? (
                  <PressableScale
                    accessibilityLabel="Try again"
                    onPress={() => void refetch()}
                    style={[
                      styles.emptyCta,
                      { backgroundColor: theme.colors.primary },
                    ]}>
                    <Text style={styles.emptyCtaLabel}>Try again</Text>
                  </PressableScale>
                ) : null}
              </>
            )}
          </View>
        }
        refreshControl={finitePlayback ? undefined : (
          <RefreshControl
            refreshing={isPullRefreshing}
            onRefresh={refreshFeed}
            tintColor="#FFFFFF"
            colors={[theme.colors.primary]}
            progressViewOffset={insets.top + 8}
          />
        )}
      />
    </GestureDetector>
    </MediaGestureBoundary>
  );

  return (
    <View
      style={styles.root}
      onLayout={({ nativeEvent: { layout: { width, height } } }) => {
        if (width <= 0 || height <= 0) return;
        setPagerFrame(previous =>
          previous?.width === width && previous.height === height ? previous : { width, height },
        );
      }}
    >
      {AndroidClipSwipePreview ? (
        <AndroidClipSwipePreview style={styles.list} previewConfig={nativeSwipeConfig} onPageSettled={onNativePageSettled}>
          {pager}
        </AndroidClipSwipePreview>
      ) : pager}
      <Animated.View
        style={[StyleSheet.absoluteFill, styles.feedChrome, feedChromeStyle]}
        pointerEvents={clipPreviewOpen ? 'none' : 'box-none'}
        accessibilityElementsHidden={clipPreviewOpen}
        importantForAccessibility={clipPreviewOpen ? 'no-hide-descendants' : 'auto'}
      >
        {header || isClipsTab || (showCreateAction && (showCreateButton || !loopedReels.length)) || (isClipsTab && genieQ) ? (
          <View style={[styles.topBar, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
            {header}
            {showCreateAction && (showCreateButton || !loopedReels.length) ? (
              <IconButton name="plus" variant="over-media-outline" accessibilityLabel="Create Reel" onPress={() => navigation.navigate('ClipComposer')} />
            ) : null}
            {isClipsTab && genieQ ? (
              <PressableScale accessibilityLabel={`Clear ${searchPhrase} filter`}
                onPress={() => { setSearchPhrase(''); navigation.setParams({ q: undefined }); }}
                style={styles.filterChip}>
                <Text numberOfLines={1} style={styles.filterChipText}>{searchPhrase} ×</Text>
              </PressableScale>
            ) : null}
            {isClipsTab ? (
              <View style={{ marginLeft: 'auto' }}>
                <IconButton name="search" variant="over-media-outline" accessibilityLabel="Search Clips" onPress={() => navigation.navigate('Search')} />
              </View>
            ) : null}
          </View>
        ) : null}
        {live.pending.length > 0 ? (
          <View
            pointerEvents="box-none"
            style={[styles.newClipsWrap, { top: insets.top + 58 }]}
          >
            <PressableScale
              accessibilityLabel={`${live.pending.length} new clips`}
              onPress={showNewClips}
              style={[styles.newClipsPill, { backgroundColor: theme.colors.primary }]}
            >
              <AppIcon name="arrow-up" size={16} color="#FFFFFF" strokeWidth={2.4} />
              {live.pending.slice(0, 3).map((clip, index) =>
                <ProfileAvatar plain key={clip.id} name={clip.author} uri={clip.authorAvatarUrl} size={24} business={clip.authorProfile?.type === 'business'} style={index > 0 ? styles.newClipsAvatarStacked : undefined} />,
              )}
              <Text style={styles.newClipsText}>
                {live.pending.length === 1
                  ? 'New clip'
                  : `${live.pending.length > 9 ? '9+' : live.pending.length} new clips`}
              </Text>
            </PressableScale>
          </View>
        ) : null}
      </Animated.View>
      <ClipMoreSheet
        visible={Boolean(menuReel)}
        saved={Boolean(menuReel && menuSaved)}
        autoScroll={autoScroll}
        blockTarget={
          menuReel?.authorProfile
            ? { ...menuReel.authorProfile, name: menuReel.author }
            : null
        }
        canDelete={canDeleteClip(menuReel)}
        onClose={() => setMenuReelId(null)}
        onAction={handleMoreAction}
      />
      <GuidedReportVideoSheet
        visible={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        onSubmit={reason => {
          if (!reportTarget) return;
          return reportTarget.kind === 'content_post'
            ? reportContentPost(reportTarget.id, reason)
            : reportReel(reportTarget.id, reason);
        }}
      />
      {sharedItem ? (
        <KnockShareSheet
          item={{ kind: sharedItem.sourceFormat === 'flash' ? 'flash' : 'clip', id: sharedItem.id }}
          engagementSurface={engagementSurface}
          viewerProfile={activeViewer}
          onClose={() => setSharedItem(null)}
          shareLink={sharedClipLink || undefined}
          onShareExternally={sharedClipLink ? caption => shareExternally(sharedItem, sharedClipLink, caption) : undefined}
        />
      ) : null}
      {metadataDetails && isFocused ? (
        <ClipPublishedDetails details={metadataDetails} viewer={activeViewer}
          onClose={() => setMetadataDetails(undefined)}
          onProfile={id => {
            setMetadataDetails(undefined);
            navigateToProfile(navigation, { id, type: 'personal' });
          }} />
      ) : null}
      {clipDialog?.kind === 'poll' ? (
        <ClipPollDialog
          key={clipDialog.postId}
          postId={clipDialog.postId}
          poll={dialogItem ? dialogItem.clipSettings?.poll : undefined}
          viewer={activeViewer}
          onClose={() => setClipDialog(null)}
        />
      ) : null}
      {clipDialog?.kind === 'videos' ? (
        <GlassActionDialog
          content={{
            title: 'Videos in this Flash post',
            buttons: [
              ...(dialogItem ? dialogItem.flashVideos ?? [] : []).map((video, index) => ({
                text: `Video ${index + 1}${video.id === dialogItem?.activeFlashVideoId ? ' (selected)' : ''}`,
                onPress: () => {
                  bufferingStartedAtRef.current = null;
                  setReadyEntry(null);
                  setBufferingEntryKey(null);
                  setSelectedFlashVideos(previous => ({ ...previous, [clipDialog.postId]: video.id }));
                },
              })),
              { text: 'Close', style: 'cancel' },
            ],
          }}
          onClose={() => setClipDialog(null)}
        />
      ) : null}
      {likedBy && isFocused ? (
        <LikesAndViewsSheet
          postId={likedBy.postId}
          viewer={activeViewer}
          surface={likedBy.surface}
          likeCount={likedBy.likeCount}
          viewCount={likedBy.viewCount}
          onClose={() => setLikedBy(null)}
          onProfile={id => navigateToProfile(navigation, { id, type: 'personal' })}
        />
      ) : null}
      {commentsHostKey && isFocused ? (
        <CommentsBottomSheetHost hostKey={commentsHostKey} viewerProfile={activeViewer} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  infoBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#222',
    borderRadius: 8,
    color: '#fff',
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  postActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  postAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 14,
    backgroundColor: '#292929',
    paddingHorizontal: 10,
    minHeight: 44,
  },
  infoText: { color: '#fff', fontWeight: '700' },
  affiliate: {
    alignSelf: 'flex-start',
    backgroundColor: '#111111',
    borderRadius: 8,
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  root: { flex: 1, backgroundColor: '#000' },
  bottomBlur: { position: 'absolute', bottom: 0, left: 0, right: 0, overflow: 'hidden' },
  openingPoster: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  posterPlaceholder: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#161A22',
    justifyContent: 'center',
    alignItems: 'center',
  },
  list: { flex: 1 },
  empty: {
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 12,
    paddingHorizontal: 32,
  },
  emptyTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptyBody: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  emptyCta: {
    alignItems: 'center',
    borderRadius: 999,
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
    minHeight: 48,
    paddingHorizontal: 20,
  },
  emptyCtaLabel: {
    color: '#042F2E',
    fontSize: 15,
    fontWeight: '800',
  },
  newClipsWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  newClipsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    height: 36,
    borderRadius: 18,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  newClipsAvatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  newClipsAvatarStacked: { marginLeft: -12 },
  newClipsText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  reel: { backgroundColor: '#000' },
  mediaViewport: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: '100%',
    height: '100%',
    overflow: 'hidden',
  },
  feedChrome: { zIndex: 1 },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 12,
    right: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  viewerTitle: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    paddingRight: 40,
  },
  filterChip: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.32)',
  },
  filterChipText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
    maxWidth: 110,
  },
  sideActions: {
    position: 'absolute',
    right: 10,
    width: ACTION_RAIL_WIDTH,
    alignItems: 'center',
    paddingVertical: 3,
    borderRadius: 25,
  },
  likeAction: { alignItems: 'center' },
  // The separate Like and count targets share the same glyph and count
  // positions as the combined Comments and Shares buttons.
  separateLikeIcon: {
    width: ACTION_RAIL_WIDTH,
    minHeight: ACTION_ICON_TARGET_HEIGHT,
    justifyContent: 'flex-start',
    paddingTop: ACTION_ICON_TOP,
  },
  countedRailAction: {
    width: ACTION_RAIL_WIDTH,
    minHeight: ACTION_ICON_TARGET_HEIGHT + ACTION_COUNT_TARGET_HEIGHT,
    justifyContent: 'flex-start',
    paddingTop: ACTION_ICON_TOP,
    paddingBottom: 0,
    paddingHorizontal: 3,
    gap: ACTION_COUNT_GAP,
  },
  likerCountTarget: {
    width: ACTION_RAIL_WIDTH,
    minHeight: ACTION_COUNT_TARGET_HEIGHT,
    paddingHorizontal: 3,
    alignItems: 'center',
  },
  railCount: {
    color: palette.white,
    maxWidth: '100%',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    includeFontPadding: false,
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  actionFeedback: { position: 'absolute', right: 56, top: 6, width: 155 },
  seekBar: { position: 'absolute', left: 16, right: 16 },
  meta: {
    position: 'absolute',
    left: 16,
    right: 72,
    gap: 6,
  },
  creatorHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  creatorHeaderStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 2 },
  creatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    minWidth: 0,
    maxWidth: '100%',
    flexShrink: 1,
  },
  creator: {
    flexShrink: 1,
    color: '#fff',
    fontSize: 16,
    fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.55)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  creatorActionButton: {
    minHeight: 48,
    justifyContent: 'center',
  },
  creatorActionOutline: {
    minHeight: 30,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.80)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  creatorActionText: { color: '#fff', fontSize: 13, fontWeight: '800', textAlign: 'center' },
  followPending: { opacity: 0.68 },
  caption: {
    color: 'rgba(255,255,255,0.92)',
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '500',
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  captionMore: { color: '#fff', fontWeight: '800' },
  musicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  musicText: {
    flex: 1,
    color: 'rgba(255,255,255,0.82)',
    fontSize: 12,
    fontWeight: '600',
  },
  cta: {
    alignSelf: 'flex-start',
    flexShrink: 0,
    minHeight: 44,
    minWidth: 92,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ctaLabel: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
});
