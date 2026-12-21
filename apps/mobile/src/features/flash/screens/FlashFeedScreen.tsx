import { track } from '@/shared/analytics';
import { useGenieScreen } from '@/features/assistant/search/useGenieScreen';
import { SearchFilterChips } from '@/features/assistant/search/SearchFilterChips';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  useIsFocused,
  useNavigation,
} from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { useFlashPostsQuery } from '@/shared/api/storyHooks';
import { followSuggestionsQueryKey } from '@/shared/api/followSuggestionCache';
import { storyTrayQueryKey } from '@/shared/publishing/contentQueryKeys';
import { UpcomingLive } from '@/features/live/UpcomingLive';
import { useLiveConfig } from '@/features/live/liveApi';
import { GlassActionDialog } from '@/shared/components/GlassActionDialog';
import { isApiEnabled } from '@/shared/api/config';
import {
  AppState,
  BackHandler,
  FlatList,
  Text,
  StyleSheet,
  View,
  type CellRendererProps,
} from 'react-native';
import {
  visibleMediaOwner,
  type FeedMediaBounds,
  type MediaBounds,
} from '@/features/video/playback/feedVisibility';
import { useAssistantStore } from '@/features/assistant/store/assistantStore';
import type { FlashPost } from '@/shared/data/flash/types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScrollToTopButton } from '@/shared/components/ScrollToTopButton';
import { NotificationBell } from '@/shared/components/AppHeader';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { flashFeedAccent } from '@/features/flash/flashFeedColors';
import { useFlashPostViews } from '@/features/flash/hooks/useFlashPostViews';
import { useClipPreload } from '@/features/reels/screens/useClipPreload';
import { FilterPills } from '@/shared/components/FilterPills';
import { useTheme } from '@/shared/hooks/useTheme';
import { FeedTab } from '@/shared/data/flash/types';
import { useEngagementStore } from '@/shared/services/engagementRepository';
import { FlashComposerBar } from '@/features/flash/components/FlashComposerBar';
import { StoryTray } from '@/features/flash/components/StoryTray';
import { FollowSuggestionsSection } from '@/features/profile/components/FollowSuggestionsSection';
import { FlashPostCard } from '@/features/flash/components/FlashPostCard';
import { flashVideoRouteParams } from '@/features/flash/flashVideoItems';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { TAB_BAR_VISIBLE_HEIGHT } from '@/shared/navigation/FloatingPillTabBar';
import { MainTabVerticalScrollBoundary } from '@/shared/navigation/MainTabGestures';
import { preloadFlashImages } from '@/shared/publishing/flashImagePreload';
import { LikesAndViewsSheet } from '@/shared/components/engagement/LikesAndViewsSheet';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';

const FEED_PILLS = [
  { id: 'forYou', label: 'For You' },
  { id: 'following', label: 'Following' },
  { id: 'nearby', label: 'Nearby' },
];

type Row = { y: number; height: number; index: number };
const GeometryContext = createContext<{
  record: (id: string, row: Row | null) => void;
  showSuggestions?: boolean;
  hideSuggestions?: () => void;
}>({ record: () => {} });
function FeedCell({
  item,
  index,
  children,
  style,
  onLayout,
}: CellRendererProps<FlashPost>) {
  const { record, showSuggestions, hideSuggestions } = useContext(GeometryContext);
  const hasSuggestions = showSuggestions && index === 1;
  const cellLayout = useRef<Row | null>(null);
  const postHeight = useRef<number | null>(null);
  useEffect(() => () => record(item.id, null), [item.id, record]);
  return (
    <View
      style={style}
      onLayout={event => {
        onLayout?.(event);
        const { y, height } = event.nativeEvent.layout;
        cellLayout.current = { y, height, index };
        const measuredPostHeight = postHeight.current;
        if (index !== 1 || measuredPostHeight !== null)
          record(item.id, { y, height: index === 1 ? measuredPostHeight ?? height : height, index });
      }}
    >
      {index === 1 ? (
        <>
          <View onLayout={event => {
            const { height } = event.nativeEvent.layout;
            postHeight.current = height;
            if (cellLayout.current) record(item.id, { ...cellLayout.current, height, index });
          }}>
            {children}
          </View>
          {hasSuggestions ? (
            <View style={styles.inlineSuggestions}>
              <FollowSuggestionsSection surface="flash" horizontalInset={14} onHideSection={hideSuggestions} />
            </View>
          ) : null}
        </>
      ) : children}
    </View>
  );
}

