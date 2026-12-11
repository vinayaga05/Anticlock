jest.mock('../components/NewsPanel', () => ({ NewsPanel: () => { const { Text } = require('react-native'); return <Text>No news yet</Text>; } }));
jest.mock('@/features/assistant/search/useGenieScreen', () => ({ useGenieScreen: () => undefined }));
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { StyleSheet, Text, TextInput } from 'react-native';
import { CommunitiesScreen } from './CommunitiesScreen';

jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/ScreenContainer', () => ({ ScreenContainer: ({ children }: any) => children }));
jest.mock('@/shared/components/AppHeader', () => ({ AppHeader: ({ onBack }: any) => {
  const { Pressable } = require('react-native');
  return onBack ? <Pressable accessibilityLabel="Back to Explore" onPress={onBack} /> : null;
} }));
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => ({ PressableScale: ({ children, ...props }: any) => { const { Pressable } = require('react-native'); return <Pressable {...props}>{children}</Pressable>; } }));
jest.mock('@/shared/components/Button', () => ({ Button: (props: any) => { const { Pressable } = require('react-native'); return <Pressable {...props} />; } }));
jest.mock('@/shared/components/SectionHeader', () => ({ SectionHeader: ({ title }: any) => { const { Text } = require('react-native'); return <Text>{title}</Text>; } }));
jest.mock('@/features/community/components/ExploreCards', () => {
  const { Pressable, Text } = require('react-native');
  const card = (kind: string) => ({ item, onPress }: any) => <Pressable testID={`${kind}-${item.id}`} onPress={onPress}><Text>{item.title}</Text></Pressable>;
  return { ExploreEventCard: card('event'), ExploreProductCard: card('product') };
});
jest.mock('@/features/shop/components/ShopProductCard', () => ({ ShopProductCard: ({ product, onPress }: any) => { const { Pressable, Text } = require('react-native'); return <Pressable testID={`product-${product.id}`} onPress={onPress}><Text>{product.name}</Text></Pressable>; } }));
jest.mock('@/features/community/components/ClubChallengeCards', () => ({ ChallengeCard: () => null, DiscoverTeamCard: () => null, TeamCard: () => null }));
jest.mock('@/features/community/components/ComplaintsPanel', () => ({ ComplaintsPanel: () => { const { Text } = require('react-native'); return <Text>Shared complaints panel</Text>; } }));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }), useRoute: () => ({ params: undefined }) }));
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: { id: 'user-1', type: 'user', name: 'Person' } }) }));
jest.mock('@/shared/data/community', () => ({
  useCommunityStore: (selector: any) => selector({ getMyTeams: () => [], getDiscoverTeams: () => [], joinTeam: jest.fn(), isMember: jest.fn(), joinRequests: [], challenges: [], getEligibleTeamsForChallenge: () => [] }),
  SPORT_TAGS: [], CURRENT_USER_ID: 'user-1',
}));
let mockEventQuery: any; let mockProductQuery: any; let mockMyProducts: any[];
jest.mock('@/shared/api/exploreHooks', () => ({ useExploreEventsQuery: () => mockEventQuery, useMyExploreEventsQuery: () => ({ data: { events: [] } }) }));
jest.mock('@/shared/api/shopHooks', () => ({ useProductCategoriesQuery: () => ({ data: [] }), useExploreProductsQuery: () => mockProductQuery, useMyProductsQuery: () => ({ data: { products: mockMyProducts } }) }));
function render() { let renderer!: ReactTestRenderer.ReactTestRenderer; ReactTestRenderer.act(() => { renderer = ReactTestRenderer.create(<CommunitiesScreen />); }); return renderer; }
function action(renderer: ReactTestRenderer.ReactTestRenderer, label: string) { return renderer.root.findAll(node => node.props.accessibilityLabel === label && node.props.onPress)[0]; }
beforeEach(() => {
  mockNavigate.mockReset(); mockEventQuery = { data: { events: [] }, isLoading: false, error: null, refetch: jest.fn() }; mockProductQuery = { data: { products: [] }, isLoading: false, error: null, refetch: jest.fn() };
  mockMyProducts = [];
});

test.each(['empty', 'loading', 'error', 'search'])('Events heading create action remains available in %s state without a bottom FAB', state => {
  mockEventQuery.isLoading = state === 'loading'; mockEventQuery.error = state === 'error' ? new Error('offline') : null;
  const renderer = render();
  if (state === 'search') ReactTestRenderer.act(() => renderer.root.findByType(TextInput).props.onChangeText('no results'));
  const create = action(renderer, 'Create event');
  expect(StyleSheet.flatten(create.props.style)).toEqual(expect.objectContaining({ width: 44, height: 44 }));
  expect(renderer.root.findAllByType(Text).some(node => node.props.children === 'Events')).toBe(true);
  expect(action(renderer, 'Create event or product')).toBeUndefined();
  ReactTestRenderer.act(() => create.props.onPress()); expect(mockNavigate).toHaveBeenCalledWith('CreateExploreEvent');
  expect(renderer.root.findAll(node => node.props.title === 'Create used product' && node.props.onPress)).toHaveLength(0);
  ReactTestRenderer.act(() => renderer.unmount());
});

