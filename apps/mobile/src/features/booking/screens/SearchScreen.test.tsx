import React from 'react';
import Renderer from 'react-test-renderer';
import { ActivityIndicator, FlatList, Text, TextInput } from 'react-native';
import { DiscoveryMediaTile } from '@/features/flash/components/DiscoveryMediaTile';
import { FilterPills } from '@/shared/components/FilterPills';
import { SearchScreen } from './SearchScreen';

const mockNavigation = { navigate: jest.fn() };
const mockPosts = jest.fn();
const mockProfiles = jest.fn();
const mockProviders = jest.fn();
const mockCommerce = jest.fn();
const mockRetry = jest.fn();
let mockClipResults: Record<string, any>;
let mockFlashResults: Record<string, any>;

jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }));
jest.mock('react-native-safe-area-context', () => require('@/test/componentMocks').safeAreaModule);
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('@/shared/components/FilterPills', () => ({
  FilterPills: ({ pills, onChange }: any) => pills.map((pill: any) => require('react').createElement(require('react-native').Pressable, {
    key: pill.id, accessibilityLabel: pill.label, onPress: () => onChange(pill.id),
  }, require('react').createElement(require('react-native').Text, {}, pill.label))),
}));
jest.mock('@/shared/components/Button', () => ({
  Button: ({ title, onPress, disabled, loading }: any) => require('react').createElement(require('react-native').Pressable, {
    accessibilityLabel: title, onPress, disabled: disabled || loading,
  }, require('react').createElement(require('react-native').Text, {}, title)),
}));
jest.mock('@/shared/components/EmptyState', () => ({
  EmptyState: ({ title, description }: any) => require('react').createElement(require('react-native').Text, {}, `${title} ${description}`),
}));
jest.mock('@/features/flash/components/DiscoveryMediaTile', () => ({
  DiscoveryMediaTile: ({ title, onPress }: any) => require('react').createElement(require('react-native').Pressable, {
    accessibilityLabel: title, onPress,
  }, require('react').createElement(require('react-native').Text, {}, title)),
}));
jest.mock('@/features/flash/useDiscoverySearch', () => ({
  commerceSections: ['products', 'events', 'courses'],
  useDiscoveryPosts: (...args: any[]) => mockPosts(...args),
  useDiscoveryCommerce: (...args: any[]) => mockCommerce(...args),
}));
jest.mock('@/shared/api/profileSearch', () => ({ useProfileSearch: (...args: any[]) => mockProfiles(...args) }));
jest.mock('@/shared/api/marketplaceHooks', () => ({ useMarketplaceProvidersQuery: (...args: any[]) => mockProviders(...args) }));
jest.mock('@/shared/api/hooks', () => ({
  useServiceTreesQuery: () => ({ data: [], isLoading: false, isError: false, refetch: mockRetry }),
  useServiceCategoriesQuery: () => ({ data: [], isLoading: false, isError: false, refetch: mockRetry }),
}));
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: { id: 'viewer', type: 'user' } }) }));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));
jest.mock('@/shared/services/auth/authService', () => ({ readStoredSession: () => ({ user: { id: 'account' } }) }));
jest.mock('@/shared/navigation/businessNavigation', () => ({ navigateToProfile: jest.fn(), navigateToProvider: jest.fn() }));

const viewer = { id: 'viewer', type: 'personal' };
const clip = { id: 'clip-1', format: 'clip', caption: 'Corner markers', viewCount: 1234, media: [{ kind: 'video', posterUrl: 'https://example.test/clip.jpg' }] };
const flash = { id: 'post-1', format: 'flash', caption: 'A landscape', media: [{ kind: 'image', url: 'https://example.test/post.jpg' }] };
const empty = () => ({ isLoading: false, isError: false, refetch: mockRetry });
const page = (items: any[]) => ({ ...empty(), data: { pages: [{ items }] }, hasNextPage: false, isFetching: false });
let tree: Renderer.ReactTestRenderer;
function render() { Renderer.act(() => { tree = Renderer.create(<SearchScreen />); }); }
function field() { return tree.root.findByType(TextInput); }
function type(value: string) { Renderer.act(() => field().props.onChangeText(value)); }
function settle() { Renderer.act(() => jest.advanceTimersByTime(250)); }
function press(label: string) {
  const target = tree.root.findAll(node => node.props.accessibilityLabel === label && node.props.onPress)[0];
  expect(target).toBeDefined();
  Renderer.act(() => target!.props.onPress());
}
function titles() { return tree.root.findAllByType(DiscoveryMediaTile).map(tile => tile.props.title); }
function text() { return tree.root.findAllByType(Text).flatMap(node => [node.props.children].flat(Infinity)).filter(value => typeof value === 'string').join(' '); }

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockClipResults = { '': page([clip]), markers: page([clip]) };
  mockFlashResults = { landscape: page([flash]) };
  mockPosts.mockImplementation((format, term) => (format === 'clip' ? mockClipResults[term] : mockFlashResults[term]) ?? page([]));
  mockProfiles.mockReturnValue({ ...empty(), data: { items: [] } });
  mockProviders.mockReturnValue({ ...empty(), data: [] });
  mockCommerce.mockReturnValue([empty(), empty(), empty()]);
});
afterEach(() => {
  Renderer.act(() => tree?.unmount());
  jest.useRealTimers();
});

