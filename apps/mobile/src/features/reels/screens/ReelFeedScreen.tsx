import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useClipSaveStatus, useSetClipSavedMutation } from '@/shared/api/clipSaves';
import { useGenieScreen } from '@/features/assistant/search/useGenieScreen';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import { businessProfileLink } from '@/features/business-profile/businessProfileModel';
import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  FlatList,
  Image,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  Alert,
  AppState,
  ActivityIndicator,
  Share,
  useWindowDimensions,
  View,
  ViewToken,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  useNavigation,
  useRoute,
  useIsFocused,
  type RouteProp,
} from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MainTabSwipeContext } from '@/shared/navigation/MainTabGestures';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { VideoPlayer } from '@/features/video/components/VideoPlayer';
import { feedMediaMemory } from '@/features/video/playback/feedMediaMemory';
import { useAssistantStore } from '@/features/assistant/store/assistantStore';
import {
  ClipMoreAction,
  ClipMoreSheet,
} from '@/features/reels/components/ClipMoreSheet';
import { ClipSeekBar } from '@/features/reels/components/ClipSeekBar';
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
import { AppIcon, IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { IconButton } from '@/shared/components/IconButton';
import { ActionFeedback } from '@/shared/components/ActionFeedback';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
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
import { recordContentClipView } from '@/shared/api/contentEngagement';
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
import {
  buildLoopedClipFeed,
  adjacentClipPreloadIndex,
  clipPlayerWindowState,
  visibleClipFeedPage,
  mergeLoadedReelPages,
  type LoopedClipFeedEntry,
} from './clipFeedLoop';
import { useClipPreload } from './useClipPreload';
import { useSharedClipPlayback, useSharedClipRefresh } from '../sharedClipPlayback';

const MINIMUM_VIEW_WATCH_MS = 2_000;
const EMPTY_REELS: ReelItem[] = [];
type ReelViewer = { id: string; type: 'personal' | 'business' };

function playbackMemoryKey(id: string, providerList: boolean) {
  return providerList ? `provider-video:${id}` : `clip:${id}`;
}

function profileKey(profile: NonNullable<ReelItem['authorProfile']>) {
  return `${profile.type}:${profile.id}`;
}

function formatCount(n: number) {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function TopChromeButton({
  icon,
  onPress,
  accessibilityLabel,
}: {
  icon: IconName;
  onPress?: () => void;
  accessibilityLabel: string;
}) {
  return <IconButton name={icon} onPress={onPress} accessibilityLabel={accessibilityLabel} variant="over-media" />;
}

function ClipBookmarkAction({
  id, fallback, viewer, pending, onChange,
}: {
  id: string;
  fallback: boolean;
  viewer: Parameters<typeof useClipSaveStatus>[2];
  pending: boolean;
  onChange: (saved: boolean) => void;
}) {
  const status = useClipSaveStatus(id, fallback, viewer);
  const saved = status.data?.saved ?? fallback;
  return <IconButton name="bookmark" variant="over-media" layout="column"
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
}: {
  item: ReelItem;
  viewer?: ReelViewer;
  showAlert: typeof Alert.alert;
  followWidth: number;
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

const CLIP_CONTRAST_STOPS = {
  top: [[0, 0.76], [0.53, 0.56], [1, 0]],
  bottom: [[0, 0], [0.36, 0.46], [1, 0.88]],
  right: [[0, 0], [0.29, 0.11], [0.58, 0.55], [1, 0.65]],
} as const;

function ClipFade({
  width,
  height,
  edge,
}: {
  width: number;
  height: number;
  edge: keyof typeof CLIP_CONTRAST_STOPS;
}) {
  const id = `clips-${edge}-fade`;
  const horizontal = edge === 'right';

  return (
    <Svg
      width={width}
      height={height}
      style={[styles.fade, edge === 'bottom' ? styles.bottomFade : edge === 'right' ? styles.rightFade : styles.topFade]}
      pointerEvents="none"
    >
      <Defs>
        <LinearGradient id={id} x1="0%" y1="0%" x2={horizontal ? '100%' : '0%'} y2={horizontal ? '0%' : '100%'}>
          {CLIP_CONTRAST_STOPS[edge].map(([offset, opacity]) => (
            <Stop
              key={offset}
              offset={offset}
              stopColor="#000"
              stopOpacity={opacity}
            />
          ))}
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width={width} height={height} fill={`url(#${id})`} />
    </Svg>
  );
}

export function ReelFeedScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const isFocused = useIsFocused();
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const assistantOpen = useAssistantStore(s => Boolean(s.open || s.speaking));
  const route = useRoute<
    | RouteProp<MainTabParamList, 'PlayFeed'>
    | RouteProp<RootStackParamList, 'ProfileClips'>
    | RouteProp<RootStackParamList, 'ProviderClips'>
    | RouteProp<RootStackParamList, 'ProviderVideos'>
    | RouteProp<RootStackParamList, 'SharedClip'>
  >();
  const sharedClip = useSharedClipPlayback();
  const sharedClipRefresh = useSharedClipRefresh();
  const sharedViewer = route.name === 'SharedClip' ? route.params.viewer : undefined;
  const providerList = route.name === 'ProviderVideos' ? route.params : undefined;
  const params = route.params as
    | {
        reelId?: string;
        q?: string;
        profileType?: 'personal' | 'business';
        profileId?: string;
        providerId?: string;
        serviceCategoryId?: string;
        providerName?: string;
        exploreSimilar?: boolean;
        providerHasClips?: boolean;
      }
    | undefined;
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight, fontScale = 1 } = useWindowDimensions();
  // Keep each page tied to the window, not to a descendant `onLayout` event.
  // AVPlayer can cause an otherwise harmless native relayout when it becomes
  // ready or changes playback state. Feeding that transient layout back into
  // FlatList changes `getItemLayout` while its content offset is still based
  // on the old page size, which makes the current clip visibly jump.
  const pageWidth = Math.max(1, Math.round(windowWidth));
  const pageHeight = Math.max(1, windowHeight);
  const tabSwipe = useContext(MainTabSwipeContext);
  const nativePagerGesture = useMemo(() => {
    const gesture = Gesture.Native().shouldCancelWhenOutside(false);
    if (tabSwipe) gesture.simultaneousWithExternalGesture(tabSwipe);
    return gesture;
  }, [tabSwipe]);
  const [currentIndex, setCurrentIndex] = useState(providerList?.initialIndex ?? 0);
  const [visibleEntryKey, setVisibleEntryKey] = useState<string | null>(null);
  const [playerOwnerKey, setPlayerOwnerKey] = useState<string | null>(null);
  const [readyEntry, setReadyEntry] = useState<{key: string; uri: ReelItem['videoUrl']} | null>(null);
  const [bufferingEntryKey, setBufferingEntryKey] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [swipeDirection, setSwipeDirection] = useState<1 | -1>(1);
  const visibleEntryKeyRef = useRef<string | null>(null);
  const activation = useRef<{ key: string; uri: ReelItem['videoUrl']; at: number; distance: number } | null>(null);
  const bufferingStartedAtRef = useRef<{ key: string; at: number } | null>(null);
  const updateVisibleEntryKey = useCallback((key: string | null) => {
    if (key) setPlayerOwnerKey(key);
    if (visibleEntryKeyRef.current !== key) bufferingStartedAtRef.current = null;
    visibleEntryKeyRef.current = key;
    setVisibleEntryKey(key);
  }, []);
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 80 }).current;
  const [, setMediaStateVersion] = useState(0);
  const [blockingAlertCount, setBlockingAlertCount] = useState(0);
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
      setAppActive(state === 'active');
    });
    return () => subscription.remove();
  }, []);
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
  const listRef = useRef<FlatList<LoopedClipFeedEntry>>(null);
  const pagerPhase = useRef<'idle' | 'dragging' | 'settling' | 'programmatic'>('idle');
  const pagerOffset = useRef<number | null>(null);
  const pagerRelease = useRef<{ target: number | null; dragStartedAt: number }>({ target: null, dragStartedAt: 0 });
  const dragDirection = useRef<1 | -1 | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelSettle = useCallback(() => {
    if (settleTimer.current === null) return;
    clearTimeout(settleTimer.current);
    settleTimer.current = null;
  }, []);
  useEffect(() => cancelSettle, [cancelSettle]);
  const currentIndexRef = useRef(currentIndex);
  const loopedFeedRef = useRef<LoopedClipFeedEntry[]>([]);
  const activeReelIdRef = useRef<string | null>(null);
  const openedProfileReelId = useRef<string | null>(null);
  const feedSignatureRef = useRef('');
  const loopJumpPendingRef = useRef(false);
  const pageFrameRef = useRef({ width: pageWidth, height: pageHeight });
  const analyticsSessionId = useRef<string | null>(null);
  if (!analyticsSessionId.current) {
    analyticsSessionId.current = createAnalyticsEventId();
  }
  const commentsOpen = useCommentsSheetStore(
    s => s.open || s.closing,
  );
  const playbackAllowed = isFocused && appActive && !commentsOpen && !assistantOpen &&
    !menuReelId && !reportTarget && !sharedItem && !externalShareOpen && blockingAlertCount === 0 && !isPullRefreshing;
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
  const finitePlayback = profilePlayback || Boolean(providerList || sharedClip);
  const standalonePlayback = finitePlayback || providerPlayback;
  const preloadEnabled = useClipPreload(playbackAllowed && !sharedClip);
  useEffect(() => {
    if (!playbackAllowed) {
      bufferingStartedAtRef.current = null;
      setBufferingEntryKey(null);
    }
  }, [playbackAllowed]);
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
        ? clipShareUrl(sharedItem.id)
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
  const queriedReels = sharedReels ?? providerListReels ?? (providerPlayback
    ? params?.providerHasClips === false && !showSimilarProviders
      ? providerOwnReels
      : loadedProviderReels
    : profilePlayback
      ? profileReelsQuery.data
      : loadedReels);
  const refetch = sharedClipRefresh ?? (providerPlayback
    ? providerReelsQuery.refetch
    : profilePlayback
      ? profileReelsQuery.refetch
      : globalReelsQuery.refetch);
  const refreshingPlaybackUrlsRef = useRef(false);
  const refreshPlaybackUrls = useCallback(async () => {
    if (refreshingPlaybackUrlsRef.current) return;
    refreshingPlaybackUrlsRef.current = true;
    try {
      await refetch();
    } finally {
      refreshingPlaybackUrlsRef.current = false;
    }
  }, [refetch]);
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
  const feedLoading = providerList || sharedClip ? false : providerPlayback
    ? providerReelsQuery.isLoading
    : profilePlayback
      ? profileReelsQuery.isLoading
      : globalReelsQuery.isLoading;
  const feedError = providerList || sharedClip ? null : providerPlayback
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
        r.author?.toLowerCase().includes(genieQ),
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
    () => buildLoopedClipFeed(reels, !finitePlayback && hasReachedEndOfServerFeed),
    [hasReachedEndOfServerFeed, finitePlayback, reels],
  );
  loopedFeedRef.current = loopedReels;
  const currentEntry = loopedReels[currentIndex];
  const currentMediaKey = currentEntry && playbackMemoryKey(currentEntry.reel.id, Boolean(providerList));
  const preloadIndex = preloadEnabled && currentEntry && currentMediaKey &&
    bufferingEntryKey !== currentEntry.key && !feedMediaMemory.get(currentMediaKey).paused &&
    readyEntry?.key === currentEntry.key && readyEntry.uri === currentEntry.reel.videoUrl
    ? adjacentClipPreloadIndex(loopedReels, currentIndex, swipeDirection)
    : undefined;

  useEffect(() => {
    const signature = reels.map(reel => reel.id).join('|');
    const previousSignature = feedSignatureRef.current;
    feedSignatureRef.current = signature;
    if (!previousSignature || previousSignature === signature) return;

    const retainedIndex = activeReelIdRef.current
      ? reels.findIndex(reel => reel.id === activeReelIdRef.current)
      : -1;
    const jumpToTop = jumpToTopRef.current;
    jumpToTopRef.current = false;
    const nextIndex = !jumpToTop && retainedIndex >= 0 ? retainedIndex : 0;
    // Appending a server page does not move the current row. Scrolling to it
    // again can interrupt its playback and discard the prepared neighbour.
    if (!jumpToTop && retainedIndex === currentIndexRef.current) return;
    cancelSettle();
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
  }, [cancelSettle, reels, updateVisibleEntryKey]);

  useEffect(() => {
    const activeEntry = loopedReels[currentIndex];
    activeReelIdRef.current = activeEntry?.reel.id ?? null;
    setActiveClip(playbackAllowed && activeEntry?.key === visibleEntryKey ? activeEntry.key : null);
  }, [currentIndex, loopedReels, playbackAllowed, setActiveClip, visibleEntryKey]);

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

  const tabBarTopInset = useTabBarTopInset();
  const seekBottom = (standalonePlayback ? Math.max(insets.bottom, 8) : tabBarTopInset) + CLIP_SEEK_TAB_GAP;
  // The track is anchored to the bar; keep caption controls above its hit area.
  const bottomSafe = seekBottom + CLIP_SEEK_TOUCH_HEIGHT;
  const topFadeH = Math.min(pageHeight, insets.top + 112);
  const bottomFadeH = Math.min(pageHeight, bottomSafe + 190);
  const railBottom = finitePlayback
    ? bottomSafe + 54
    : Math.max(bottomSafe + 54, Math.max(insets.bottom, 8) + 140);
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
    pagerPhase.current = 'idle';
    pagerOffset.current = null;
    const frame = requestAnimationFrame(() => {
      listRef.current?.scrollToOffset({
        offset: currentIndexRef.current * pageHeight,
        animated: false,
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [cancelSettle, pageHeight, pageWidth]);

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
          recordContentClipView(contentPostId, {
            eventId: createAnalyticsEventId(),
            watchedMs: Math.max(MINIMUM_VIEW_WATCH_MS, watchedMs),
          }).catch(() => undefined);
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
    [],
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
    requestContentReaction(target, clipLikeBaseline(item), (current?.liked ?? item.liked) ? null : 'like');
  };
  const likeClip = (item: ReelItem) => {
    requestContentReaction(clipLikeTarget(item), clipLikeBaseline(item), 'like');
  };

  const fetchNextServerPage = useCallback(() => {
    if (
      finitePlayback ||
      !playbackAllowedRef.current ||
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
  ]);
  const fetchNextServerPageRef = useRef(fetchNextServerPage);
  fetchNextServerPageRef.current = fetchNextServerPage;

  const activatePage = useCallback((nextIndex: number) => {
    const entry = loopedFeedRef.current[nextIndex];
    if (!entry) return;
    const previousIndex = currentIndexRef.current;
    if (entry.loopSentinel) {
      if (loopJumpPendingRef.current) return;
      loopJumpPendingRef.current = true;
      updateVisibleEntryKey(null);
      const firstEntry = loopedFeedRef.current[0];
      if (firstEntry) activation.current = { key: firstEntry.key, uri: firstEntry.reel.videoUrl, at: Date.now(), distance: 1 };
      requestAnimationFrame(() => {
        const first = loopedFeedRef.current[0];
        pagerOffset.current = null;
        setPlayerOwnerKey(first?.key ?? null);
        setSwipeDirection(1);
        currentIndexRef.current = 0;
        activeReelIdRef.current = first?.reel.id ?? null;
        setCurrentIndex(0);
        listRef.current?.scrollToIndex({ index: 0, animated: false });
        loopJumpPendingRef.current = false;
      });
      return;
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
    if (nextIndex >= loopedFeedRef.current.length - 3) {
      fetchNextServerPageRef.current();
    }
  }, [updateVisibleEntryKey]);

  const pageHeightRef = useRef(pageHeight);
  pageHeightRef.current = pageHeight;
  const pageAtRest = useCallback((offset: number) => {
    const height = pageHeightRef.current;
    const index = Math.round(offset / height);
    // Native offsets can differ slightly because Android reports physical
    // pixels converted to dp. Partial pages must never start playback.
    if (!loopedFeedRef.current[index] || Math.abs(offset - index * height) > 2) return null;
    return index;
  }, []);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      if (pagerPhase.current !== 'idle') return;
      const visiblePage = visibleClipFeedPage(loopedFeedRef.current, viewableItems);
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
    if (pagerPhase.current === 'dragging' || !Number.isFinite(offset) || !loopedFeedRef.current.length) return;
    const measuredIndex = pageAtRest(offset);
    const height = pageHeightRef.current;
    const requestedIndex = pagerPhase.current === 'settling' ? pagerRelease.current.target : null;
    const nextIndex = requestedIndex ?? measuredIndex ?? Math.max(
      0,
      Math.min(loopedFeedRef.current.length - 1, Math.round(offset / height)),
    );
    const restingOffset = nextIndex * height;
    if (measuredIndex !== nextIndex) {
      // Restore the intended full page before handing it playback ownership.
      // Some Android flings settle at the starting page despite release speed.
      listRef.current?.scrollToOffset({ offset: restingOffset, animated: false });
    }
    cancelSettle();
    pagerOffset.current = restingOffset;
    pagerRelease.current.target = null;
    pagerPhase.current = 'idle';
    activatePage(nextIndex);
  }, [activatePage, cancelSettle, pageAtRest]);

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
    cancelSettle();
    pagerOffset.current = event.nativeEvent.contentOffset.y;
    pagerPhase.current = 'dragging';
    pagerRelease.current = { target: null, dragStartedAt: event.timeStamp };
    dragDirection.current = null;
    updateVisibleEntryKey(null);
  };

  const onPagerScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = event.nativeEvent.contentOffset.y;
    pagerOffset.current = offset;
    if (pagerPhase.current === 'dragging') {
      const delta = offset - currentIndexRef.current * pageHeight;
      const direction = delta > 18 ? 1 : delta < -18 ? -1 : null;
      if (direction !== null && direction !== dragDirection.current) {
        dragDirection.current = direction;
        setSwipeDirection(direction);
      }
    } else if (pagerPhase.current !== 'idle') {
      settleIfQuiet();
    }
  };

  const onPagerEndDrag = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (pagerPhase.current !== 'dragging') return;
    const { contentOffset, velocity } = event.nativeEvent;
    const index = currentIndexRef.current;
    const distance = contentOffset.y - index * pageHeight;
    // Android can report zero release velocity after a short flick. Use
    // the measured drag speed as a fallback with the same displacement.
    const elapsed = event.timeStamp - pagerRelease.current.dragStartedAt;
    const measuredSpeed = elapsed > 0 ? Math.abs(distance) / elapsed : 0;
    const releaseSpeed = Math.abs(velocity?.y || 0);
    const speed = releaseSpeed || measuredSpeed;
    const direction = speed >= 0.65 && Math.abs(distance) >= 16
      ? Math.sign(distance)
      : Math.abs(distance) >= pageHeight / 2 ? Math.sign(distance) : 0;
    pagerRelease.current.target = Math.max(0, Math.min(loopedFeedRef.current.length - 1, index + direction));
    pagerOffset.current = contentOffset.y;
    pagerPhase.current = 'settling';
    settleIfQuiet();
  };

  const onPagerMomentumEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (pagerPhase.current === 'settling' || pagerPhase.current === 'programmatic') {
      settlePage(event.nativeEvent.contentOffset.y);
    }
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
        if (!loopedFeedRef.current.length) {
          listRef.current?.scrollToOffset({ offset: 0, animated: false });
          return;
        }
        listRef.current?.scrollToIndex({ index: 0, animated: false });
      });
    } finally {
      setIsPullRefreshing(false);
    }
  }, [cancelSettle, refetch, updateVisibleEntryKey]);

  const shareExternally = useCallback(async (item: ReelItem, url: string, caption?: string) => {
    setExternalShareOpen(true);
    try {
      await Share.share(
        Platform.OS === 'ios'
          ? { url, message: caption || item.caption || item.author }
          : { message: caption ? `${caption}\n${url}` : url, title: item.author },
      );
    } finally {
      setExternalShareOpen(false);
    }
  }, []);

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
          showBlockingAlert(
            'Caption',
            reel?.caption?.trim() || 'No caption for this clip.',
          );
          break;
        case 'auto_scroll':
          setAutoScroll(prev => !prev);
          break;
        default:
          setMenuReelId(null);
          break;
      }
    },
    [blockClipAuthor, hideReel, menuReel, menuReelId, menuSaved, providerList, saveClip, showBlockingAlert],
  );

  const goToNextReel = useCallback(() => {
    const next = Math.min(currentIndexRef.current + 1, loopedFeedRef.current.length - 1);
    if (pagerPhase.current !== 'idle' || reels.length <= 1 || next <= currentIndexRef.current) return;
    pagerPhase.current = 'programmatic';
    pagerOffset.current = currentIndexRef.current * pageHeightRef.current;
    updateVisibleEntryKey(null);
    listRef.current?.scrollToIndex({ index: next, animated: true });
    settleIfQuiet();
  }, [reels.length, settleIfQuiet, updateVisibleEntryKey]);

  const renderItem = ({ item: entry, index }: { item: LoopedClipFeedEntry; index: number }) => {
    const intro = providerList && entry.reel.id === activeIntro?.id ? introQuery.data : undefined;
    const item = intro ? {
      ...intro,
      videoUrl: entry.reel.videoUrl,
      posterUrl: intro.posterUrl || entry.reel.posterUrl,
    } : entry.reel;
    const clipActionsAvailable = !providerList || Boolean(intro);
    const playerWindowState = clipPlayerWindowState(index, currentIndex, preloadIndex);
    const isActivePlayer = playbackAllowed && playerWindowState === 'active' && entry.key === visibleEntryKey;
    const mediaKey = playbackMemoryKey(providerList ? entry.reel.id : item.id, Boolean(providerList));
    const mediaState = feedMediaMemory.get(mediaKey);
    const isCurrentPlayback = () => playbackAllowedRef.current &&
      visibleEntryKeyRef.current === entry.key &&
      loopedFeedRef.current[currentIndexRef.current]?.reel.videoUrl === item.videoUrl;
    const itemLike = clipLikeState(item);
    const isLiked = itemLike.liked;
    const contentPostId = item.reportTarget?.kind === 'content_post' ? item.reportTarget.id : undefined;
    const action = resolveClipCommerceAction(item);
    const musicLabel = item.title || 'Original audio';
    const preloading = playerWindowState === 'preload';
    const showPlayer = preloading || (playerWindowState === 'active' && playerOwnerKey === entry.key);
    const contrast = (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <ClipFade edge="top" width={pageWidth} height={topFadeH} />
        <ClipFade edge="bottom" width={pageWidth} height={bottomFadeH} />
        <ClipFade edge="right" width={Math.min(pageWidth, 98)} height={pageHeight} />
      </View>
    );

    return (
      <View style={[styles.reel, { height: pageHeight, width: pageWidth }]}>
        {item.posterUrl ? <Image source={{ uri: item.posterUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
        {!item.posterUrl && !showPlayer ? (
          <View pointerEvents="none" style={styles.posterPlaceholder}>
            <AppIcon name="reels" size={34} color="rgba(255,255,255,0.55)" />
          </View>
        ) : null}
        {showPlayer ? (
          <VideoPlayer
            key={entry.key}
            uri={item.videoUrl}
            poster={item.posterUrl || undefined}
            muted={muted}
            transparentControls
            centeredControls
            controlsBackdrop={contrast}
            controlsEnabled={isActivePlayer}
            preloading={preloading}
            paused={!isActivePlayer || mediaState.paused}
            initialPositionSeconds={mediaState.position}
            onMediaDoubleTap={isActivePlayer && clipActionsAvailable ? () => {
              if (isCurrentPlayback()) likeClip(item);
            } : undefined}
            onMutedChange={setMuted}
            onPausedChange={paused => {
              feedMediaMemory.update(mediaKey, { paused });
              setMediaStateVersion(version => version + 1);
            }}
            onPlaybackReady={isActivePlayer ? timing => {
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
            } : undefined}
            onBufferingChange={isActivePlayer ? isBuffering => {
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
            } : undefined}
            onPlaybackError={isActivePlayer ? message => {
              // Restricted content can use short-lived R2 or Stream playback
              // URLs. Refresh after an HTTP status error so the API can issue
              // a new authorized URL without teaching the client token rules.
              if (!providerList &&
                message.includes('ERROR_CODE_IO_BAD_HTTP_STATUS') &&
                item.reportTarget?.kind === 'content_post'
              ) {
                refreshPlaybackUrls().catch(() => undefined);
              }
            } : undefined}
            seekControllerId={isActivePlayer ? entry.key : undefined}
            onSeekControllerChange={isActivePlayer ? registerClipSeekController : undefined}
            onPlaybackProgress={isActivePlayer ? (currentTime, _duration) => {
              if (!isCurrentPlayback()) return;
              feedMediaMemory.update(mediaKey, { position: currentTime });
              updateClipProgress(entry.key, currentTime, _duration);
              if (clipActionsAvailable) trackPlayback(item, currentTime * 1_000, false);
            } : undefined}
            onPlaybackComplete={isActivePlayer ? duration => {
              if (!isCurrentPlayback() || duration <= 0) {
                return;
              }
              feedMediaMemory.update(mediaKey, { position: 0 });
              if (clipActionsAvailable) trackPlayback(item, duration * 1_000, true);
              if (autoScroll) {
                goToNextReel();
              }
            } : undefined}
          />
        ) : contrast}

        {providerPlayback ? (
          <View style={[styles.topBar, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
            <TopChromeButton
              icon="back"
              accessibilityLabel="Back to provider profile"
              onPress={() => navigation.goBack()}
            />
            <Text numberOfLines={1} style={styles.providerFeedTitle}>
              {params?.providerName ?? 'Provider Clips'}
            </Text>
          </View>
        ) : null}

        {/* Right engagement */}
        <View style={[styles.sideActions, { bottom: railBottom }]} pointerEvents="box-none">
          <IconButton
            name="heart"
            variant="over-media"
            layout="column"
            count={clipActionsAvailable ? formatCount(itemLike.count) : undefined}
            active={isLiked}
            filled={isLiked}
            color={isLiked ? palette.like : undefined}
            countColor={palette.white}
            busy={itemLike.pending || Boolean(providerList && introQuery.isPending)}
            disabled={!clipActionsAvailable}
            animateSelection
            accessibilityLabel={clipActionsAvailable ? `${isLiked ? 'Unlike' : 'Like'} clip, ${formatCount(itemLike.count)} ${itemLike.count === 1 ? 'like' : 'likes'}` : 'Like clip'}
            onPress={() => toggleLike(item)}
          />
          <IconButton
            name="comment"
            variant="over-media"
            layout="column"
            count={clipActionsAvailable ? formatCount(
              Math.max(item.commentCount, commentCounts[item.id] ?? 0),
            ) : undefined}
            accessibilityLabel={clipActionsAvailable ? `Clip comments, ${formatCount(Math.max(item.commentCount, commentCounts[item.id] ?? 0))}` : 'Clip comments'}
            disabled={!clipActionsAvailable}
            onPress={() =>
              openComments({
                sourceType: 'clip',
                contentId: item.id,
                commentCount: Math.max(
                  item.commentCount,
                  commentCounts[item.id] ?? 0,
                ),
              })
            }
          />
          {contentPostId ? (
            <ClipBookmarkAction id={contentPostId} fallback={item.saved === true} viewer={activeViewer}
              pending={saveClip.isPending}
              onChange={saved => {
                setBookmarkFailedId(null);
                saveClip.mutate({ id: contentPostId, saved, previousSaved: !saved }, {
                  onError: () => setBookmarkFailedId(item.id),
                });
              }}
            />
          ) : providerList ? (
            <IconButton name="bookmark" variant="over-media" layout="column" accessibilityLabel="Save clip" disabled />
          ) : null}
          <IconButton name="send" variant="over-media" layout="column" accessibilityLabel={clipActionsAvailable ? 'Share clip' : 'Share business profile'} onPress={() => shareClip(item)} />
          <IconButton name="more" variant="over-media" layout="column" accessibilityLabel="More options" disabled={!clipActionsAvailable} onPress={() => setMenuReelId(item.id)} />
          <ActionFeedback
            message={itemLike.failed ? 'Couldn’t update Like. Try again.' : bookmarkFailedId === item.id ? 'Couldn’t update saved Clip. Try again.' : undefined}
            style={styles.actionFeedback}
          />
        </View>

        <View style={[styles.meta, { bottom: bottomSafe }]} pointerEvents="box-none">
          {item.promotion ? (
            <Text style={styles.affiliate} accessibilityLabel={`Affiliate. ${item.promotion.disclosure}`}>Affiliate</Text>
          ) : null}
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
            <ClipCreatorActions item={item} viewer={activeViewer} showAlert={showBlockingAlert} followWidth={followWidth} />
          </View>
          <Text style={styles.caption} numberOfLines={3}>
            {item.caption}
          </Text>
          <View style={styles.musicRow}>
            <AppIcon name="music" size={13} color="rgba(255,255,255,0.85)" />
            <Text style={styles.musicText} numberOfLines={1}>
              {musicLabel}
            </Text>
          </View>
          {action ? (
            <PressableScale
              onPress={() => navigation.navigate(action.destination.screen, action.destination.params)}
              accessibilityLabel={action.label === 'Shop' ? 'Shop promoted product' : action.label === 'Buy' ? 'Buy product' : 'Book with business'}
              style={[styles.cta, { backgroundColor: theme.colors.primary, borderRadius: theme.radius.pill }]}
            >
              <AppIcon name={action.icon} size={16} color="#FFFFFF" />
              <Text style={styles.ctaLabel}>{action.label}</Text>
            </PressableScale>
          ) : null}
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

  return (
    <View style={styles.root}>
      <GestureDetector gesture={nativePagerGesture}>
      <FlatList
        ref={listRef}
        style={styles.list}
        data={loopedReels}
        initialScrollIndex={providerList && loopedReels.length ? Math.min(providerList.initialIndex, loopedReels.length - 1) : undefined}
        keyExtractor={entry => entry.key}
        renderItem={renderItem}
        // Prepare the neighbouring rows' posters even when a second decoder
        // is unavailable. Android keeps the prepared texture attached as it
        // slides in, within the same small virtualization window.
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={3}
        removeClippedSubviews={false}
        pagingEnabled
        scrollEnabled={!commentsOpen}
        showsVerticalScrollIndicator={false}
        decelerationRate="fast"
        disableIntervalMomentum
        scrollEventThrottle={32}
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
      {!standalonePlayback && (loopedReels.length > 0 || genieQ) ? (
        <View style={[styles.topBar, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
          <TopChromeButton icon="plus" accessibilityLabel="Create Reel" onPress={() => navigation.navigate('ClipComposer')} />
          {genieQ ? (
            <PressableScale accessibilityLabel={`Clear ${searchPhrase} filter`}
              onPress={() => { setSearchPhrase(''); navigation.setParams({ q: undefined }); }}
              style={styles.filterChip}>
              <Text numberOfLines={1} style={styles.filterChipText}>{searchPhrase} ×</Text>
            </PressableScale>
          ) : null}
        </View>
      ) : null}
      {finitePlayback ? (
        <View style={[styles.topBar, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
          <TopChromeButton icon="back" accessibilityLabel={sharedClip ? 'Back to conversation' : providerList ? 'Back to provider list' : 'Back to profile'} onPress={() => navigation.goBack()} />
        </View>
      ) : null}
      {providerPlayback && loopedReels.length === 0 ? (
        <View style={[styles.topBar, { paddingTop: insets.top + 6 }]}>
          <TopChromeButton
            icon="back"
            accessibilityLabel="Back to provider profile"
            onPress={() => navigation.goBack()}
          />
          <Text numberOfLines={1} style={styles.providerFeedTitle}>
            {params?.providerName ?? 'Provider Clips'}
          </Text>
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
          item={{ kind: 'clip', id: sharedItem.id }}
          viewerProfile={activeViewer}
          onClose={() => setSharedItem(null)}
          shareLink={sharedClipLink || undefined}
          onShareExternally={sharedClipLink ? caption => shareExternally(sharedItem, sharedClipLink, caption) : undefined}
        />
      ) : null}
      {standalonePlayback ? <CommentsBottomSheetHost /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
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
  fade: { position: 'absolute' },
  topFade: { top: 0, left: 0 },
  bottomFade: { bottom: 0, left: 0 },
  rightFade: { right: 0, top: 0 },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 12,
    right: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  providerFeedTitle: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    paddingRight: 40,
  },
  filterChip: {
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
    alignItems: 'center',
    gap: 4,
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
