import React from 'react';
import Renderer from 'react-test-renderer';
import { FlatList, Image, Linking, Share, Text } from 'react-native';
import { ShopScreen } from './ShopScreen';

const mockNavigate = jest.fn(),
  mockRefetch = jest.fn(),
  mockGenie = jest.fn();
let mockApiEnabled = true;
let mockData: any;
let mockDirectory: any;
const mockDirectoryQuery = jest.fn();
const mockGoogle = jest.fn();
jest.mock('react-native-maps', () => ({
  __esModule: true,
  default: 'native-map',
  Marker: 'shop-pin',
  PROVIDER_GOOGLE: 'google',
}));
jest.mock('@/shared/components/FilterPills', () => ({
  FilterPills: 'shop-filters',
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => ({ params: {}, key: 'shop' }),
  useFocusEffect: () => {},
  useIsFocused: () => true,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24 }),
  SafeAreaView: ({ children }: any) => children,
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
jest.mock('@/shared/components/ScrollToTop', () => ({
  ScrollView: ({ children }: any) => children,
  FlatList: require('react-native').FlatList,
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
  useShopGoogle: (id: string, live: boolean) => mockGoogle(id, live),
  useShopCategories: () => ({
    data: ['Mobile phones', 'Stationery', 'Travel agency'],
  }),
  useShopProfile: () => ({ viewer: { id: 'buyer', type: 'personal' } }),
  loadShopArea: () => ({}),
  saveShopArea: jest.fn(),
  shopAreaLabel: () => '',
  useShopSearch: (query: string) => query.trim(),
  useShopDirectory: (...args: unknown[]) => {
    mockDirectoryQuery(...args);
    return mockDirectory;
  },
  useShopDiscovery: () => ({
    data: mockData,
    refetch: mockRefetch,
    isLoading: false,
  }),
}));
let currentTree: Renderer.ReactTestRenderer;
const press = (label: string) =>
  Renderer.act(() => {
    currentTree.root
      .findAll(n => n.props.accessibilityLabel === label && n.props.onPress)[0]
      .props.onPress();
  });
afterEach(() => {
  jest.restoreAllMocks();
  Renderer.act(() => currentTree.unmount());
});
function render() {
  Renderer.act(() => {
    currentTree = Renderer.create(<ShopScreen />);
  });
  return currentTree;
}
beforeEach(() => {
  jest.clearAllMocks();
  mockGoogle.mockReset();
  mockApiEnabled = true;
  mockDirectory = {
    data: { pages: [{ entries: [], total: 0 }] },
    refetch: mockRefetch,
  };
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
test.each([
  ['Saved shops and products', 'ShopSaved'],
  ['My orders', 'MyOrders'],
  ['Cart, 0 items', 'Checkout'],
])('the Shop header opens %s from the directory', (label, route) => {
  mockDirectory.data.pages = [{ entries: [shop], total: 1 }];
  render();
  press(label);
  expect(mockNavigate).toHaveBeenCalledTimes(1);
  expect(mockNavigate).toHaveBeenCalledWith(route);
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

const shop = {
  id: 'aa3944d3-34a7-5d09-bf4d-f8af45e22cfd',
  name: 'Rajmahal Silks',
  district: 'Madurai',
  latitude: 9.9204042,
  longitude: 78.125399,
  category: 'Clothing',
  hours: [],
  license: 'ODbL-1.0',
  sourceName: 'OpenStreetMap contributors',
  sourceUrl: 'https://www.openstreetmap.org/node/10271332109',
  details: { openingHours: 'Mo-Su 09:30-21:00' },
  merchantProducts: [
    {
      name: 'Brown geometric silk saree',
      imageUrl: 'https://www.rajmahalsilks.com/cdn/shop/product.jpg',
      price: { paise: 3210000, observedOn: '2026-12-30' },
      url: 'https://www.rajmahalsilks.com/collections/women/products/choco-brown-silk-saree-with-geometric-designs',
    },
  ],
};
test('directory results open the marker, detail and official product link without entering native checkout', () => {
  mockDirectory.data.pages = [{ entries: [shop], total: 1 }];
  const tree = render();
  expect(tree.root.findAllByType('empty-state' as any)).toHaveLength(0);
  expect(tree.root.findAllByType('shop-card' as any)).toHaveLength(0);
  expect(
    tree.root
      .findAllByType(Text)
      .some(n => n.props.children === '© OpenStreetMap contributors'),
  ).toBe(true);
  press('Show map');
  Renderer.act(() =>
    tree.root
      .findByType('shop-pin' as any)
      .props.onPress({ stopPropagation: jest.fn() }),
  );
  press('Open Rajmahal Silks, Madurai');
  expect(
    tree.root
      .findAllByType(Text)
      .some(node => node.props.children === '₹32,100'),
  ).toBe(true);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  try {
    expect(
      tree.root
        .findAllByType(Image)
        .some(n => n.props.source.uri === shop.merchantProducts[0].imageUrl),
    ).toBe(true);
    press(
      'View Brown geometric silk saree on merchant site, ₹32,100 · Merchant price · 2026-12-30',
    );
    expect(open).toHaveBeenCalledWith(shop.merchantProducts[0].url);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(tree.root.findAllByType('shop-pin' as any)).toHaveLength(2);
    press('Close shop details');
  } finally {
    open.mockRestore();
  }
});
test('keeps the directory filters available on empty results and propagates product searches', () => {
  mockDirectory.data.pages = [{ entries: [shop], total: 1 }];
  const tree = render();
  mockDirectory.data.pages = [{ entries: [], total: 0 }];
  press('Online products');
  Renderer.act(() =>
    tree.root.findByType('search-bar' as any).props.onChangeText('saree'),
  );
  expect(mockDirectoryQuery).toHaveBeenLastCalledWith(
    {},
    'saree',
    'online',
    true,
  );
  expect(tree.root.findAllByType('shop-filters' as any)).toHaveLength(1);
  expect(tree.root.findAllByType('empty-state' as any)).toHaveLength(0);
});
test('opens a user-requested Google Maps search separately when local results are empty', () => {
  const tree = render();
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  try {
    Renderer.act(() =>
      tree.root
        .findByType('search-bar' as any)
        .props.onChangeText('silk & cotton'),
    );
    expect(open).not.toHaveBeenCalled();
    Renderer.act(() =>
      tree.root
        .findAll(
          n =>
            n.props.accessibilityLabel === 'Find shops on Google Maps' &&
            n.props.onPress,
        )[0]
        .props.onPress(),
    );
    expect(open).toHaveBeenCalledWith(
      'https://www.google.com/maps/search/?api=1&query=silk%20%26%20cotton%20shops%20Tamil%20Nadu',
    );
  } finally {
    open.mockRestore();
  }
});

test('category shortcuts, searchable categories and back apply the right directory filters', () => {
  mockDirectory.data.pages = [{ entries: [shop], total: 1 }];
  const view = render();
  press('Mobile phones');
  expect(mockDirectoryQuery).toHaveBeenLastCalledWith(
    {},
    '',
    'Mobile phones',
    true,
  );
  press('All categories');
  const search = view.root
    .findAllByType('search-bar' as any)
    .find(n => n.props.placeholder === 'Search categories')!;
  Renderer.act(() => search.props.onChangeText('travel'));
  expect(
    view.root.findAll(n => n.props.accessibilityLabel === 'Stationery'),
  ).toHaveLength(0);
  press('Travel agency');
  expect(mockDirectoryQuery).toHaveBeenLastCalledWith(
    {},
    '',
    'Travel agency',
    true,
  );
  press('Back to all shops');
  expect(mockDirectoryQuery).toHaveBeenLastCalledWith({}, '', '', true);
});

test('directory shop actions call only a valid published number and share its Google Maps search', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const share = jest
    .spyOn(Share, 'share')
    .mockResolvedValue({ action: 'sharedAction' });
  mockDirectory.data.pages = [
    {
      entries: [
        {
          ...shop,
          details: {
            phone: '+1 202 555 0100; +1 202 555 0101',
            website: 'https://www.rajmahalsilks.com/',
          },
        },
      ],
      total: 1,
    },
  ];
  render();
  press('Call Rajmahal Silks');
  expect(open).toHaveBeenLastCalledWith('tel:+12025550100');
  press('Open Rajmahal Silks, Madurai');
  press('Shop website');
  expect(open).toHaveBeenLastCalledWith('https://www.rajmahalsilks.com/');
  press('Search Google Maps');
  const maps =
    'https://www.google.com/maps/search/?api=1&query=Rajmahal%20Silks%2C%20Madurai%2C%20Tamil%20Nadu%2C%20India';
  expect(open).toHaveBeenLastCalledWith(maps);
  press('Share shop');
  expect(share).toHaveBeenCalledWith(
    expect.objectContaining({ message: expect.stringContaining(maps) }),
  );
  press('Jump to Products');
  press('Jump to Location');
  press('Close shop details');
});

test('sparse listings omit unsafe links, absent products and invented actions', () => {
  mockDirectory.data.pages = [
    {
      entries: [
        {
          ...shop,
          details: { phone: 'unlisted', website: 'invalid' },
          merchantProducts: [
            { ...shop.merchantProducts[0], url: 'tel:12345678' },
          ],
        },
      ],
      total: 1,
    },
  ];
  const view = render();
  press('Open Rajmahal Silks, Madurai');
  const labels = view.root
    .findAll(n => !!n.props.accessibilityLabel)
    .map(n => n.props.accessibilityLabel);
  for (const label of [
    'Call shop',
    'Shop website',
    'Jump to Products',
    'WhatsApp',
  ])
    expect(labels).not.toContain(label);
  expect(labels).toContain('Search Google Maps');
  expect(
    view.root
      .findAllByType(Text)
      .some(
        t =>
          t.props.children ===
          'No product list available. Confirm stock with the shop.',
      ),
  ).toBe(true);
});

test('only requests Google content for a visible branch and uses its attributed photo and exact Maps link in both views', () => {
  const google = {
    rating: 4.2,
    userRatingCount: 1700,
    googleMapsUri: 'https://maps.google.com/?cid=123',
    photo: {
      src: 'https://example.org/branch.jpg',
      authorAttributions: [
        { displayName: 'Photo author', uri: 'https://maps.google.com/author' },
      ],
    },
  };
  mockGoogle.mockImplementation((id, live) =>
    live && id === shop.id ? google : undefined,
  );
  mockDirectory.data.pages = [
    {
      entries: [shop, { ...shop, id: 'other', name: 'Other branch' }],
      total: 2,
      googleAvailable: true,
    },
  ];
  const tree = render();
  const hasPhoto = () =>
    tree.root
      .findAllByType(Image)
      .filter(n => n.props.source.uri === google.photo.src);
  expect(hasPhoto()).toHaveLength(0);
  expect(mockGoogle).not.toHaveBeenCalledWith(shop.id, true);
  Renderer.act(() =>
    tree.root
      .findByType(FlatList)
      .props.onViewableItemsChanged({ viewableItems: [{ key: shop.id }] }),
  );
  expect(mockGoogle).not.toHaveBeenCalledWith('other', true);
  expect(hasPhoto()).toHaveLength(1);
  expect(
    tree.root
      .findAllByType(Text)
      .some(n => n.props.children === 'Photo author'),
  ).toBe(true);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  press('Find Rajmahal Silks on Google Maps');
  expect(open).toHaveBeenCalledWith(google.googleMapsUri);
  press('Open Rajmahal Silks, Madurai, Google Maps 4.2 ★ · 1,700 reviews');
  expect(hasPhoto().length).toBeGreaterThan(1);
  press('Search Google Maps');
  expect(open).toHaveBeenLastCalledWith(google.googleMapsUri);
  press('Close shop details');
  Renderer.act(() => hasPhoto()[0].props.onError());
  expect(hasPhoto()).toHaveLength(0);
  expect(
    tree.root
      .findAllByType(Text)
      .some(n => n.props.children === 'Photo author'),
  ).toBe(false);
  expect(
    tree.root
      .findAllByType(Text)
      .some(n => n.props.children === '4.2 ★ · 1,700 reviews'),
  ).toBe(true);
});

test('shows merchant weight, fractional price and dated unavailable products independently of failed or unsafe images', () => {
  const imageUrl = 'https://example.org/sweet.jpeg';
  mockDirectory.data.pages = [
    {
      entries: [
        {
          ...shop,
          category: 'Confectionery',
          merchantProducts: [
            {
              name: 'Sweet',
              url: 'https://example.org/sweet',
              imageUrl,
              price: {
                paise: 20476,
                variant: '250 g',
                observedOn: '2026-12-30',
              },
            },
            {
              name: 'Sold out',
              url: 'https://example.org/plain',
              imageUrl: 'file://bad',
              unavailableOn: '2026-12-30',
            },
            { name: 'Other', url: 'https://example.org/other' },
          ],
        },
      ],
      total: 1,
    },
  ];
  const tree = render();
  press('Open Rajmahal Silks, Madurai');
  const picture = tree.root
    .findAllByType(Image)
    .find(n => n.props.source.uri === imageUrl)!;
  Renderer.act(() => picture.props.onError());
  expect(
    tree.root
      .findAllByType(Image)
      .some(n => [imageUrl, 'file://bad'].includes(n.props.source.uri)),
  ).toBe(false);
  const text = tree.root.findAllByType(Text).flatMap(n => n.props.children);
  expect(text).toEqual(
    expect.arrayContaining([
      '₹204.76',
      '250 g',
      'Unavailable online',
      'Price on merchant site',
    ]),
  );
  expect(text).not.toContain('₹0');
  expect(mockGoogle).not.toHaveBeenCalledWith(shop.id, true);
});
