jest.mock(
  'react-native-reanimated',
  () => require('@/test/componentMocks').reanimatedModule,
);
jest.mock('@/features/assistant/search/useGenieScreen', () => ({
  useGenieScreen: () => undefined,
}));
import React from 'react';
jest.mock('../components/ShopDirectory', () => ({ ShopDirectory: () => null }));
import ReactTestRenderer from 'react-test-renderer';
import { Image, ScrollView } from 'react-native';
import { ShopScreen } from './ShopScreen';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));
import {
  getPublishedShopCategories,
  getShopCategoryArtworkKey,
  getShopCategoryColumns,
  resolveShopCategoryFilter,
} from './shopLayout';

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
  ScreenContainer: ({ children, ...props }: any) => {
    const { View } = require('react-native');
    return (
      <View testID="shop-screen-container" {...props}>
        {children}
      </View>
    );
  },
}));
jest.mock('@/shared/components/GlassSurface', () => ({
  GlassSurface: ({ children, testID }: any) => {
    const { View } = require('react-native');
    return <View testID={testID}>{children}</View>;
  },
}));
jest.mock('@/features/shop/local/ShopOffers', () => ({
  ShopOfferFeed: () => null,
}));
jest.mock('@/features/shop/components/ShopLocationPicker', () => ({
  ShopLocationPicker: (props: any) =>
    require('react').createElement('location-picker', props),
}));
jest.mock('@/shared/services/storage', () => ({
  storage: { getString: () => undefined, set: jest.fn(), remove: jest.fn() },
}));
jest.mock('@/shared/components/SearchBar', () => ({
  SearchBar: (props: any) =>
    require('react').createElement('shop-search', props),
}));
jest.mock('@/shared/components/Card', () => ({
  Card: ({ children, ...props }: any) => {
    const { View } = require('react-native');
    return <View {...props}>{children}</View>;
  },
}));
jest.mock('@/shared/components/Button', () => ({
  Button: (props: any) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable {...props}>
        <Text>{props.title}</Text>
      </Pressable>
    );
  },
}));
jest.mock('@/shared/components/EmptyState', () => ({
  EmptyState: (props: any) => {
    const { View } = require('react-native');
    return <View testID="shop-empty-state" {...props} />;
  },
}));
jest.mock('@/shared/components/SectionHeader', () => ({
  SectionHeader: () => null,
}));
jest.mock('@/shared/components/IconBadge', () => ({ IconBadge: () => null }));
jest.mock('@/features/shop/components/ShopProductCard', () => ({
  ShopProductCard: (props: any) =>
    require('react').createElement('shop-product-card', props),
}));
jest.mock('@/shared/navigation/tabBarInset', () => ({
  useTabBarBottomInset: () => 100,
}));
let mockCartCount = 0;
jest.mock('@/shared/store/cartStore', () => ({
  useCartStore: (select: (store: { count: number }) => number) =>
    select({ count: mockCartCount }),
}));
const categoryId = '11111111-1111-4111-8111-111111111111';
const customId = '22222222-2222-4222-8222-222222222222';
const mockRefetchProducts = jest.fn();
const mockDiscovery = jest.fn((..._args: any[]) => discoveryResult());
function discoveryResult(products: any[] = [], extra = {}) {
  return {
    data: {
      pages: [
        {
          products,
          shops: [],
          services: [],
          hasExactProductMatch: false,
          ...extra,
        },
      ],
    },
    refetch: mockRefetchProducts,
    isLoading: false,
  };
}
jest.mock('../shopDiscovery', () => ({
  ...jest.requireActual('../shopDiscovery'),
  useShopDiscovery: (filters: any, viewer: any, enabled: boolean) =>
    mockDiscovery(filters, viewer, mockApiEnabled && enabled),
  useShopSearch: (query: string) => query.trim(),
}));
function expectDiscovery(categoryId: string | undefined, enabled: boolean) {
  expect(mockDiscovery).toHaveBeenLastCalledWith(
    expect.objectContaining({ categoryId }),
    expect.anything(),
    enabled,
  );
}
let mockApiEnabled = true;
let mockCategoryQuery: any;
let mockRouteParams: any = {};
jest.mock('@/shared/api', () => ({
  get isApiEnabled() {
    return mockApiEnabled;
  },
}));
jest.mock('@/shared/api/shopHooks', () => ({
  useProductCategoriesQuery: () => mockCategoryQuery,
}));
jest.mock('@/shared/data/services', () => ({
  getEcommerceCategories: () => [
    { id: 'ecom.electronics', name: 'Electronics and Gadgets' },
  ],
  getProductsForCategory: () => [],
  marketplaceProducts: [],
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: any) => require('react').useEffect(effect, [effect]),
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => ({ params: mockRouteParams }),
}));

