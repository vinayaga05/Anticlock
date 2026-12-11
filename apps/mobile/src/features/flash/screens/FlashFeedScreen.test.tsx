jest.mock('@/features/assistant/search/SearchFilterChips', () => ({ SearchFilterChips: () => null }));
import React from 'react';
import Renderer from 'react-test-renderer';
import { AppState, FlatList, Image, Text, View } from 'react-native';
import { FlashFeedScreen } from './FlashFeedScreen';
import { StoryTray } from '@/features/flash/components/StoryTray';
import { FlashComposerBar } from '@/features/flash/components/FlashComposerBar';
import { FilterPills } from '@/shared/components/FilterPills';
import { NotificationBell } from '@/shared/components/AppHeader';
import { FollowSuggestionsSection } from '@/features/profile/components/FollowSuggestionsSection';
import { LikesAndViewsSheet } from '@/shared/components/engagement/LikesAndViewsSheet';
jest.mock('@/shared/components/engagement/LikesAndViewsSheet', () => ({ LikesAndViewsSheet: () => null }));
jest.mock('@/shared/publishing/flashImagePreload', () => ({
  preloadFlashImages: (urls: string[]) => urls.forEach(url => require('react-native').Image.prefetch(url)),
}));

let mockFocused = true;
let mockLiveEnabled = false;
jest.mock('@/features/live/liveApi', () => ({
  useLiveConfig: () => ({ data: { enabled: mockLiveEnabled, approvedProfiles: mockLiveEnabled ? [{ id: 'me', type: 'personal' }] : [] } }),
}));
jest.mock('@/features/live/UpcomingLive', () => ({ UpcomingLive: () => null }));
jest.mock('@/shared/components/GlassActionDialog', () => ({
  GlassActionDialog: (props: any) => require('react').createElement('glass-dialog', props),
}));
let mockComments = false;
let mockAssistant = false;
let mockRefetching = false;
let mockPreloadAllowed = true;
jest.mock('@/features/reels/screens/useClipPreload', () => ({
  useClipPreload: (enabled: boolean) => enabled && mockPreloadAllowed,
}));
let mockPosts: any[];
let mockApiResult: { data: any[] | undefined; error?: Error } | null = null;
const mockHidden: string[] = [];
const mockUpsert = jest.fn();
const mockRefetch = jest.fn();
const mockNavigate = jest.fn();
const mockInvalidateQueries = jest.fn();
const mockReportVisiblePosts = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockFocused,
  useNavigation: () => ({ navigate: mockNavigate }),
  useFocusEffect: (callback: () => unknown) => require('react').useEffect(() => {
    if (mockFocused) return callback();
  }, [mockFocused, callback]),
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  'react-native-safe-area-context',
  () => require('@/test/componentMocks').safeAreaModule,
);
jest.mock('@/shared/api/config', () => ({ isApiEnabled: true }));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}));
jest.mock('@/shared/api/storyHooks', () => ({
  useFlashPostsQuery: () => ({
    ...(mockApiResult ?? { data: mockPosts }),
    refetch: mockRefetch,
    isRefetching: mockRefetching,
  }),
}));
let mockActiveProfile: { id: string; type: 'user' } | null = null;
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({ active: mockActiveProfile }),
}));
jest.mock('@/shared/services/engagementRepository', () => ({
  useEngagementStore: (select: any) =>
    select({
      posts: mockPosts,
      hiddenIds: mockHidden,
      upsertApiPosts: mockUpsert,
    }),
}));
jest.mock('@/shared/store/commentsSheetStore', () => ({
  useCommentsSheetStore: (select: any) =>
    select({ open: mockComments, closing: false }),
}));
jest.mock('@/features/assistant/store/assistantStore', () => ({
  useAssistantStore: (select: any) => select({ open: mockAssistant }),
}));
jest.mock('@/shared/navigation/FloatingPillTabBar', () => ({
  TAB_BAR_VISIBLE_HEIGHT: 66,
}));
jest.mock('@/shared/components/ScrollToTopButton', () => ({
  ScrollToTopButton: (props: any) => require('react').createElement('icon-button', props),
}));
jest.mock('@/shared/components/AppHeader', () => ({ NotificationBell: () => null }));
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/FilterPills', () => ({
  FilterPills: () => null,
}));
jest.mock('@/features/flash/components/FlashComposerBar', () => ({
  FlashComposerBar: () => null,
}));
jest.mock('@/features/flash/components/StoryTray', () => ({
  StoryTray: () => null,
}));
jest.mock('@/features/profile/components/FollowSuggestionsSection', () => ({
  FollowSuggestionsSection: () => null,
}));
jest.mock('@/features/flash/components/FlashPostCard', () => ({
  FlashPostCard: (props: any) =>
    require('react').createElement('feed-post', props),
}));
jest.mock('@/features/flash/hooks/useFlashPostViews', () => ({
  useFlashPostViews: () => mockReportVisiblePosts,
}));
let tree: Renderer.ReactTestRenderer;
let appStateListener: (state: string) => void;
const post = (id: string) => ({
  id,
  author: { name: 'Maya' },
  reactionCounts: {},
  timeLabel: '1h',
  media: [{ id: id + '-video', type: 'video', url: id + '.mp4' }],
  feedTabs: ['forYou'],
});
const cards = () => tree.root.findAll(n => n.type === ('feed-post' as any));
const card = (id: string) => cards().find(n => n.props.post.id === id)!;
const active = () =>
  cards()
    .filter(n => n.props.playbackActive)
    .map(n => n.props.post.id);
