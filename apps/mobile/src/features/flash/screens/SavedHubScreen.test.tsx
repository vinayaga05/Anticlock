jest.mock('@/shared/api/config', () => ({ isApiEnabled: true }));
jest.mock('@/shared/api/clipSaves', () => ({ useSetClipSavedMutation: () => ({ mutate: mockRemove, isPending: false }), useSavedClipsQuery: () => ({ data: { pages: [{ items: mockClips }] }, refetch: mockRefetch }) }));
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Text, TextInput } from 'react-native';
import { FlatList } from '@/shared/components/ScrollToTop';
import { SavedHubScreen } from './SavedHubScreen';
import { DiscoveryMediaTile } from '../components/DiscoveryMediaTile';

jest.mock('@/shared/services/auth/authService', () => ({ readStoredSession: () => ({ user: { id: 'account' } }) }));

const mockNavigate = jest.fn(), mockRemove = jest.fn(), mockFetchNext = jest.fn(), mockRefetch = jest.fn();
const mockSaveProduct = jest.fn();
const mockSetOptions = jest.fn();
const mockUnsave = jest.fn();
let mockSaved: any[] = [];
const mockProductMutation = jest.fn();
let mockBusinesses: any;
let mockClips: any[] = [];
let mockProducts: { id: string; name: string; images: []; updatedAt: string }[] = [];
let mockRemoveError: Error | null;
const providerId = 'ed3b2a59-3ab7-49bd-b557-d74294a01ed4';
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate, setOptions: mockSetOptions }) }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/ScreenContainer', () => ({ ScreenContainer: ({ children }: any) => children }));
jest.mock('@/shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('@/shared/components/EmptyState', () => ({ EmptyState: ({ title, description }: any) => require('react').createElement(require('react-native').Text, {}, `${title} ${description}`) }));
jest.mock('@/shared/components/Button', () => ({ Button: ({ title, onPress, disabled, loading }: any) => require('react').createElement(require('react-native').Pressable, { accessibilityLabel: title, onPress, disabled: disabled || loading }, require('react').createElement(require('react-native').Text, {}, title)) }));
jest.mock('@/shared/services/engagementRepository', () => ({ useEngagementStore: (select: any) => select({ saved: mockSaved, unsaveContent: mockUnsave }) }));
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: { id: 'viewer-business', type: 'provider', name: 'Viewer' } }) }));
jest.mock('@/shared/api/exploreHooks', () => ({ useSavedExploreEventsQuery: () => ({ data: { events: [] }, refetch: mockRefetch }) }));
jest.mock('@/shared/api/shopHooks', () => ({
  useSavedProductsQuery: () => ({ data: { products: mockProducts }, refetch: mockRefetch }),
  useSaveProductMutation: (viewer: unknown) => mockProductMutation(viewer),
}));
jest.mock('@/shared/api/client', () => ({ apiRequest: jest.fn() }));
jest.mock('@tanstack/react-query', () => ({ useMutation: () => ({ mutate: jest.fn() }), useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock('@/features/business-profile/businessSavedHooks', () => ({
  useSavedBusinessesQuery: () => mockBusinesses,
  useUnsaveBusinessMutation: () => ({ mutate: mockRemove, error: mockRemoveError, isPending: false }),
}));

let renderer: ReactTestRenderer.ReactTestRenderer;
function render() { ReactTestRenderer.act(() => { renderer = ReactTestRenderer.create(<SavedHubScreen />); }); }
function text() { return renderer.root.findAllByType(Text).flatMap(node => [node.props.children].flat(Infinity)).filter(value => typeof value === 'string').join(' '); }
function actions(label: string) { return renderer.root.findAll(node => node.props.accessibilityLabel === label && node.props.onPress); }
function press(label: string) { const target = actions(label)[0]; expect(target).toBeDefined(); ReactTestRenderer.act(() => target.props.onPress()); }
beforeEach(() => {
  mockClips = [];
  mockSaved = [];
  mockSetOptions.mockClear();
  mockUnsave.mockClear();
  mockProducts = [];
  mockSaveProduct.mockReset();
  mockProductMutation.mockReset().mockReturnValue({ mutate: mockSaveProduct, isPending: false });
  mockNavigate.mockReset(); mockRemove.mockReset(); mockFetchNext.mockReset(); mockRefetch.mockReset(); mockRemoveError = null;
  mockBusinesses = { data: { pages: [{ businesses: [{ id: providerId, name: 'Saved studio', categoryLabel: 'Yoga', city: 'Chennai', area: 'Adyar', avatarUrl: null, coverUrl: 'https://example.test/cover.png', savedAt: '2026-11-14T00:00:00Z' }] }] }, hasNextPage: false, isFetching: false, fetchNextPage: mockFetchNext, refetch: mockRefetch };
});
afterEach(() => { ReactTestRenderer.act(() => renderer.unmount()); });

test('saved businesses appear in All and the Businesses bucket and open their dedicated storefront', () => {
  render(); expect(text()).toContain('Saved studio'); press('Businesses');
  expect(text()).toContain('Yoga · Adyar, Chennai');
  press('Saved studio');
  expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', { providerId });
});
test('business Remove sends an unsave request and exposes retryable failures', () => {
  mockRemoveError = new Error('Offline'); render(); press('Manage'); press('Remove Saved studio');
  expect(mockRemove).toHaveBeenCalledWith(providerId); expect(text()).toContain('Try Remove again');
});
test('business pagination uses the server page state and does not cancel an active refresh', () => {
  mockBusinesses.hasNextPage = true; render(); press('More saved businesses'); expect(mockFetchNext).toHaveBeenCalledWith({ cancelRefetch: false });
  mockFetchNext.mockClear(); mockBusinesses = { ...mockBusinesses, isFetching: true };
  ReactTestRenderer.act(() => renderer.update(<SavedHubScreen />));
  expect(actions('More saved businesses')[0].props.disabled).toBe(true); press('More saved businesses'); expect(mockFetchNext).not.toHaveBeenCalled();
});
test('business list failures have an explicit retry and the empty state explains saving', () => {
  mockBusinesses = { ...mockBusinesses, data: undefined, isError: true, error: new Error('Offline') }; render(); press('Businesses'); press('Retry saved businesses'); expect(mockRefetch).toHaveBeenCalled();
  expect(text()).toContain('Pull down to retry');
  mockBusinesses = { ...mockBusinesses, isError: false, error: null }; ReactTestRenderer.act(() => renderer.update(<SavedHubScreen />));
  expect(text()).toContain('Save an approved business from its profile');
});

test('removing a saved product uses the same viewer and desired state as product detail', () => {
  mockProducts = [{ id: 'product-1', name: 'Saved mug', images: [], updatedAt: '2026-11-14T00:00:00Z' }];
  render();
  press('Products');
  press('Manage');
  press('Remove Saved mug');
  expect(mockProductMutation).toHaveBeenCalledWith({ id: 'viewer-business', type: 'business' });
  expect(mockSaveProduct).toHaveBeenCalledWith({ id: 'product-1', saved: false });
});


test('server saved Clips are ordered newest first and open the selected clip', () => {
  mockClips = [
    { id: 'clip-older', caption: 'Earlier clip', savedAt: '2026-11-12T00:00:00Z', publisher: { displayName: 'Person' } },
    { id: 'clip-newer', caption: 'Latest clip', savedAt: '2026-11-16T00:00:00Z', publisher: { displayName: 'Business' } },
  ];
  render(); press('Clips');
  const tiles = renderer.root.findAllByType(DiscoveryMediaTile);
  expect(tiles.map(tile => tile.props.title)).toEqual(['Latest clip', 'Earlier clip']);
  press('Latest clip');
  expect(mockNavigate).toHaveBeenCalledWith('SharedClip', { clipId: 'clip-newer', viewer: { id: 'viewer-business', type: 'business' }, backLabel: 'Back to Saved' });
  press('Manage');
  press('Remove Latest clip');
  expect(mockRemove).toHaveBeenCalledWith({ id: 'clip-newer', saved: false, previousSaved: true });
});


function toggleSearch() {
  const options = mockSetOptions.mock.calls[mockSetOptions.mock.calls.length - 1][0];
  ReactTestRenderer.act(() => options.headerRight().props.onPress());
}

test('Saved searches loaded titles and subtitles and closing search restores the grid', () => {
  mockClips = [{ id: 'clip-1', caption: 'Holiday', savedAt: '2026-11-18T00:00:00Z', publisher: { displayName: 'Alex' } }];
  render();
  expect(renderer.root.findByType(FlatList).props.numColumns).toBe(3);
  toggleSearch();
  const search = () => renderer.root.findByType(TextInput);
  ReactTestRenderer.act(() => search().props.onChangeText('  yoga '));
  expect(renderer.root.findAllByType(DiscoveryMediaTile).map(tile => tile.props.title)).toEqual(['Saved studio']);
  ReactTestRenderer.act(() => search().props.onChangeText('HOLIDAY'));
  expect(renderer.root.findAllByType(DiscoveryMediaTile).map(tile => tile.props.title)).toEqual(['Holiday']);
  ReactTestRenderer.act(() => search().props.onChangeText('not saved'));
  expect(text()).toContain('No saved matches');
  toggleSearch();
  expect(renderer.root.findAllByType(TextInput)).toHaveLength(0);
  expect(renderer.root.findAllByType(DiscoveryMediaTile)).toHaveLength(2);
});

test('Manage reveals removal actions and Done hides them without changing Saved navigation', () => {
  render();
  expect(actions('Remove Saved studio')).toHaveLength(0);
  press('Manage');
  expect(actions('Remove Saved studio').length).toBeGreaterThan(0);
  press('Done managing');
  expect(actions('Remove Saved studio')).toHaveLength(0);
  press('Saved studio');
  expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', { providerId });
});

test('local saved Flash opens the selected post and pull to refresh remains available', () => {
  mockSaved = [{ id: 'saved-flash', refId: 'post-1', kind: 'flash', title: 'A saved post', savedAt: '2026-11-20T00:00:00Z' }];
  render();
  press('A saved post');
  expect(mockNavigate).toHaveBeenCalledWith('SharedFlashPost', { postId: 'post-1', viewer: { id: 'viewer-business', type: 'business' } });
  ReactTestRenderer.act(() => renderer.root.findByType(FlatList).props.onRefresh!());
  expect(mockRefetch).toHaveBeenCalledTimes(4);
});
