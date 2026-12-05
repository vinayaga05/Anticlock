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
  useFocusEffect,
  useIsFocused,
  useNavigation,
} from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { useFlashPostsQuery } from '@/shared/api/storyHooks';
import { followSuggestionsQueryKey } from '@/shared/api/followSuggestionCache';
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

const FEED_PILLS = [
  { id: 'forYou', label: 'For You' },
  { id: 'following', label: 'Following' },
  { id: 'nearby', label: 'Nearby' },
];

type Row = { y: number; height: number; index: number };
const GeometryContext = createContext<{
  record: (id: string, row: Row | null) => void;
}>({ record: () => {} });
function FeedCell({
  item,
  index,
  children,
  style,
  onLayout,
}: CellRendererProps<FlashPost>) {
  const { record } = useContext(GeometryContext);
  useEffect(() => () => record(item.id, null), [item.id, record]);
  return (
    <View
      style={style}
      onLayout={event => {
        onLayout?.(event);
        const { y, height } = event.nativeEvent.layout;
        record(item.id, { y, height, index });
      }}
    >
      {children}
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
  const [preparedPostId, setPreparedPostId] = useState<string | null>(null);
  const [activePostId, setActivePostId] = useState<string | null>(null);
  const [overlays, setOverlays] = useState<Set<string>>(() => new Set());
  const rows = useRef(new Map<string, Row>());
  const mediaBounds = useRef(new Map<string, MediaBounds>());
  const viewport = useRef({ offset: 0, height: 0, topInset: 0 });
  const feedRef = useRef<FlashPost[]>([]);
  const eligible = useRef(false);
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

  // Server-published Flash posts (personal + business publishers) lead the
  // feed; previously this screen only rendered the local mock store.
  useEffect(() => {
    if (isApiEnabled && apiPosts) upsertApiPosts(apiPosts);
  }, [apiPosts, upsertApiPosts]);

  const returningFromVideo = useRef(false);
  useFocusEffect(
    useCallback(() => {
      // The feed stays mounted behind the video. Keep its viewport and buffer
      // intact when returning; normal entry and pull-to-refresh still reload.
      if (returningFromVideo.current) {
        returningFromVideo.current = false;
      } else if (isApiEnabled) {
        void refetch();
      }
    }, [refetch]),
  );
  const commentsOpen = useCommentsSheetStore(s => s.open || s.closing);

  const feed = useMemo(() => {
    const authoritative = isApiEnabled && (recent || tab === 'following');
    const allowed = new Map((apiPosts ?? []).map(post=>[post.id,post]));
    const visible = posts.filter(p => !p.hidden && !hiddenIds.includes(p.id) &&
      (authoritative ? allowed.has(p.id) : true) && p.feedTabs.includes(tab) &&
      (tab !== 'following' || !isApiEnabled || allowed.get(p.id)?.author?.followed === true));
    if (recent) visible.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
    return visible;
  }, [posts, hiddenIds, tab, recent, apiPosts]);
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
    returningFromVideo.current = Boolean(handoffId);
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
    setPreparedPostId(null);
  }, [feedScope, recent]);

  feedRef.current = feed;
  eligible.current =
    focused &&
    appActive &&
    !isRefetching &&
    !commentsOpen &&
    !assistantOpen &&
    overlays.size === 0;
  const tabClearance = TAB_BAR_VISIBLE_HEIGHT + Math.max(insets.bottom, 8) + 8;
  const calculate = useCallback(() => {
    if (!eligible.current) {
      reportVisiblePostsRef.current([]);
      setActivePostId(null);
      setPreparedPostId(null);
      return;
    }
    const { offset, height, topInset } = viewport.current;
    const visibleTop = offset + topInset;
    const visibleBottom = offset + height - tabClearance;
    const visibleHeight = visibleBottom - visibleTop;
    const geometry: FeedMediaBounds[] = [];
    const visiblePostIds: string[] = [];
    for (const [index, post] of feedRef.current.entries()) {
      const row = rows.current.get(post.id);
      if (!row || row.index !== index) continue;

      const media = mediaBounds.current.get(post.id);
      if (media) geometry.push({ id: post.id, rowY: row.y, media });

      if (viewCountingEnabled.current && post.source === 'api' && !post.isOwn) {
        const overlap =
          Math.min(row.y + row.height, visibleBottom) -
          Math.max(row.y, visibleTop);
        // Tall posts only have to fill half of the usable viewport.
        if (overlap > 0 && overlap * 2 >= Math.min(row.height, visibleHeight)) {
          visiblePostIds.push(post.id);
        }
      }
    }
    reportVisiblePostsRef.current(visiblePostIds);

    const owner = visibleMediaOwner(
      geometry,
      viewport.current.offset,
      Math.max(0, viewport.current.height - tabClearance),
    );
    setActivePostId(owner);
    // At most one upcoming video may prepare, within one viewport of the fold.
    const ownerIndex = feedRef.current.findIndex(post => post.id === owner);
    const next = geometry.find(bounds => {
      const index = feedRef.current.findIndex(post => post.id === bounds.id);
      const top = bounds.rowY + bounds.media.y;
      return (
        index > ownerIndex &&
        bounds.id !== owner &&
        top >= viewport.current.offset &&
        top < viewport.current.offset + viewport.current.height * 2 &&
        feedRef.current[index]?.media.some(media => media.type === 'video')
      );
    });
    setPreparedPostId(next?.id ?? null);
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
    isRefetching,
    commentsOpen,
    headerPanel,
    assistantOpen,
    overlays,
  ]);
  const geometryContext = useMemo(() => ({ record: recordRow }), [recordRow]);
  const playbackEnabled =
    focused &&
    appActive &&
    !isRefetching &&
    !commentsOpen &&
    !assistantOpen &&
    overlays.size === 0;

  const bottomPad =
    TAB_BAR_VISIBLE_HEIGHT + Math.max(insets.bottom, 8) + 8 + 24;
  const refreshFeed = () => {
    void refetch();
    void queryClient.invalidateQueries({
      queryKey: [...followSuggestionsQueryKey, 'flash'],
    });
    void queryClient.invalidateQueries({
      queryKey: [...followSuggestionsQueryKey, 'search'],
    });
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
            CellRendererComponent={FeedCell}
            extraData={[activePostId, preparedPostId, playbackEnabled]}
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
            scrollEnabled={!commentsOpen}
            refreshing={isApiEnabled ? isRefetching : false}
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
                      accessibilityLabel="Search people"
                      onPress={() => {
                        closePanel();
                        navigation.navigate('FlashProfileSearch');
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
                  {tab !== 'forYou' || recent ? (
                    error ? (
                      <Text style={{ color: theme.colors.textSecondary }}>
                        Could not load posts. Pull to retry.
                      </Text>
                    ) : !isLoading && !feed.length ? (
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
                preparationEnabled={playbackEnabled && item.id === preparedPostId}
                playbackActive={playbackEnabled && item.id === activePostId}
                onMediaLayout={recordMedia}
                onOverlayChange={overlayChange}
                onOpenVideo={openVideo}
              />
            )}
          />
        </MainTabVerticalScrollBoundary>
      </GeometryContext.Provider>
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
});