const layout = (height = 600) =>
  Renderer.act(() =>
    tree.root
      .findByType(FlatList)
      .props.onLayout({ nativeEvent: { layout: { height } } }),
  );
const scroll = (y: number) =>
  Renderer.act(() =>
    tree.root
      .findByType(FlatList)
      .props.onScroll({ nativeEvent: { contentOffset: { y } } }),
  );
const rerender = () => Renderer.act(() => tree.update(<FlashFeedScreen />));
function rowLayout(id: string, y: number, height: number, extraHeight = 0) {
  Renderer.act(() => {
    const cell = tree.root.findAll(
      n =>
        typeof n.type === 'function' &&
        n.type.name === 'FeedCell' &&
        n.props.item.id === id,
    )[0];
    expect(cell).toBeDefined();
    cell.findAllByType(View)[0].props.onLayout({
      nativeEvent: {
        layout: {
          y,
          height: height + extraHeight,
          width: 400,
          x: 0,
        },
      },
    });
    if (cell.props.index === 1) {
      cell.findAllByType(View)[1].props.onLayout({ nativeEvent: { layout: { height } } });
    }
  });
}
function geometry(id: string, rowY: number, mediaY = 100, mediaHeight = 300) {
  rowLayout(id, rowY, mediaY + mediaHeight + 100);
  Renderer.act(() => {
    card(id).props.onMediaLayout(id, { y: mediaY, height: mediaHeight });
  });
}
beforeEach(() => {
  jest.spyOn(Image, 'prefetch').mockResolvedValue(true);
  mockRefetch.mockClear();
  mockInvalidateQueries.mockClear();
  mockReportVisiblePosts.mockClear();
  mockRefetching = false;
  mockPreloadAllowed = true;
  mockFocused = true;
  mockComments = false;
  mockAssistant = false;
  mockActiveProfile = null;
  mockPosts = [post('one'), post('two')];
  mockApiResult = null;
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_: any, listener: any) => {
      appStateListener = listener;
      return { remove: jest.fn() };
    });
  Renderer.act(() => {
    tree = Renderer.create(<FlashFeedScreen />);
  });
});
afterEach(() => {
  Renderer.act(() => tree.unmount());
  jest.restoreAllMocks();
});

test.each([undefined, []])('does not display seeded posts when the API has no posts (%p)', data => {
  mockApiResult = { data, error: data === undefined ? new Error('Service unavailable') : undefined };
  rerender();
  expect(cards()).toHaveLength(0);
});

test('For You only displays posts returned for the current viewer', () => {
  mockApiResult = { data: [mockPosts[1]] };
  rerender();
  expect(cards().map(node => node.props.post.id)).toEqual(['two']);
});

test('shows a failure and retry action instead of cached posts after an API failure', () => {
  mockApiResult = { data: mockPosts, error: new Error('Internal database details') };
  rerender();
  expect(cards()).toHaveLength(0);
  const content = tree.root.findAllByType(Text).map(node => node.props.children).join(' ');
  expect(content).toContain('Could not load Flash posts. Please try again.');
  expect(content).not.toContain('Internal database details');
  pressHeader('Retry loading Flash posts');
  expect(mockRefetch).toHaveBeenCalledTimes(1);
  mockApiResult = { data: [mockPosts[0]] };
  rerender();
  expect(cards().map(node => node.props.post.id)).toEqual(['one']);
});