test('discovery opens the chosen Clip with viewer identity and exposes Saved', () => {
  render();
  expect(titles()).toEqual(['Corner markers']);
  const tile = tree.root.findByType(DiscoveryMediaTile);
  expect(tile.props.imageUrl).toBe('https://example.test/clip.jpg');
  expect(tile.props.viewCount).toBe(1234);
  press('Corner markers');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('SearchVideos', { postId: 'clip-1', format: 'clip', term: '', viewer });
  press('Open Saved');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('SavedHub');
});

test('Flash search opens the selected image post rather than the general feed', () => {
  render();
  type('landscape');
  settle();
  press('A landscape');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('SharedFlashPost', { postId: 'post-1', viewer, flashOrigin: 'search' });
});

test('clearing search restores discovery and resets the selected filter', () => {
  render();
  type('markers');
  settle();
  press('People');
  expect(tree.root.findByType(FilterPills).props.activeId).toBe('people');
  press('Clear search');
  expect(field().props.value).toBe('');
  expect(tree.root.findAllByType(FilterPills)).toHaveLength(0);
  expect(titles()).toEqual(['Corner markers']);
  type('markers');
  expect(tree.root.findByType(FilterPills).props.activeId).toBe('all');
});

test('debounce hides cached results from the previous term until the current term is ready', () => {
  render();
  type('markers');
  expect(titles()).toHaveLength(0);
  expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1);
  settle();
  expect(titles()).toEqual(['Corner markers']);
  type('different');
  expect(titles()).toHaveLength(0);
  expect(text()).not.toContain('No matches');
  settle();
  expect(text()).toContain('No matches');
});

test('People filtering disables media and provider queries while preserving the current term', () => {
  render();
  type('markers');
  settle();
  press('People');
  expect(mockPosts).toHaveBeenCalledWith('clip', 'markers', viewer, false);
  expect(mockPosts).toHaveBeenCalledWith('flash', 'markers', viewer, false);
  expect(mockProviders).toHaveBeenLastCalledWith({ q: 'markers', limit: 12 }, { enabled: false });
  expect(mockProfiles).toHaveBeenLastCalledWith('markers', viewer, { enabled: true });
  expect(mockCommerce).toHaveBeenLastCalledWith('markers', viewer, true, 'people');
  expect(titles()).toHaveLength(0);
});

test('search failures retain retry and never claim that there are no matches', () => {
  mockClipResults.broken = { ...page([]), isError: true };
  render();
  type('broken');
  settle();
  expect(text()).toContain('Retry Clips');
  expect(text()).not.toContain('No matches');
  press('Retry Clips');
  expect(mockRetry).toHaveBeenCalledTimes(1);
});


