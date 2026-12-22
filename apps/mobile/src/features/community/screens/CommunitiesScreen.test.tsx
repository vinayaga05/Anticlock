jest.mock('../components/ChallengeSubmissions', () => ({ ChallengeSubmissions: () => null }));
jest.mock('../components/NexusFeed', () => ({ NexusFeed: ({ filter, events, search, header }: any) => {
  const { View, Text } = require('react-native');
  return <>{header}<View testID="nexus-feed" filter={filter} search={search}>{events.map((event: any) => <Text key={event.id} testID={`event-${event.id}`}>{event.title}</Text>)}</View></>;
} }));
jest.mock('@/features/assistant/search/useGenieScreen', () => ({ useGenieScreen: () => undefined }));
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { StyleSheet, Text, TextInput } from 'react-native';
import { CommunitiesScreen } from './CommunitiesScreen';

jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/navigation/CommentsBottomSheetHost', () => ({ CommentsBottomSheetHost: () => null }));
jest.mock('@/shared/components/ScreenContainer', () => ({ ScreenContainer: ({ children }: any) => children }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: any) => children }));
jest.mock('@/shared/components/AppHeader', () => ({ NotificationBell: () => null, AppHeader: ({ onBack, trailingAction }: any) => {
  const { Pressable } = require('react-native');
  return <>{onBack ? <Pressable accessibilityLabel="Back to Explore" onPress={onBack} /> : null}{trailingAction}</>;
} }));
jest.mock('@/shared/components/IconButton', () => ({ IconButton: (props: any) => { const { Pressable } = require('react-native'); return <Pressable {...props} />; } }));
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


test('Nexus exposes icon tabs and a single create entry', () => {
  const renderer = render();
  expect(action(renderer, 'Explore').props.accessibilityRole).toBe('tab');
  expect(action(renderer, 'Explore').props.accessibilityState.selected).toBe(true);
  ReactTestRenderer.act(() => action(renderer, 'Filter Nexus posts').props.onPress());
  ReactTestRenderer.act(() => action(renderer, 'News').props.onPress());
  expect(renderer.root.findByProps({ testID: 'nexus-feed' }).props.filter).toBe('news');
  ReactTestRenderer.act(() => action(renderer, 'Filter Nexus posts').props.onPress());
  ReactTestRenderer.act(() => action(renderer, 'Complaints').props.onPress());
  expect(renderer.root.findByProps({ testID: 'nexus-feed' }).props.filter).toBe('complaints');
  ReactTestRenderer.act(() => action(renderer, 'Create Nexus post').props.onPress());
  expect(renderer.root.findByProps({ title: 'Add News' })).toBeDefined();
  expect(renderer.root.findByProps({ title: 'Create Event' })).toBeDefined();
  ReactTestRenderer.act(() => renderer.root.findByProps({ title: 'Add Products' }).props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('CreateExploreProduct');
  ReactTestRenderer.act(() => renderer.unmount());
});


test('Sports contains Teams and Challenges', () => {
  const renderer = render();
  expect(action(renderer, 'Teams')).toBeUndefined();
  expect(action(renderer, 'Challenges')).toBeUndefined();
  ReactTestRenderer.act(() => action(renderer, 'Sports').props.onPress());
  expect(action(renderer, 'Sports').props.accessibilityState.selected).toBe(true);
  expect(action(renderer, 'Teams').props.accessibilityState.selected).toBe(true);
  ReactTestRenderer.act(() => action(renderer, 'Challenges').props.onPress());
  expect(action(renderer, 'Challenges').props.accessibilityState.selected).toBe(true);
  ReactTestRenderer.act(() => action(renderer, 'Teams').props.onPress());
  expect(action(renderer, 'Teams').props.accessibilityState.selected).toBe(true);
  ReactTestRenderer.act(() => renderer.unmount());
});

test('Nexus search survives switching to Used products', () => {
  const renderer = render();
  ReactTestRenderer.act(() => action(renderer, 'Search Nexus').props.onPress());
  ReactTestRenderer.act(() => renderer.root.findByType(TextInput).props.onChangeText('park'));
  ReactTestRenderer.act(() => action(renderer, 'Used Products').props.onPress());
  expect(renderer.root.findByType(TextInput).props.value).toBe('');
  ReactTestRenderer.act(() => renderer.root.findByType(TextInput).props.onChangeText('bike'));
  ReactTestRenderer.act(() => action(renderer, 'Explore').props.onPress());
  expect(renderer.root.findByType(TextInput).props.value).toBe('park');
  ReactTestRenderer.act(() => action(renderer, 'Used Products').props.onPress());
  expect(renderer.root.findByType(TextInput).props.value).toBe('bike');
  ReactTestRenderer.act(() => renderer.unmount());
});

test('opens the listing management screen for an approved product under Your listings', () => {
  mockMyProducts = [{ id: 'my-product', name: 'Exercise bike', images: [], price: 12000, reviewStatus: 'approved' }];
  const renderer = render();
  ReactTestRenderer.act(() => action(renderer, 'Used Products').props.onPress());
  const listing = renderer.root.findAll(node => node.props.testID === 'product-my-product' && node.props.onPress)[0];
  ReactTestRenderer.act(() => listing.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('ExploreSubmissionDetail', { kind: 'product', itemId: 'my-product' });
  ReactTestRenderer.act(() => renderer.unmount());
});

test('Used products uses the Shop grid and sorts paise prices without losing decimal amounts', () => {
  mockProductQuery.data.products = [
    { id: 'expensive', name: 'Bike', images: [], price: 120099, reviewStatus: 'approved' },
    { id: 'affordable', name: 'Helmet', images: [], price: 49950, reviewStatus: 'approved' },
  ];
  const renderer = render();
  ReactTestRenderer.act(() => action(renderer, 'Used Products').props.onPress());
  expect(renderer.root.findAll(node => node.props.testID === 'nexus-used-marketplace').length).toBeGreaterThan(0);
  ReactTestRenderer.act(() => action(renderer, 'Sort used products: recent').props.onPress());
  const cards = renderer.root.findAll(node => typeof node.type === 'function' && node.props.product);
  expect(cards.map(node => node.props.product.id)).toEqual(['affordable', 'expensive']);
  expect(cards[0].props.product.price).toBe(499.5);
  expect(action(renderer, 'Create Nexus post')).toBeDefined();
  ReactTestRenderer.act(() => action(renderer, 'Create Nexus post').props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('CreateExploreProduct');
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