test('only measured sufficiently visible media can own playback and scroll changes the owner', () => {
  expect(active()).toEqual([]);
  layout();
  geometry('one', 0);
  geometry('two', 500);
  expect(active()).toEqual(['one']);
  scroll(500);
  expect(active()).toEqual(['two']);
  scroll(2000);
  expect(active()).toEqual([]);
  scroll(0);
  expect(active()).toEqual(['one']);
});

test('prefetches only the next two post images and stops while another tab is focused', () => {
  const photo = (id: string) => ({ ...post(id), media: [{ id, type: 'image', url: `https://cdn.test/${id}.jpg` }] });
  mockPosts = [post('one'), photo('two'), photo('three'), photo('four')];
  rerender();
  expect(Image.prefetch).toHaveBeenCalledWith('https://cdn.test/two.jpg');
  expect(Image.prefetch).toHaveBeenCalledWith('https://cdn.test/three.jpg');
  expect(Image.prefetch).not.toHaveBeenCalledWith('https://cdn.test/four.jpg');
  jest.mocked(Image.prefetch).mockClear();
  mockFocused = false;
  rerender();
  Renderer.act(() => tree.root.findByType(FlatList).props.onViewableItemsChanged({ viewableItems: [{ index: 1, isViewable: true }] }));
  expect(Image.prefetch).not.toHaveBeenCalled();
});

test('focus, app background, assistant, comments, and per-card covering overlays pause playback', () => {
  layout();
  geometry('one', 0);
  geometry('two', 500);
  expect(active()).toEqual(['one']);
  mockFocused = false;
  rerender();
  expect(active()).toEqual([]);
  mockFocused = true;
  rerender();
  expect(active()).toEqual(['one']);
  expect(mockRefetch).not.toHaveBeenCalled();
  Renderer.act(() => appStateListener('background'));
  expect(active()).toEqual([]);
  Renderer.act(() => appStateListener('active'));
  expect(active()).toEqual(['one']);
  mockComments = true;
  rerender();
  expect(active()).toEqual([]);
  mockComments = false;
  mockAssistant = true;
  rerender();
  expect(active()).toEqual([]);
  mockAssistant = false;
  rerender();
  expect(active()).toEqual(['one']);
  Renderer.act(() => card('one').props.onOverlayChange('share-one', true));
  expect(active()).toEqual([]);
  Renderer.act(() => card('one').props.onOverlayChange('share-one', false));
  expect(active()).toEqual(['one']);
});

function pressHeader(label: string) {
  const button = tree.root.findAll(node => node.props.accessibilityLabel === label && node.props.onPress)[0];
  Renderer.act(() => button.props.onPress());
}

test('reports sufficiently visible API posts independently of media playback', () => {
  mockPosts = [
    { ...post('text'), source: 'api', media: [] },
    { ...post('photo'), source: 'api', media: [{ type: 'image' }] },
    { ...post('video'), source: 'api' },
  ];
  rerender();
  rowLayout('text', 0, 200);
  rowLayout('photo', 200, 120, 160);
  rowLayout('video', 480, 150);
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith([]);

  layout();
  // Only 38dp of the video row is above the dock at this offset.
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['text', 'photo']);
  expect(active()).toEqual([]);
  scroll(150);
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['photo', 'video']);
  scroll(330);
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['video']);
  scroll(2000);
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith([]);
});

test('excludes owned and mock posts and clears a removed row', () => {
  const own = { ...post('own'), source: 'api', isOwn: true };
  const mock = { ...post('mock'), source: 'mock' };
  mockPosts = [own, mock, { ...post('other'), source: 'api' }];
  rerender();
  layout();
  rowLayout('own', 0, 120);
  rowLayout('mock', 120, 120);
  rowLayout('other', 240, 120);
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['other']);
  mockPosts = [own, mock];
  rerender();
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith([]);
});

test('reports tall rows relative to usable viewport and clears exposures when covered', () => {
  mockPosts = [{ ...post('tall'), source: 'api', media: [] }];
  rerender();
  layout();
  rowLayout('tall', 0, 2000);
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['tall']);

  pressHeader('Flash feed options');
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith([]);
  pressHeader('Flash feed options');
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['tall']);
  Renderer.act(() => card('tall').props.onOverlayChange('likes-tall', true));
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith([]);
  Renderer.act(() => card('tall').props.onOverlayChange('likes-tall', false));
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['tall']);
  mockRefetching = true;
  rerender();
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['tall']);
  mockRefetching = false;
  rerender();
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['tall']);
  Renderer.act(() => appStateListener('background'));
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith([]);
  Renderer.act(() => appStateListener('active'));
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['tall']);
  mockFocused = false;
  rerender();
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith([]);
});