test('commerce sections display paged items and keep More disabled during an active request', () => {
  const fetchNextPage = jest.fn();
  const result = { ...page([{ id: 'course-1', title: 'Yoga basics' }]), hasNextPage: true, fetchNextPage };
  mockCommerce.mockReturnValue([empty(), empty(), result]);
  render();
  type('yoga');
  settle();
  press('Yoga basics');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('CourseDetail', { courseId: 'course-1' });
  press('More courses');
  expect(fetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
  fetchNextPage.mockClear();
  result.isFetching = true;
  Renderer.act(() => tree.update(<SearchScreen />));
  const more = tree.root.findAll(node => node.props.accessibilityLabel === 'More courses' && node.props.onPress)[0];
  expect(more.props.disabled).toBe(true);
  press('More courses');
  expect(fetchNextPage).not.toHaveBeenCalled();
});


test('discovery pages near the bottom, appends tiles and prevents overlapping page requests', async () => {
  let finish!: () => void;
  const fetchNextPage = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  mockClipResults[''] = { ...page([clip]), hasNextPage: true, fetchNextPage };
  render();
  expect(text()).not.toContain('Load more videos');
  const list = () => tree.root.findByType(FlatList);
  Renderer.act(() => { list().props.onEndReached(); list().props.onEndReached(); });
  expect(fetchNextPage).toHaveBeenCalledTimes(1);
  expect(fetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
  await Renderer.act(async () => { finish(); await Promise.resolve(); });
  mockClipResults[''] = { ...mockClipResults[''], data: { pages: [{ items: [clip] }, { items: [clip, { ...clip, id: 'clip-2', caption: 'Next video' }] }] }, hasNextPage: false };
  Renderer.act(() => tree.update(<SearchScreen />));
  expect(titles()).toEqual(['Corner markers', 'Next video']);
  Renderer.act(() => list().props.onEndReached());
  expect(fetchNextPage).toHaveBeenCalledTimes(1);
});

test('scrolling retries pagination after an empty page leaves the grid at the same height', async () => {
  const fetchNextPage = jest.fn().mockResolvedValue(undefined);
  mockClipResults[''] = { ...page([clip]), hasNextPage: true, fetchNextPage };
  render();

  const scroll = (y: number) => tree.root.findByType(FlatList).props.onScroll({
    nativeEvent: { contentOffset: { y }, contentSize: { height: 1500 }, layoutMeasurement: { height: 500 } },
  });
  Renderer.act(() => scroll(500));
  expect(fetchNextPage).not.toHaveBeenCalled();
  await Renderer.act(async () => { scroll(800); });
  expect(fetchNextPage).toHaveBeenCalledTimes(1);

  mockClipResults[''].data = { pages: [{ items: [clip] }, { items: [], nextCursor: 'third-page' }] };
  await Renderer.act(async () => tree.update(<SearchScreen />));
  expect(fetchNextPage).toHaveBeenCalledTimes(2);
  expect(titles()).toEqual(['Corner markers']);
});

test('a failed next page keeps loaded videos and retries only the next batch', () => {
  const fetchNextPage = jest.fn().mockResolvedValue(undefined);
  mockClipResults[''] = { ...page([clip]), hasNextPage: true, isError: true, isFetchNextPageError: true, fetchNextPage };
  render();
  expect(titles()).toEqual(['Corner markers']);
  expect(fetchNextPage).not.toHaveBeenCalled();
  Renderer.act(() => tree.root.findByType(FlatList).props.onEndReached());
  expect(fetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
  expect(mockRetry).not.toHaveBeenCalled();
});

test('paging respects active filters, fetch state and errors and shows an inline loading indicator', () => {
  const fetchNextPage = jest.fn();
  mockClipResults[''] = { ...page([clip]), hasNextPage: true, fetchNextPage, isFetching: true, isFetchingNextPage: true };
  render();
  expect(tree.root.findByType(ActivityIndicator).props.accessibilityLabel).toBe('Loading more videos');
  Renderer.act(() => tree.root.findByType(FlatList).props.onEndReached());
  expect(fetchNextPage).not.toHaveBeenCalled();
  mockClipResults[''] = { ...mockClipResults[''], isFetching: false, isFetchingNextPage: false, isError: true };
  Renderer.act(() => tree.update(<SearchScreen />));
  Renderer.act(() => tree.root.findByType(FlatList).props.onEndReached());
  expect(fetchNextPage).not.toHaveBeenCalled();
  type('markers'); settle(); press('People');
  Renderer.act(() => tree.root.findByType(FlatList).props.onEndReached());
  expect(fetchNextPage).not.toHaveBeenCalled();
});


test('Flash videos in Search open the common viewer directly and retain the search input', () => {
  const video = { ...flash, caption: 'A video result', createdAt: '2026-12-06T00:00:00Z',
    publisher: { id: 'publisher', type: 'business', displayName: 'Studio' },
    media: [{ id: 'video-1', kind: 'video', url: 'https://example.test/movie.mp4' }] };
  mockFlashResults.landscape = page([video]);
  render(); type('landscape'); settle();
  press('A video result');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('SearchVideos', expect.objectContaining({
    format: 'flash', postId: 'post-1', term: 'landscape', viewer,
  }));
  expect(field().props.value).toBe('landscape');
  expect(mockNavigation.navigate).not.toHaveBeenCalledWith('SharedFlashPost', expect.anything());
});
