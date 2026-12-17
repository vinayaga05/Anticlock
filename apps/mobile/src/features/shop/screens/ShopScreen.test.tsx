import React from 'react';
import Renderer from 'react-test-renderer';
import { ShopScreen } from './ShopScreen';

const mockNavigate = jest.fn(),
  mockRefetch = jest.fn(),
  mockGenie = jest.fn();
let mockApiEnabled = true;
let mockData: any;
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => ({ params: {}, key: 'shop' }),
  useFocusEffect: () => {},
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24 }),
}));
jest.mock('@/features/assistant/search/useGenieScreen', () => ({
  useGenieScreen: (...args: any[]) => mockGenie(...args),
}));
jest.mock('@/shared/api', () => ({
  get isApiEnabled() {
    return mockApiEnabled;
  },
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock('@/shared/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: any) => children,
}));
jest.mock('@/shared/components/GlassSurface', () => ({
  GlassSurface: ({ children }: any) => children,
}));
jest.mock('@/shared/components/ScrollToTop', () => ({
  ScrollView: ({ children }: any) => children,
}));
jest.mock('@/shared/components/IconButton', () => ({
  IconButton: (props: any) =>
    require('react').createElement('icon-button', props),
}));
jest.mock('@/shared/components/Button', () => ({
  Button: (props: any) => require('react').createElement('button', props),
}));
jest.mock('@/shared/components/EmptyState', () => ({
  EmptyState: (props: any) =>
    require('react').createElement('empty-state', props),
}));
jest.mock('@/shared/components/SearchBar', () => ({
  SearchBar: (props: any) =>
    require('react').createElement('search-bar', props),
}));
jest.mock('@/shared/navigation/tabBarInset', () => ({
  useTabBarBottomInset: () => 100,
}));
jest.mock('@/shared/store/cartStore', () => ({
  useCartStore: (select: any) => select({ count: 0 }),
}));
jest.mock('../components/ShopLocationPicker', () => ({
  ShopLocationPicker: () => null,
}));
jest.mock('../components/ShopDiscoveryCards', () => ({
  ShopCard: (props: any) => require('react').createElement('shop-card', props),
}));
jest.mock('../shopDiscovery', () => ({
  useShopProfile: () => ({ viewer: { id: 'buyer', type: 'personal' } }),
  loadShopArea: () => ({}),
  saveShopArea: jest.fn(),
  shopAreaLabel: () => '',
  useShopSearch: (query: string) => query.trim(),
  useShopDiscovery: () => ({
    data: mockData,
    refetch: mockRefetch,
    isLoading: false,
  }),
}));
function render() {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<ShopScreen />);
  });
  return tree;
}
beforeEach(() => {
  jest.clearAllMocks();
  mockApiEnabled = true;
  mockData = {
    pages: [
      {
        shops: [],
        products: [{ id: 'sample-product', name: 'Test product' }],
        services: [{ id: 'service-provider' }],
      },
    ],
  };
});
test('shows an empty Shop screen when no registered sellers exist, ignoring test products and services', () => {
  const tree = render();
  expect(tree.root.findByType('empty-state' as any).props.title).toBe(
    'No shops yet',
  );
  expect(tree.root.findAllByType('shop-card' as any)).toHaveLength(0);
  expect(mockGenie.mock.calls.at(-1)[0].rows).toEqual([]);
  expect(tree.root.findAllByType('button' as any)).toHaveLength(0);
});
test('only renders explicitly typed seller results and opens their storefront', () => {
  mockData.pages[0].shops = [
    { id: 'old-mixed-result', name: 'Legacy provider' },
    { id: 'seller', name: 'Registered shop', businessType: 'ECOMMERCE_SELLER' },
  ];
  const tree = render();
  const cards = tree.root.findAllByType('shop-card' as any);
  expect(cards).toHaveLength(1);
  expect(cards[0].props.shop.id).toBe('seller');
  Renderer.act(() => cards[0].props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('ShopStorefront', {
    providerId: 'seller',
  });
  expect(mockGenie.mock.calls.at(-1)[0].rows.map((row: any) => row.id)).toEqual(
    ['seller'],
  );
});
test('does not populate an offline screen with cached sellers or local fixtures', () => {
  mockApiEnabled = false;
  mockData.pages[0].shops = [
    { id: 'seller', businessType: 'ECOMMERCE_SELLER' },
  ];
  const tree = render();
  expect(tree.root.findAllByType('shop-card' as any)).toHaveLength(0);
  expect(tree.root.findByType('empty-state' as any).props.title).toBe(
    'No shops yet',
  );
});
test('keeps a product-name search business-only, including assistant results', () => {
  const tree = render();
  Renderer.act(() =>
    tree.root.findByType('search-bar' as any).props.onChangeText('iPhone 15'),
  );
  expect(tree.root.findByType('empty-state' as any).props.title).toBe(
    'No matching shops',
  );
  expect(mockGenie.mock.calls.at(-1)[0].rows).toEqual([]);
});