test('navigates to a dedicated search screen and pauses Flash playback when covered', () => {
  layout();
  geometry('one', 0);
  geometry('two', 500);
  expect(active()).toEqual(['one']);
  pressHeader('Search Knock');
  expect(mockNavigate).toHaveBeenCalledWith('Search');
  expect(tree.root.findByType(StoryTray)).toBeDefined();
  mockFocused = false;
  rerender();
  expect(active()).toEqual([]);
  expect(cards().filter(n => n.props.preparationEnabled).map(n => n.props.post.id)).toEqual(['one']);
  mockFocused = true;
  rerender();
  expect(active()).toEqual(['one']);
  expect(tree.root.findByType(StoryTray)).toBeDefined();
});

test('shows notifications beside search and create, and keeps feed filters below the composer', () => {
  const bell = tree.root.findByType(NotificationBell);
  expect(bell.props.variant).toBe('plain');
  expect(bell.parent?.findAllByProps({ accessibilityLabel: 'Search Knock' }).length).toBeGreaterThan(0);
  expect(bell.parent?.findAllByProps({ accessibilityLabel: 'Create in Flash' }).length).toBeGreaterThan(0);
  const filters = tree.root.findByType(FilterPills);
  const composer = tree.root.findByType(FlashComposerBar);
  const headerChildren = composer.parent?.children ?? [];
  const composerIndex = headerChildren.indexOf(composer);
  const filterIndex = headerChildren.findIndex(child =>
    typeof child !== 'string' && child.findAllByType(FilterPills).length > 0,
  );
  expect(composerIndex).toBeGreaterThanOrEqual(0);
  expect(filterIndex).toBeGreaterThan(composerIndex);
  expect(filters.props.pills.map((pill: { label: string }) => pill.label)).toEqual(['For You', 'Following', 'Nearby']);
  expect(filters.props.activeId).toBe('forYou');
  Renderer.act(() => filters.props.onChange('nearby'));
  expect(tree.root.findByType(FilterPills).props.activeId).toBe('nearby');
});

test('keeps recommendations in Feed options and refreshes both Flash recommendation surfaces', async () => {
  const list = tree.root.findByType(FlatList);
  expect(tree.root.findAllByType(FollowSuggestionsSection)).toHaveLength(0);
  pressHeader('Flash feed options');
  expect(tree.root.findByType(FollowSuggestionsSection).props.surface).toBe('flash');
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Open Settings' })).toHaveLength(0);
  pressHeader('Create in Flash');
  const actions = tree.root.findByType('glass-dialog' as any).props.content.buttons;
  expect(actions.map((item: any) => item.text)).toEqual(['Post', 'Story', 'Cancel']);
  Renderer.act(() => actions[0].onPress());
  expect(mockNavigate).toHaveBeenCalledWith('FlashComposer');

  await Renderer.act(async () => { await list.props.onRefresh(); });
  expect(mockRefetch).toHaveBeenCalledTimes(1);
  expect(mockInvalidateQueries).toHaveBeenCalledWith({
    queryKey: ['follow-suggestions', 'flash'],
  });
  expect(mockInvalidateQueries).toHaveBeenCalledWith({
    queryKey: ['follow-suggestions', 'search'],
  });
});

test('shows a dismissible suggestion rail after the second For You post', () => {
  mockActiveProfile = { id: 'viewer', type: 'user' };
  rerender();
  const cell = tree.root.findAll(n => typeof n.type === 'function' && n.type.name === 'FeedCell' && n.props.index === 1)[0];
  const suggestions = cell.findByType(FollowSuggestionsSection);
  expect(suggestions.props.surface).toBe('flash');
  Renderer.act(() => suggestions.props.onHideSection());
  expect(tree.root.findAllByType(FollowSuggestionsSection)).toHaveLength(0);
  pressHeader('Flash feed options');
  expect(tree.root.findByType(FollowSuggestionsSection).props.surface).toBe('flash');
});