test('Complaints opens inside Explore and remains selected when returning from Used products', () => {
  const renderer = render();
  ReactTestRenderer.act(() => action(renderer, 'Complaints').props.onPress());
  expect(renderer.root.findAllByType(Text).some(node => node.props.children === 'Shared complaints panel')).toBe(true);
  expect(action(renderer, 'Create event')).toBeUndefined();
  expect(action(renderer, 'Explore').props.accessibilityState.selected).toBe(true);
  ReactTestRenderer.act(() => action(renderer, 'Used products').props.onPress());
  expect(action(renderer, 'Complaints')).toBeUndefined();
  expect(renderer.root.findAllByType(Text).some(node => node.props.children === 'Shared complaints panel')).toBe(false);
  ReactTestRenderer.act(() => action(renderer, 'Explore').props.onPress());
  expect(renderer.root.findAllByType(Text).some(node => node.props.children === 'Shared complaints panel')).toBe(true);
  ReactTestRenderer.act(() => renderer.unmount());
});

test('Used products is a top tab with its own catalog, creation and product detail navigation', () => {
  mockEventQuery.data.events = [{ id: 'event-1', title: 'Community meetup', createdAt: new Date().toISOString(), startsAt: '2026-12-01T10:00:00Z', media: [], publisher: { displayName: 'Organiser' }, price: 0, reviewStatus: 'approved' }];
  mockProductQuery.data.products = [{ id: 'product-1', name: 'Exercise bike', images: [], price: 12_000, reviewStatus: 'approved' }];
  const renderer = render();
  ReactTestRenderer.act(() => action(renderer, 'Used products').props.onPress());
  expect(action(renderer, 'Used products').props.accessibilityState.selected).toBe(true);
  expect(action(renderer, 'All')).toBeUndefined();
  const create = action(renderer, 'Create used product');
  ReactTestRenderer.act(() => create.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('CreateExploreProduct');
  expect(renderer.root.findAll(node => node.props.testID === 'event-event-1')).toHaveLength(0);
  const product = renderer.root.findAll(node => node.props.testID === 'product-product-1' && node.props.onPress)[0];
  ReactTestRenderer.act(() => product.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('ProductDetail', { productId: 'product-1' });
  ReactTestRenderer.act(() => renderer.unmount());
});

test('opens the listing management screen for an approved product under Your listings', () => {
  mockMyProducts = [{ id: 'my-product', name: 'Exercise bike', images: [], price: 12000, reviewStatus: 'approved' }];
  const renderer = render();
  ReactTestRenderer.act(() => action(renderer, 'Used products').props.onPress());
  const listing = renderer.root.findAll(node => node.props.testID === 'product-my-product' && node.props.onPress)[0];
  ReactTestRenderer.act(() => listing.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('ExploreSubmissionDetail', { kind: 'product', itemId: 'my-product' });
  ReactTestRenderer.act(() => renderer.unmount());
});

test.each(['loading', 'error', 'search'])('News has its own empty state during %s and does not show listing actions or content', state => {
  mockEventQuery.isLoading = mockProductQuery.isLoading = state === 'loading';
  mockEventQuery.error = mockProductQuery.error = state === 'error' ? new Error('offline') : null;
  const renderer = render();
  if (state === 'search') ReactTestRenderer.act(() => renderer.root.findByType(TextInput).props.onChangeText('bike'));
  ReactTestRenderer.act(() => action(renderer, 'News').props.onPress());
  const labels = renderer.root.findAllByType(Text).map(node => node.props.children);
  expect(labels).toContain('No news yet');
  ReactTestRenderer.act(() => action(renderer, 'Add News').props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('CreateNews');
  expect(labels).not.toContain('Loading Explore…');
  expect(labels).not.toContain('Could not load Explore.');
  expect(labels).not.toContain('Your submissions');
  expect(action(renderer, 'Create event')).toBeUndefined();
  expect(action(renderer, 'Following')).toBeUndefined();
  expect(renderer.root.findAll(node => node.props.title === 'Create used product')).toHaveLength(0);
  expect(renderer.root.findAllByType(TextInput)).toHaveLength(0);
  ReactTestRenderer.act(() => action(renderer, 'All').props.onPress());
  expect(renderer.root.findByType(TextInput).props.value).toBe(state === 'search' ? 'bike' : '');
  expect(action(renderer, 'Create event')).toBeDefined();
  ReactTestRenderer.act(() => renderer.unmount());
});

test.each(['loading', 'error'])('Used products is not blocked by an inactive Events %s state', state => {
  mockEventQuery.isLoading = state === 'loading';
  mockEventQuery.error = state === 'error' ? new Error('offline') : null;
  mockProductQuery.data.products = [{ id: 'product-1', name: 'Exercise bike', images: [], price: 12_000, reviewStatus: 'approved' }];
  const renderer = render();
  ReactTestRenderer.act(() => action(renderer, 'Used products').props.onPress());
  expect(renderer.root.findAllByType(Text).some(node => node.props.children === 'Exercise bike')).toBe(true);
  expect(action(renderer, 'Create event')).toBeUndefined();
  ReactTestRenderer.act(() => renderer.unmount());
});

test('Used products uses the Shop grid and sorts paise prices without losing decimal amounts', () => {
  mockProductQuery.data.products = [
    { id: 'expensive', name: 'Bike', images: [], price: 120099, reviewStatus: 'approved' },
    { id: 'affordable', name: 'Helmet', images: [], price: 49950, reviewStatus: 'approved' },
  ];
  const renderer = render();
  ReactTestRenderer.act(() => action(renderer, 'Used products').props.onPress());
  expect(renderer.root.findAll(node => node.props.testID === 'nexus-used-marketplace').length).toBeGreaterThan(0);
  ReactTestRenderer.act(() => action(renderer, 'Sort used products: recent').props.onPress());
  const cards = renderer.root.findAll(node => typeof node.type === 'function' && node.props.product);
  expect(cards.map(node => node.props.product.id)).toEqual(['affordable', 'expensive']);
  expect(cards[0].props.product.price).toBe(499.5);
  expect(action(renderer, 'Create used product')).toBeDefined();
  ReactTestRenderer.act(() => renderer.unmount());
});


test('Used products back returns to the selected Explore filter and clears product search', () => {
  const renderer = render();
  ReactTestRenderer.act(() => action(renderer, 'Complaints').props.onPress());
  ReactTestRenderer.act(() => action(renderer, 'Used products').props.onPress());
  ReactTestRenderer.act(() => renderer.root.findByType(TextInput).props.onChangeText('bike'));
  ReactTestRenderer.act(() => action(renderer, 'Back to Explore').props.onPress());
  expect(action(renderer, 'Explore').props.accessibilityState.selected).toBe(true);
  expect(renderer.root.findAllByType(Text).some(node => node.props.children === 'Shared complaints panel')).toBe(true);
  expect(action(renderer, 'Back to Explore')).toBeUndefined();
  ReactTestRenderer.act(() => action(renderer, 'Used products').props.onPress());
  expect(renderer.root.findByType(TextInput).props.value).toBe('');
  ReactTestRenderer.act(() => renderer.unmount());
});

test('Nexus keeps Events and Used products searches separate when switching tabs', () => {
  const renderer = render();
  ReactTestRenderer.act(() => action(renderer, 'Events').props.onPress());
  ReactTestRenderer.act(() => action(renderer, 'Free').props.onPress());
  ReactTestRenderer.act(() => renderer.root.findByType(TextInput).props.onChangeText('meetup'));
  ReactTestRenderer.act(() => action(renderer, 'Used products').props.onPress());
  expect(renderer.root.findByType(TextInput).props.value).toBe('');
  ReactTestRenderer.act(() => renderer.root.findByType(TextInput).props.onChangeText('bike'));
  ReactTestRenderer.act(() => action(renderer, 'Explore').props.onPress());
  expect(action(renderer, 'Events').props.accessibilityState.selected).toBe(true);
  expect(action(renderer, 'Free').props.accessibilityState.selected).toBe(true);
  expect(renderer.root.findByType(TextInput).props.value).toBe('meetup');
  ReactTestRenderer.act(() => action(renderer, 'Used products').props.onPress());
  expect(renderer.root.findByType(TextInput).props.value).toBe('bike');
  ReactTestRenderer.act(() => renderer.unmount());
});


test('hides events at 30 days from posting even when the feed is still open', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-03T10:00:00.000Z'));
  const event = {
    title: 'Future meetup',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    startsAt: '2027-01-01T10:00:00.000Z',
    media: [],
    publisher: { displayName: 'Organiser' },
    price: 0,
    reviewStatus: 'approved',
  };
  mockEventQuery.data.events = [
    { ...event, id: 'public', requestedVisibility: 'public', approvedAt: '2026-11-03T10:00:01.000Z' },
    { ...event, id: 'follower', requestedVisibility: 'followers_only', submittedAt: '2026-11-03T10:00:00.000Z', approvedAt: '2026-11-04T10:00:00.000Z' },
  ];
  const renderer = render();
  try {
    expect(renderer.root.findAllByProps({ testID: 'event-public' }).length).toBeGreaterThan(0);
    expect(renderer.root.findAllByProps({ testID: 'event-follower' })).toHaveLength(0);
    ReactTestRenderer.act(() => jest.advanceTimersByTime(1_000));
    expect(renderer.root.findAllByProps({ testID: 'event-public' })).toHaveLength(0);
  } finally {
    ReactTestRenderer.act(() => renderer.unmount());
    jest.useRealTimers();
  }
});
