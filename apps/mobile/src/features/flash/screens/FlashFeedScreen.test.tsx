jest.mock('@/features/assistant/search/SearchFilterChips', () => ({ SearchFilterChips: () => null }));
import React from 'react';
import Renderer from 'react-test-renderer';
import { AppState, FlatList, View } from 'react-native';
import { FlashFeedScreen } from './FlashFeedScreen';
import { StoryTray } from '@/features/flash/components/StoryTray';
import { FlashComposerBar } from '@/features/flash/components/FlashComposerBar';
import { FilterPills } from '@/shared/components/FilterPills';
import { NotificationBell } from '@/shared/components/AppHeader';
import { FollowSuggestionsSection } from '@/features/profile/components/FollowSuggestionsSection';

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
let mockPosts: any[];
const mockHidden: string[] = [];
const mockUpsert = jest.fn();
const mockRefetch = jest.fn();
const mockNavigate = jest.fn();
const mockInvalidateQueries = jest.fn();
const mockReportVisiblePosts = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockFocused,
  useNavigation: () => ({ navigate: mockNavigate }),
  useFocusEffect: jest.fn(),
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
    data: undefined,
    refetch: mockRefetch,
    isRefetching: mockRefetching,
  }),
}));
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({ active: null }),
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
function rowLayout(id: string, y: number, height: number) {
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
          height,
          width: 400,
          x: 0,
        },
      },
    });
  });
}
function geometry(id: string, rowY: number, mediaY = 100, mediaHeight = 300) {
  rowLayout(id, rowY, mediaY + mediaHeight + 100);
  Renderer.act(() => {
    card(id).props.onMediaLayout(id, { y: mediaY, height: mediaHeight });
  });
}
beforeEach(() => {
  mockRefetch.mockClear();
  mockInvalidateQueries.mockClear();
  mockReportVisiblePosts.mockClear();
  mockRefetching = false;
  mockFocused = true;
  mockComments = false;
  mockAssistant = false;
  mockPosts = [post('one'), post('two')];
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
  rowLayout('photo', 200, 120);
  rowLayout('video', 480, 150);
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith([]);

  layout();
  // Only 38dp of the video row is above the dock at this offset.
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['text', 'photo']);
  expect(active()).toEqual([]);
  scroll(150);
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith(['photo', 'video']);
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
  expect(mockReportVisiblePosts).toHaveBeenLastCalledWith([]);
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
  pressHeader('Search people');
  expect(mockNavigate).toHaveBeenCalledWith('FlashProfileSearch');
  expect(tree.root.findByType(StoryTray)).toBeDefined();
  mockFocused = false;
  rerender();
  expect(active()).toEqual([]);
  expect(cards().filter(n => n.props.preparationEnabled)).toHaveLength(0);
  mockFocused = true;
  rerender();
  expect(active()).toEqual(['one']);
  expect(tree.root.findByType(StoryTray)).toBeDefined();
});

test('shows notifications beside search and create, and keeps feed filters below the composer', () => {
  const bell = tree.root.findByType(NotificationBell);
  expect(bell.props.variant).toBe('plain');
  expect(bell.parent?.findAllByProps({ accessibilityLabel: 'Search people' }).length).toBeGreaterThan(0);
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

test('keeps recommendations in Feed options and refreshes both Flash recommendation surfaces', () => {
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

  Renderer.act(() => list.props.onRefresh());
  expect(mockRefetch).toHaveBeenCalledTimes(1);
  expect(mockInvalidateQueries).toHaveBeenCalledWith({
    queryKey: ['follow-suggestions', 'flash'],
  });
  expect(mockInvalidateQueries).toHaveBeenCalledWith({
    queryKey: ['follow-suggestions', 'search'],
  });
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

test('refresh and rapid scroll across pagination never leave two owners or a hidden owner', () => {
  layout();
  geometry('one', 0);
  geometry('two', 500);
  mockRefetching = true;
  rerender();
  expect(active()).toEqual([]);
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

test('bounds silent preparation to the next nearby post and clears it for overlays and fast scroll', () => {
  layout();
  geometry('one', 0);
  geometry('two', 500);
  expect(card('one').props.playbackActive).toBe(true);
  expect(card('two').props.preparationEnabled).toBe(true);
  scroll(500);
  expect(card('two').props.playbackActive).toBe(true);
  expect(cards().filter(n => n.props.preparationEnabled)).toHaveLength(0);
  scroll(0);
  mockComments = true;
  rerender();
  expect(cards().filter(n => n.props.preparationEnabled)).toHaveLength(0);
  mockComments = false;
  rerender();
  scroll(3000);
  expect(
    cards().filter(n => n.props.preparationEnabled || n.props.playbackActive),
  ).toHaveLength(0);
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