test('removed or reordered rows cannot inherit stale geometry during refresh', () => {
  layout();
  geometry('one', 0);
  geometry('two', 500);
  scroll(500);
  expect(active()).toEqual(['two']);
  mockPosts = [post('two')];
  rerender();
  expect(active()).toEqual([]);
  // Its new cell geometry is still outside the viewport until the list reports the new offset.
  geometry('two', 0);
  scroll(0);
  expect(active()).toEqual(['two']);
});

test('passive revalidation keeps the visible owner and rapid scrolling selects only one owner', () => {
  layout();
  geometry('one', 0);
  geometry('two', 500);
  mockRefetching = true;
  rerender();
  expect(active()).toEqual(['one']);
  expect(tree.root.findByType(FlatList).props.refreshing).toBe(false);
  mockRefetching = false;
  rerender();
  expect(active()).toEqual(['one']);
  mockPosts = [...mockPosts, post('three')];
  rerender();
  geometry('three', 1000);
  for (const [offset, owner] of [
    [1000, 'three'],
    [0, 'one'],
    [500, 'two'],
    [3000, null],
    [1000, 'three'],
  ] as const) {
    scroll(offset);
    expect(active()).toEqual(owner ? [owner] : []);
  }
  const staleMediaCallback = card('three').props.onMediaLayout;
  mockPosts = [post('one'), post('two')];
  rerender();
  Renderer.act(() => staleMediaCallback('three', { y: 100, height: 300 }));
  expect(active()).toEqual([]);
});

test('hosts likes outside the post row and blocks feed refresh until dismissal completes', async () => {
  layout();
  geometry('one', 0);
  const retainedList = tree.root.findByType(FlatList);
  const refresh = retainedList.props.onRefresh;
  const media = card('one');
  Renderer.act(() => media.props.onOpenLikes('one', 8));
  const sheet = tree.root.findByType(LikesAndViewsSheet);
  expect(retainedList.findAllByType(LikesAndViewsSheet)).toHaveLength(0);
  expect(sheet.props.likeCount).toBe(8);
  expect(retainedList.props.scrollEnabled).toBe(false);
  expect(retainedList.props.onRefresh).toEqual(expect.any(Function));
  await Renderer.act(async () => { await refresh(); });
  expect(mockRefetch).not.toHaveBeenCalled();
  Renderer.act(() => sheet.props.onClose());
  expect(tree.root.findByType(FlatList)).toBe(retainedList);
  expect(card('one')).toBe(media);
  expect(active()).toEqual(['one']);
  expect(retainedList.props.refreshing).toBe(false);
  expect(retainedList.props.onRefresh).toBeDefined();
  expect(mockRefetch).not.toHaveBeenCalled();
});

test('comments dismissal keeps the feed mounted and restores explicit refresh without fetching', async () => {
  layout();
  geometry('one', 0);
  const list = tree.root.findByType(FlatList);
  const refresh = list.props.onRefresh;
  mockComments = true;
  rerender();
  expect(list.props.onRefresh).toEqual(expect.any(Function));
  expect(list.props.scrollEnabled).toBe(false);
  await Renderer.act(async () => { await refresh(); });
  mockComments = false;
  rerender();
  expect(tree.root.findByType(FlatList)).toBe(list);
  expect(list.props.onRefresh).toBeDefined();
  expect(list.props.refreshing).toBe(false);
  expect(active()).toEqual(['one']);
  expect(mockRefetch).not.toHaveBeenCalled();
});

test('shows the refresh indicator and pauses playback while the user pulls to refresh', async () => {
  const list = () => tree.root.findByType(FlatList);
  let resolve!: () => void;
  mockRefetch.mockReturnValueOnce(new Promise<void>(done => { resolve = done; }));
  layout();
  geometry('one', 0);
  Renderer.act(() => { list().props.onRefresh(); });
  expect(list().props.refreshing).toBe(true);
  expect(active()).toEqual([]);
  await Renderer.act(async () => { resolve(); });
  expect(list().props.refreshing).toBe(false);
  expect(active()).toEqual(['one']);
});

test('keeps nearby videos warm in both directions and retains only the current surface under an overlay', () => {
  layout();
  geometry('one', 0);
  geometry('two', 500);
  expect(card('one').props.playbackActive).toBe(true);
  expect(card('two').props.preparationEnabled).toBe(true);
  scroll(500);
  expect(card('two').props.playbackActive).toBe(true);
  expect(card('one').props.preparationEnabled).toBe(true);
  scroll(0);
  mockComments = true;
  rerender();
  expect(cards().filter(n => n.props.preparationEnabled).map(n => n.props.post.id)).toEqual(['one']);
  expect(active()).toEqual([]);
  mockComments = false;
  rerender();
  scroll(3000);
  expect(
    cards().filter(n => n.props.preparationEnabled || n.props.playbackActive),
  ).toHaveLength(0);
});