let mockActive: any = {
  type: 'user',
  profileType: 'personal',
  id: 'user-1',
  name: 'Arun',
};
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({ active: mockActive }),
}));

function render() {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(<ShopScreen />);
  });
  return renderer;
}

beforeEach(() => {
  mockNavigate.mockClear();
  mockRefetchProducts.mockClear();
  mockDiscovery.mockReset().mockReturnValue(discoveryResult());
  mockApiEnabled = true;
  mockRouteParams = {};
  mockCategoryQuery = {
    data: [
      {
        id: categoryId,
        name: 'Electronics and Gadgets',
        slug: 'electronics-gadgets',
        status: 'published',
      },
    ],
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  };
  mockActive = {
    type: 'user',
    profileType: 'personal',
    id: 'user-1',
    name: 'Arun',
  };
});

describe('Shop layout and business entry', () => {
  it('updates the cart badge as items change and opens checkout from the icon', () => {
    mockCartCount = 0;
    const renderer = render();
    expect(
      renderer.root.findAllByProps({ testID: 'shop-cart-badge' }),
    ).toHaveLength(0);
    mockCartCount = 3;
    ReactTestRenderer.act(() => renderer.update(<ShopScreen />));
    expect(
      renderer.root
        .findByProps({ testID: 'shop-cart-badge' })
        .findByType(require('react-native').Text).props.children,
    ).toBe(3);
    const cart = renderer.root.findAll(
      node =>
        node.props.accessibilityLabel === 'Cart, 3 items' &&
        typeof node.props.onPress === 'function',
    )[0];
    ReactTestRenderer.act(() => cart.props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('Checkout');
    mockCartCount = 0;
    ReactTestRenderer.act(() => renderer.update(<ShopScreen />));
    expect(
      renderer.root.findAllByProps({ testID: 'shop-cart-badge' }),
    ).toHaveLength(0);
  });

  it('keeps the header outside scrolling content and reserves room above floating tabs', () => {
    const renderer = render();
    const scroll = renderer.root
      .findAllByType(ScrollView)
      .find(node => !node.props.horizontal)!;
    expect(
      scroll.findAll(node => node.props.testID === 'shop-app-header'),
    ).toHaveLength(0);
    expect(
      renderer.root.findAll(node => node.props.testID === 'shop-app-header')
        .length,
    ).toBeGreaterThan(0);
    expect(scroll.props.contentInsetAdjustmentBehavior).toBe('never');
    expect(scroll.props.contentContainerStyle.paddingBottom).toBe(100);
  });

  it('gives long category labels three lines and adjusts columns for narrow/large-text layouts', () => {
    const renderer = render();
    const label = renderer.root.findAll(
      node =>
        node.props.children === 'Electronics and Gadgets' &&
        node.props.numberOfLines,
    )[0];
    expect(label.props.numberOfLines).toBe(3);
    expect(getShopCategoryColumns(280)).toBe(2);
    expect(getShopCategoryColumns(335)).toBe(3);
    expect(getShopCategoryColumns(360)).toBe(4);
    expect(getShopCategoryColumns(335, 1.3)).toBe(2);
  });

  it('does not offer business product publishing for a personal profile', () => {
    const renderer = render();
    expect(
      renderer.root.findAll(node =>
        String(node.props.accessibilityLabel ?? '').startsWith(
          'Add product for ',
        ),
      ),
    ).toHaveLength(0);
  });

  it('does not offer business product publishing to an analyst', () => {
    mockActive = {
      type: 'provider',
      profileType: 'business',
      role: 'analyst',
      id: 'business-2',
      name: 'Arun Sports',
    };
    const renderer = render();
    expect(
      renderer.root.findAll(node =>
        String(node.props.accessibilityLabel ?? '').startsWith(
          'Add product for ',
        ),
      ),
    ).toHaveLength(0);
  });

  it('opens Add product addressed to the active business profile', () => {
    mockActive = {
      type: 'provider',
      profileType: 'business',
      id: 'business-2',
      name: 'Arun Sports',
    };
    const renderer = render();
    const action = renderer.root.findAll(
      node =>
        node.props.accessibilityLabel === 'Add product for Arun Sports' &&
        node.props.onPress,
    )[0];
    ReactTestRenderer.act(() => action.props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('CreateExploreProduct', {
      publisherProfileId: 'business-2',
      publisherProfileType: 'business',
    });
  });

  it('uses the actual published category UUID when a tile is selected', () => {
    const renderer = render();
    const tile = renderer.root.findAll(
      node =>
        node.props.accessibilityLabel === 'Electronics and Gadgets' &&
        node.props.onPress,
    )[0];
    ReactTestRenderer.act(() => tile.props.onPress());
    expectDiscovery(categoryId, true);
    expect(
      mockDiscovery.mock.calls.every(
        ([filters]) => !String(filters.categoryId).startsWith('ecom.'),
      ),
    ).toBe(true);
  });

  it('supports direct UUID routes and uniquely resolves legacy category codes', () => {
    mockRouteParams = { categoryId };
    render();
    expectDiscovery(categoryId, true);
    mockRouteParams = { categoryId: 'ecom.electronics' };
    render();
    expectDiscovery(categoryId, true);
  });

  it('does not fetch all or send a legacy code for unavailable or ambiguous filters', () => {
    mockRouteParams = { categoryId: 'ecom.health' };
    const renderer = render();
    expectDiscovery(undefined, false);
    expect(
      renderer.root.findAll(node => node.props.title === 'Category unavailable')
        .length,
    ).toBeGreaterThan(0);
    mockCategoryQuery.data = [
      {
        id: categoryId,
        name: 'Supplements',
        slug: 'supplements',
        status: 'published',
      },
      { id: customId, name: 'Wellness', slug: 'wellness', status: 'published' },
    ];
    render();
    expectDiscovery(undefined, false);
  });

  it('shows distinct category loading and error states without requesting an unresolved filter', () => {
    mockRouteParams = { categoryId: 'ecom.electronics' };
    mockCategoryQuery = {
      data: undefined,
      isLoading: true,
      error: null,
      refetch: jest.fn(),
    };
    const loading = render();
    expect(
      loading.root.findAll(
        node => node.props.children === 'Loading product categories…',
      ).length,
    ).toBeGreaterThan(0);
    expectDiscovery(undefined, false);
    mockCategoryQuery = {
      data: undefined,
      isLoading: false,
      error: new Error('offline'),
      refetch: jest.fn(),
    };
    const error = render();
    expect(
      error.root.findAll(
        node => node.props.title === 'Could not load categories',
      ).length,
    ).toBeGreaterThan(0);
    expectDiscovery(undefined, false);
  });

  it('renders custom categories with their own image or a generic icon and fetches their UUID', () => {
    mockCategoryQuery.data = [
      {
        id: categoryId,
        name: 'Handmade pottery',
        slug: 'handmade-pottery',
        imageUrl: 'https://example.invalid/pottery.jpg',
        status: 'published',
      },
      {
        id: customId,
        name: 'Collectibles',
        slug: 'collectibles',
        status: 'published',
      },
    ];
    const renderer = render();
    const image = renderer.root
      .findAllByType(Image)
      .find(
        node =>
          node.props.accessibilityLabel ===
          'Handmade pottery product category image',
      );
    expect(image?.props.source).toEqual({
      uri: 'https://example.invalid/pottery.jpg',
    });
    expect(
      renderer.root.findAll(node => node.props.testID === 'icon-shopping-bag')
        .length,
    ).toBeGreaterThan(0);
    const tile = renderer.root.findAll(
      node =>
        node.props.accessibilityLabel === 'Collectibles' && node.props.onPress,
    )[0];
    ReactTestRenderer.act(() => tile.props.onPress());
    expectDiscovery(customId, true);
  });

  it('retains local categories without any product API request in offline mode', () => {
    mockApiEnabled = false;
    const renderer = render();
    const tile = renderer.root.findAll(
      node =>
        node.props.accessibilityLabel === 'Electronics and Gadgets' &&
        node.props.onPress,
    )[0];
    ReactTestRenderer.act(() => tile.props.onPress());
    expectDiscovery(undefined, false);
  });
});

describe('Shop category resolution', () => {
  it('maps canonical and legacy names to existing artwork without reusing a code as an API ID', () => {
    expect(getShopCategoryArtworkKey('fitness-equipment')).toBe('ecom.fitness');
    expect(getShopCategoryArtworkKey('Supplements')).toBe('ecom.health');
    expect(getShopCategoryArtworkKey('wellness')).toBe('ecom.health');
    expect(getShopCategoryArtworkKey('Land & Properties')).toBe(
      'ecom.property',
    );
    expect(getShopCategoryArtworkKey('ecom.electronics')).toBe(
      'ecom.electronics',
    );
    expect(getShopCategoryArtworkKey('custom-artwork')).toBeUndefined();
  });

  it('omits unpublished and invalid-ID categories from the API grid', () => {
    const categories = getPublishedShopCategories([
      {
        id: categoryId,
        name: 'Fitness',
        slug: 'fitness-equipment',
        status: 'published',
      },
      { id: customId, name: 'Hidden', slug: 'hidden', status: 'draft' },
      {
        id: 'ecom.health',
        name: 'Health',
        slug: 'health',
        status: 'published',
      },
    ]);
    expect(categories).toEqual([
      {
        id: categoryId,
        name: 'Fitness',
        artworkKey: 'ecom.fitness',
        imageUrl: undefined,
      },
    ]);
    expect(
      resolveShopCategoryFilter('ecom.fitness', categories, false),
    ).toEqual({ status: 'selected', categoryId });
    expect(resolveShopCategoryFilter('ecom.health', categories, false)).toEqual(
      { status: 'unavailable' },
    );
  });
});

it('refreshes Shop on focus and renders newly published admin products with rupee pricing and detail navigation', () => {
  mockDiscovery.mockReturnValue(
    discoveryResult([
      {
        id: 'product-admin',
        name: 'Resistance Band Set',
        price: 99900,
        inventory: 3,
        images: [{ url: 'https://cdn.example/band.png' }],
      },
    ]),
  );
  const renderer = render();
  expect(mockCategoryQuery.refetch).toHaveBeenCalled();
  expect(mockRefetchProducts).toHaveBeenCalled();
  const product = renderer.root.findByType('shop-product-card' as any);
  expect(product.props.product.name).toBe('Resistance Band Set');
  expect(product.props.product.price).toBe(999);
  expect(product.props.product.imageUrl).toBe('https://cdn.example/band.png');
  ReactTestRenderer.act(() => product.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('ProductDetail', {
    productId: 'product-admin',
  });
  ReactTestRenderer.act(() => renderer.unmount());
});

it('filters by budget and sorts real product prices without changing the catalog', () => {
  const rows = [
    { id: 'high', name: 'Headphones', price: 199900, inventory: 4, images: [] },
    { id: 'low', name: 'Bottle', price: 29900, inventory: 3, images: [] },
    { id: 'mid', name: 'Band', price: 79900, inventory: 2, images: [] },
  ];
  mockDiscovery.mockImplementation(({ maxPrice, productSort }) => {
    const products = rows.filter(
      product => maxPrice == null || product.price <= maxPrice,
    );
    if (productSort)
      products.sort((a, b) =>
        productSort === 'low' ? a.price - b.price : b.price - a.price,
      );
    return discoveryResult(products);
  });
  const renderer = render();
  const cards = () =>
    renderer.root
      .findAllByType('shop-product-card' as any)
      .map(node => node.props.product);
  const press = (label: string) =>
    ReactTestRenderer.act(() =>
      renderer.root
        .findAll(
          node =>
            String(node.props.accessibilityLabel).startsWith(label) &&
            node.props.onPress,
        )[0]
        .props.onPress(),
    );
  press('Products');
  press('Sort products');
  expect(cards().map(p => p.id)).toEqual(['low', 'mid', 'high']);
  press('Products under ₹999');
  expect(mockDiscovery).toHaveBeenLastCalledWith(
    expect.objectContaining({ maxPrice: 99900, productSort: 'low' }),
    expect.anything(),
    true,
  );
  expect(cards().map(p => p.id)).toEqual(['low', 'mid']);
  press('Sort products');
  expect(cards().map(p => p.id)).toEqual(['mid', 'low']);
  expect(rows.map(p => p.id)).toEqual(['high', 'low', 'mid']);
});

it('scopes by a manually selected locality and keeps the search while opening a typed result', () => {
  const storefront = {
    id: 'shop-id',
    name: 'Chennai Sports',
    city: 'Chennai',
    area: 'Adyar',
    rating: { count: 0, average: null },
    distanceKm: null,
  };
  const service = {
    id: 'service-id',
    name: 'Racket restringing',
    providerId: 'shop-id',
    providerName: 'Chennai Sports',
    categoryId: 'racket-service',
  };
  mockDiscovery.mockReturnValue(
    discoveryResult([], { shops: [storefront], services: [service] }),
  );
  const renderer = render();
  const press = (label: string) =>
    ReactTestRenderer.act(() =>
      renderer.root
        .findAll(
          node => node.props.accessibilityLabel === label && node.props.onPress,
        )[0]
        .props.onPress(),
    );
  press('Shop location, All areas');
  ReactTestRenderer.act(() =>
    renderer.root
      .findByType('location-picker' as any)
      .props.onSelect({ city: 'Chennai', area: 'Adyar' }),
  );
  const search = () => renderer.root.findByType('shop-search' as any);
  ReactTestRenderer.act(() => search().props.onChangeText('racket'));
  expect(mockDiscovery).toHaveBeenLastCalledWith(
    expect.objectContaining({
      city: 'Chennai',
      area: 'Adyar',
      search: 'racket',
    }),
    expect.anything(),
    true,
  );
  const serviceButton = renderer.root.findAll(
    node =>
      node.props.onPress &&
      node.findAll(child => child.props.children === 'Racket restringing')
        .length,
  )[0];
  ReactTestRenderer.act(() => serviceButton.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', {
    providerId: 'shop-id',
    categoryId: 'racket-service',
  });
  expect(search().props.value).toBe('racket');
  press('Get local quotes');
  expect(mockNavigate).toHaveBeenCalledWith('ShopQuoteRequest', {
    area: 'Adyar',
    search: 'racket',
    categoryId: undefined,
  });
});