export function FlashFeedScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const accent = flashFeedAccent(theme.mode);
  const surface =
    theme.mode === 'dark' ? theme.colors.background : theme.colors.surface;
  const queryClient = useQueryClient();
  const focused = useIsFocused();
  const assistantOpen = useAssistantStore(s => Boolean(s.open || s.speaking));
  const [appActive, setAppActive] = useState(
    AppState.currentState === 'active',
  );
  const [preparedPostIds, setPreparedPostIds] = useState<string[]>([]);
  const [activePostId, setActivePostId] = useState<string | null>(null);
  const [overlays, setOverlays] = useState<Set<string>>(() => new Set());
  const [likesTarget, setLikesTarget] = useState<{ postId: string; count: number } | null>(null);
  const rows = useRef(new Map<string, Row>());
  const mediaBounds = useRef(new Map<string, MediaBounds>());
  const viewport = useRef({ offset: 0, height: 0, topInset: 0 });
  const feedRef = useRef<FlashPost[]>([]);
  const [lastVisibleIndex, setLastVisibleIndex] = useState(0);
  const imageViewability = useRef({ itemVisiblePercentThreshold: 10 }).current;
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: { index: number | null; isViewable: boolean }[] }) => {
    const indices = viewableItems.filter(item => item.isViewable && item.index !== null).map(item => item.index!);
    if (indices.length) setLastVisibleIndex(Math.max(...indices));
  }).current;
  const eligible = useRef(false);
  const seenPosts = useRef(new Set<string>());
  useEffect(() => {
    const sub = AppState.addEventListener('change', state =>
      setAppActive(state === 'active'),
    );
    return () => sub.remove();
  }, []);
  const insets = useSafeAreaInsets();
  viewport.current.topInset = insets.top;
  const [showScrollToTop, setShowScrollToTop] = useState(false);
  const [tab, setTab] = useState<FeedTab>('forYou');
  const [recent, setRecent] = useState(false);
  const [suggestionsHidden, setSuggestionsHidden] = useState(false);
  const hideSuggestions = useCallback(() => setSuggestionsHidden(true), []);
  const live = useLiveConfig(focused && appActive);
  const [headerPanel, setHeaderPanel] = useState<'options' | 'create' | null>(
    null,
  );
  const viewCountingEnabled = useRef(false);
  viewCountingEnabled.current = isApiEnabled && headerPanel === null;
  const closePanel = useCallback(() => setHeaderPanel(null), []);
  useEffect(() => {
    if (!focused || !headerPanel) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      closePanel();
      return true;
    });
    return () => back.remove();
  }, [closePanel, focused, headerPanel]);
  const listRef = useRef<FlatList<FlashPost>>(null);
  const { active: activeViewerProfile } = useActiveProfile();
  const viewerProfile = activeViewerProfile
    ? {
        id: activeViewerProfile.id,
        type: identityProfileType(activeViewerProfile),
      }
    : null;
  const reportVisiblePosts = useFlashPostViews(viewerProfile);
  const reportVisiblePostsRef = useRef(reportVisiblePosts);
  reportVisiblePostsRef.current = reportVisiblePosts;
  const posts = useEngagementStore(s => s.posts);
  const hiddenIds = useEngagementStore(s => s.hiddenIds);
  const upsertApiPosts = useEngagementStore(s => s.upsertApiPosts);
  const {
    data: apiPosts,
    refetch,
    isRefetching,
    isLoading,
    error,
  } = useFlashPostsQuery(viewerProfile);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);

  // Server-published Flash posts (personal + business publishers) lead the
  // feed; previously this screen only rendered the local mock store.
  useEffect(() => {
    if (isApiEnabled && apiPosts) upsertApiPosts(apiPosts);
  }, [apiPosts, upsertApiPosts]);

  const commentsOpen = useCommentsSheetStore(s => s.open || s.closing);
  const commentsPreviewPostId = useCommentsSheetStore(s =>
    (s.open || s.closing) && s.sourceType === 'flashPost' && s.clipPreviewProgress ? s.contentId : null,
  );

  const feed = useMemo(() => {
    if (isApiEnabled && error) return [];
    // Every API feed tab must use the current viewer's server result. The
    // engagement store also contains demo posts and other cached feed scopes.
    const authoritative = isApiEnabled;
    const allowed = new Map((apiPosts ?? []).map(post=>[post.id,post]));
    const visible = posts.filter(p => !p.hidden && !hiddenIds.includes(p.id) &&
      (authoritative ? allowed.has(p.id) : true) && p.feedTabs.includes(tab) &&
      (tab !== 'following' || !isApiEnabled || allowed.get(p.id)?.author?.followed === true));
    if (recent) visible.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
    return visible;
  }, [posts, hiddenIds, tab, recent, apiPosts, error]);
  useGenieScreen({
    domain:'flash',
    filters:{following:tab === 'following' || undefined,sort:recent ? 'recent' : undefined},
    status:isLoading || isRefetching || Boolean(apiPosts?.some(p=>!posts.some(visible=>visible.id===p.id))) ? 'loading' : error ? 'error' : 'ready',
    partial:(apiPosts?.length ?? 0) >= 50,
    rows:feed.map((p,index)=>({id:p.id,name:p.text?.slice(0,70) || `Post by ${p.author?.name ?? 'a member'}`,
      detail:`${p.author?.name ?? 'a member'} · ${p.timeLabel}`,open:()=>listRef.current?.scrollToIndex({index, animated:true})})),
  }, next=>{setTab(next.following ? 'following' : 'forYou');setRecent(next.sort === 'recent'); if (error) void refetch();});
  const feedScope = `${tab}:${viewerProfile?.type ?? ''}:${
    viewerProfile?.id ?? ''
  }`;
  const openVideo = (postId: string, mediaId: string, handoffId?: string) => {
    const params = flashVideoRouteParams(feed, postId, mediaId, viewerProfile ?? undefined);
    if (!params) return false;
    navigation.navigate('FlashVideos', handoffId ? { ...params, handoffId } : params);
    return true;
  };
  useLayoutEffect(() => {
    viewport.current.offset = 0;
    setShowScrollToTop(false);
    rows.current.clear();
    mediaBounds.current.clear();
    reportVisiblePostsRef.current([]);
    setActivePostId(null);
    setPreparedPostIds([]);
  }, [feedScope, recent]);

  feedRef.current = feed;
  const likesPost = likesTarget ? feed.find(post => post.id === likesTarget.postId) : undefined;
  useEffect(() => {
    if (!focused || (likesTarget && !likesPost)) setLikesTarget(null);
  }, [focused, likesPost, likesTarget]);
  eligible.current =
    focused &&
    appActive &&
    !isPullRefreshing &&
    !commentsOpen &&
    !assistantOpen &&
    overlays.size === 0 && !likesTarget;
  const tabClearance = TAB_BAR_VISIBLE_HEIGHT + Math.max(insets.bottom, 8) + 8;
  const calculate = useCallback(() => {
    if (!eligible.current) {
      reportVisiblePostsRef.current([]);
      seenPosts.current.clear();
      // Playback is gated separately. Retain the visible native surface while
      // covered so closing comments or returning to Flash does not reload it.
      return;
    }
    const { offset, height, topInset } = viewport.current;
    const visibleTop = offset + topInset;
    const visibleBottom = offset + height - tabClearance;
    const visibleHeight = visibleBottom - visibleTop;
    const geometry: FeedMediaBounds[] = [];
    const visiblePostIds: string[] = [];
    const visibleAnalyticsPosts = new Set<string>();
    for (const [index, post] of feedRef.current.entries()) {
      const row = rows.current.get(post.id);
      if (!row || row.index !== index) continue;

      const media = mediaBounds.current.get(post.id);
      if (media) geometry.push({ id: post.id, rowY: row.y, media });

      if (visibleHeight > 0 && post.source === 'api') {
        const overlap =
          Math.min(row.y + row.height, visibleBottom) -
          Math.max(row.y, visibleTop);
        // Tall posts only have to fill half of the usable viewport.
        if (overlap > 0 && overlap * 2 >= Math.min(row.height, visibleHeight)) {
          visibleAnalyticsPosts.add(post.id);
          if (!seenPosts.current.has(post.id)) track('post_view', { surface: 'flash' });
          if (viewCountingEnabled.current && !post.isOwn) visiblePostIds.push(post.id);
        }
      }
    }
    seenPosts.current = visibleAnalyticsPosts;
    reportVisiblePostsRef.current(visiblePostIds);

    const owner = visibleMediaOwner(
      geometry,
      viewport.current.offset,
      Math.max(0, viewport.current.height - tabClearance),
    );
    setActivePostId(owner);
    // Keep at most two nearby videos warm in either scroll direction, plus
    // the active surface. Distant virtualized rows never create decoders.
    const videoIds = new Set(feedRef.current.filter(post =>
      post.media.some(media => media.type === 'video'),
    ).map(post => post.id));
    const center = offset + height / 2;
    const nearby = geometry.filter(bounds => {
      const top = bounds.rowY + bounds.media.y;
      return (
        bounds.id !== owner &&
        videoIds.has(bounds.id) &&
        top + bounds.media.height > offset - height &&
        top < offset + height * 2
      );
    }).sort((a, b) =>
      Math.abs(a.rowY + a.media.y + a.media.height / 2 - center) -
      Math.abs(b.rowY + b.media.y + b.media.height / 2 - center),
    ).slice(0, 2).map(bounds => bounds.id);
    setPreparedPostIds(previous =>
      previous.length === nearby.length && previous.every((id, index) => id === nearby[index])
        ? previous : nearby,
    );
  }, [tabClearance]);
  const recordRow = useCallback(
    (id: string, row: Row | null) => {
      if (row) rows.current.set(id, row);
      else {
        rows.current.delete(id);
        mediaBounds.current.delete(id);
      }
      calculate();
    },
    [calculate],
  );
  const recordMedia = useCallback(
    (id: string, bounds: MediaBounds) => {
      mediaBounds.current.set(id, bounds);
      calculate();
    },
    [calculate],
  );
  const overlayChange = useCallback((id: string, open: boolean) => {
    setOverlays(previous => {
      if (previous.has(id) === open) return previous;
      const next = new Set(previous);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  useLayoutEffect(() => {
    calculate();
  }, [
    calculate,
    feed,
    focused,
    insets.top,
    appActive,
    isPullRefreshing,
    commentsOpen,
    headerPanel,
    assistantOpen,
    overlays,
    likesTarget,
  ]);
  const showSuggestions = Boolean(viewerProfile) && tab === 'forYou' && !recent && !suggestionsHidden && headerPanel !== 'options';
  const geometryContext = useMemo(() => ({ record: recordRow, showSuggestions, hideSuggestions }), [recordRow, showSuggestions, hideSuggestions]);
  const playbackEnabled =
    focused &&
    appActive &&
    !isPullRefreshing &&
    !commentsOpen &&
    !assistantOpen &&
    overlays.size === 0 && !likesTarget;
  const preloadEnabled = useClipPreload(playbackEnabled);
  const upcomingImages = feed.slice(lastVisibleIndex + 1, lastVisibleIndex + 3)
    .map(post => post.media[0])
    .filter(media => media?.type === 'image' && typeof media.url === 'string')
    .map(media => media.url as string);
  const upcomingImageKey = JSON.stringify(upcomingImages);
  useEffect(() => {
    if (!preloadEnabled) return;
    const urls: string[] = JSON.parse(upcomingImageKey);
    preloadFlashImages(urls);
  }, [preloadEnabled, upcomingImageKey]);

  const bottomPad =
    TAB_BAR_VISIBLE_HEIGHT + Math.max(insets.bottom, 8) + 8 + 24;
  const refreshFeed = async () => {
    if (commentsOpen || overlays.size > 0 || likesTarget) return;
    // Sheet dismissal gestures must never become a refresh of the feed below.
    if (!eligible.current || isPullRefreshing) return;
    setIsPullRefreshing(true);
    void queryClient.invalidateQueries({ queryKey: storyTrayQueryKey(isApiEnabled, viewerProfile) });
    void queryClient.invalidateQueries({
      queryKey: [...followSuggestionsQueryKey, 'flash'],
    });
    void queryClient.invalidateQueries({
      queryKey: [...followSuggestionsQueryKey, 'search'],
    });
    try {
      await refetch();
    } finally {
      setIsPullRefreshing(false);
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: surface }]}>
      <GeometryContext.Provider value={geometryContext}>
        <MainTabVerticalScrollBoundary>
          <FlatList
            ref={listRef}
            onScrollToIndexFailed={({index,averageItemLength})=>listRef.current?.scrollToOffset({offset:index*averageItemLength,animated:true})}
            key={`${feedScope}:${recent}`}
            data={feed}
            onViewableItemsChanged={onViewableItemsChanged}
            viewabilityConfig={imageViewability}
            CellRendererComponent={FeedCell}
            extraData={[activePostId, preparedPostIds, playbackEnabled, preloadEnabled]}
            scrollEventThrottle={16}
            onLayout={event => {
              viewport.current.height = event.nativeEvent.layout.height;
              calculate();
            }}
            onScroll={event => {
              viewport.current.offset = event.nativeEvent.contentOffset.y;
              setShowScrollToTop(viewport.current.offset > Math.max(600, viewport.current.height));
              calculate();
            }}
            onContentSizeChange={calculate}
            windowSize={5}
            initialNumToRender={3}
            keyExtractor={item => item.id}
            scrollEnabled={!commentsOpen && overlays.size === 0 && !likesTarget}
            removeClippedSubviews={!commentsOpen}
            refreshing={isPullRefreshing}
            // Preserve the native refresh-control tree while media/sheets open.
            // Toggling onRefresh unmounts rows, including their photo viewers.
            onRefresh={isApiEnabled ? refreshFeed : undefined}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{
              paddingTop: insets.top + 4,
              paddingBottom: bottomPad,
            }}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              <View>
                <View style={styles.headerBar}>
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel="Flash feed options"
                    accessibilityState={{ expanded: headerPanel === 'options' }}
                    onPress={() =>
                      setHeaderPanel(current =>
                        current === 'options' ? null : 'options',
                      )
                    }
                    style={styles.headerTitle}
                  >
                    <Text
                      style={[styles.title, { color: theme.colors.textPrimary }]}
                    >
                      Flash
                    </Text>
                    <AppIcon name="zap" size={24} color={accent} fill={accent} />
                    <AppIcon
                      name="chevron-down"
                      size={13}
                      color={theme.colors.textSecondary}
                    />
                  </PressableScale>
                  <View style={styles.headerActions}>
                    <NotificationBell variant="plain" />
                    <PressableScale
                      accessibilityRole="button"
                      accessibilityLabel="Search Knock"
                      onPress={() => {
                        closePanel();
                        navigation.navigate('Search');
                      }}
                      style={styles.headerButton}
                    >
                      <AppIcon
                        name="search"
                        size={24}
                        color={theme.colors.textPrimary}
                      />
                    </PressableScale>
                    <PressableScale
                      accessibilityRole="button"
                      accessibilityLabel="Create in Flash"
                      onPress={() => {
                        setHeaderPanel('create');
                      }}
                      style={styles.headerButton}
                    >
                      <AppIcon
                        name="plus"
                        size={27}
                        color={theme.colors.textPrimary}
                        strokeWidth={1.8}
                      />
                    </PressableScale>
                  </View>
                </View>
                {headerPanel === 'options' ? (
                  <View
                    style={[
                      styles.headerPanel,
                      styles.options,
                      { borderBottomColor: theme.colors.borderSoft },
                    ]}
                  >
                    <FollowSuggestionsSection surface="flash" />
                  </View>
                ) : null}
                <StoryTray />
                <UpcomingLive viewer={viewerProfile} />
                <FlashComposerBar />
                <View style={styles.headerPanel}>
                  <FilterPills
                    activeId={tab}
                    onChange={id => {
                      setTab(id as FeedTab);
                      closePanel();
                    }}
                    accent={accent}
                    pills={FEED_PILLS}
                  />
                  {recent ? (
                    <SearchFilterChips
                      filters={{ sort: recent ? 'recent' : undefined }}
                      onClear={() => setRecent(false)}
                    />
                  ) : null}
                  {error ? (
                    <View accessibilityRole="alert">
                      <Text style={{ color: theme.colors.textSecondary }}>
                        Could not load Flash posts. Please try again.
                      </Text>
                      <PressableScale accessibilityRole="button" accessibilityLabel="Retry loading Flash posts" onPress={() => void refetch()}>
                        <Text style={{ color: theme.colors.primary, paddingVertical: 12 }}>Try again</Text>
                      </PressableScale>
                    </View>
                  ) : tab !== 'forYou' || recent ? (
                    !isLoading && !feed.length ? (
                      <Text style={{ color: theme.colors.textSecondary }}>
                        No matching posts.
                      </Text>
                    ) : null
                  ) : null}
                </View>
              </View>
            }
            renderItem={({ item }) => (
              <FlashPostCard
                presentation="feed"
                post={item}
                preparationEnabled={item.id === commentsPreviewPostId || item.id === activePostId ||
                  (preloadEnabled && preparedPostIds.includes(item.id))}
                playbackActive={playbackEnabled && item.id === activePostId}
                onMediaLayout={recordMedia}
                onOverlayChange={overlayChange}
                likesSheetOpen={likesTarget?.postId === item.id}
                onOpenLikes={(postId, count) => setLikesTarget({ postId, count })}
                onOpenVideo={openVideo}
              />
            )}
          />
        </MainTabVerticalScrollBoundary>
      </GeometryContext.Provider>
      {likesTarget && likesPost && focused ? (
        <LikesAndViewsSheet
          postId={likesPost.source === 'api' ? likesPost.id : undefined}
          viewer={viewerProfile ?? undefined}
          surface="flash"
          likeCount={likesTarget.count}
          viewCount={likesPost.viewCount}
          onClose={() => setLikesTarget(null)}
          onProfile={id => navigateToProfile(navigation, { id, type: 'personal' })}
        />
      ) : null}
      {headerPanel === 'create' ? <GlassActionDialog
        content={{ title: 'Create in Flash', buttons: [
          { text: 'Post', onPress: () => navigation.navigate('FlashComposer') },
          { text: 'Story', onPress: () => navigation.navigate('StoryCreator') },
          ...(live.data?.enabled && !live.isError && (live.data.approvedProfiles.length || live.data.activeSession)
            ? [
                { text: 'Live', onPress: () => navigation.navigate('LiveSetup') },
                { text: 'Schedule Live', onPress: () => navigation.navigate('LiveSchedule') },
              ]
            : []),
          { text: 'Cancel', style: 'cancel' },
        ] }}
        onClose={closePanel}
      /> : null}
      {showScrollToTop && !commentsOpen && !assistantOpen && overlays.size === 0 ? (
        <ScrollToTopButton
          testID="flash-scroll-to-top"
          onPress={() => listRef.current?.scrollToOffset({ offset: 0, animated: true })}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingStart: 15,
    paddingEnd: 6,
    minHeight: 54,
  },
  headerTitle: { flexShrink: 1, flexDirection: 'row', minHeight: 48, alignItems: 'center', gap: 5 },
  title: { fontSize: 28, fontWeight: '800', letterSpacing: -0.8 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  headerButton: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  headerPanel: { paddingHorizontal: 14, paddingVertical: 10, gap: 8 },
  options: { borderBottomWidth: StyleSheet.hairlineWidth },
  inlineSuggestions: { marginVertical: 12 },
});