test('bounds warm decoders to the current surface and two neighbors, and skips neighbors on weak networks', () => {
  mockPosts = [post('one'), post('two'), post('three'), post('four')];
  rerender();
  layout();
  mockPosts.slice(0, 3).forEach((item, index) => geometry(item.id, index * 450));
  scroll(450);
  expect(active()).toEqual(['two']);
  expect(cards().filter(n => n.props.preparationEnabled).map(n => n.props.post.id)).toEqual(['one', 'two', 'three']);
  mockPreloadAllowed = false;
  rerender();
  expect(cards().filter(n => n.props.preparationEnabled).map(n => n.props.post.id)).toEqual(['two']);
  expect(active()).toEqual(['two']);
});

test('opens the tapped video in feed order, skips photos, and restores inline playback on close', () => {
  mockPosts = [post('one'), { ...post('photo'), media: [{ id: 'photo', type: 'image', url: 'photo.jpg' }] }, { ...post('two'), source: 'api' }];
  rerender();
  layout();
  geometry('one', 0);
  expect(active()).toEqual(['one']);

  Renderer.act(() => card('two').props.onOpenVideo('two', 'two-video', 'handoff-1'));
  expect(mockNavigate).toHaveBeenLastCalledWith('FlashVideos', expect.objectContaining({
    reels: [expect.objectContaining({ id: 'one' }), expect.objectContaining({ id: 'two', activeFlashVideoId: 'two-video' })],
    initialIndex: 1,
    handoffId: 'handoff-1',
  }));
  mockFocused = false;
  rerender();
  expect(active()).toEqual([]);
  mockFocused = true;
  rerender();
  expect(active()).toEqual(['one']);
});

 test('shows scroll to top beyond a viewport, returns to the header, and hides near the top', () => {
  const buttons = () => tree.root.findAllByProps({ testID: 'flash-scroll-to-top' })
    .filter(node => node.type === ('icon-button' as any));
  const scrollToOffset = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
  layout(700);
  scroll(650);
  expect(buttons()).toHaveLength(0);
  scroll(800);
  expect(buttons()).toHaveLength(1);
  Renderer.act(() => buttons()[0].props.onPress());
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
  mockComments = true;
  rerender();
  expect(buttons()).toHaveLength(0);
  mockComments = false;
  scroll(0);
  expect(buttons()).toHaveLength(0);
});


test('opens Knock Live from the feature-gated Flash creation menu', () => {
  mockLiveEnabled = true;
  try {
    rerender();
    pressHeader('Create in Flash');
    const actions = tree.root.findByType('glass-dialog' as any).props.content.buttons;
    expect(actions.map((item: any) => item.text)).toEqual(['Post', 'Story', 'Live', 'Schedule Live', 'Cancel']);
    Renderer.act(() => actions.find((action: any) => action.text === 'Live').onPress());
    expect(mockNavigate).toHaveBeenCalledWith('LiveSetup');
  } finally { mockLiveEnabled = false; }
});


test('retains pull to refresh while a photo overlay is open and only refreshes after it closes', async () => {
  layout();
  geometry('one', 0);
  const list = tree.root.findByType(FlatList);
  const media = card('one');
  Renderer.act(() => media.props.onOverlayChange('one', true));
  // Presence must remain stable: removing onRefresh changes the native
  // refresh-control hierarchy and unmounts the row hosting PhotoViewer.
  expect(list.props.onRefresh).toEqual(expect.any(Function));
  expect(list.props.scrollEnabled).toBe(false);
  await Renderer.act(async () => { await list.props.onRefresh(); });
  expect(mockRefetch).not.toHaveBeenCalled();
  Renderer.act(() => media.props.onOverlayChange('one', false));
  expect(card('one')).toBe(media);
  expect(list.props.onRefresh).toEqual(expect.any(Function));
  expect(list.props.scrollEnabled).toBe(true);
  expect(mockRefetch).not.toHaveBeenCalled();
  await Renderer.act(async () => { await list.props.onRefresh(); });
  expect(mockRefetch).toHaveBeenCalledTimes(1);
});
