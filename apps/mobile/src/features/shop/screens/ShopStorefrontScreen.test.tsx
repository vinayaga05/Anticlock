import React from 'react';
import Renderer from 'react-test-renderer';
import { Image, Linking, Text } from 'react-native';
import { ShopStorefrontScreen } from './ShopStorefrontScreen';

const mockNavigate = jest.fn();
const mockSave = jest.fn().mockResolvedValue(undefined);
const mockShop = {
  name: 'Test seller',
  reviewStatus: 'approved',
  contact: { phone: '+1 (202) 555-0100' },
  coverUrl: 'https://example.org/cover.jpg',
  categories: [],
  gallery: [],
  reviews: [],
  services: [],
  location: { area: 'Town', address: 'Example street' },
  availability: { workingDays: [] },
  rating: { average: 4.5, count: 2 },
  viewer: { isSaved: false, canManage: false },
};
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => ({ params: { providerId: 'seller' } }),
}));
jest.mock('@/features/business-profile/businessProfileHooks', () => ({
  useBusinessProfileQuery: () => ({ data: mockShop }),
  useSaveBusinessMutation: () => ({ mutateAsync: mockSave }),
}));
jest.mock('@/features/shop/local/ShopOffers', () => ({
  ShopOfferFeed: () => null,
}));
jest.mock('@/shared/api/client', () => ({ apiRequest: jest.fn() }));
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
}));
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/EmptyState', () => ({ EmptyState: () => null }));
jest.mock('@/shared/components/PhotoViewer', () => ({
  PhotoViewer: () => null,
}));
jest.mock('@/shared/components/SearchBar', () => ({ SearchBar: () => null }));
jest.mock('@/shared/components/IconButton', () => ({
  IconButton: (props: any) =>
    require('react').createElement('icon-button', props),
}));
const mockReviews = jest.fn();
const mockPhoto = jest.fn();
jest.mock('@/shared/api/marketplaceHooks', () => ({
  useProviderGoogleReviews: (id?: string) => ({ data: mockReviews(id) }),
  useProviderGooglePhoto: (id: string | undefined, live: boolean) => ({
    data: mockPhoto(id, live),
  }),
}));
jest.mock('../shopDiscovery', () => ({
  useShopProfile: () => ({}),
  useShopSearch: (value: string) => value,
  shopHours: () => undefined,
  shopAreaLabel: () => 'Town',
  mapApiProductToCard: (product: unknown) => product,
  useShopDiscovery: () => ({
    data: {
      pages: [
        {
          products: [
            {
              id: 'available',
              name: 'Example product',
              inventory: 1,
              fulfillmentType: 'physical',
              price: 150,
            },
            {
              id: 'quote',
              name: 'Custom product',
              inventory: 2,
              fulfillmentType: 'physical',
              categoryId: 'custom',
              metadata: { quoteOnly: true },
              price: 250,
            },
          ],
        },
      ],
    },
  }),
}));

let tree: Renderer.ReactTestRenderer;
function render() {
  Renderer.act(() => {
    tree = Renderer.create(<ShopStorefrontScreen />);
  });
}
function press(label: string) {
  Renderer.act(() =>
    tree.root
      .findAll(n => n.props.accessibilityLabel === label && n.props.onPress)[0]
      .props.onPress(),
  );
}
afterEach(() => {
  Renderer.act(() => tree.unmount());
  mockShop.reviewStatus = 'approved';
  mockShop.coverUrl = 'https://example.org/cover.jpg';
  mockReviews.mockReset();
  mockPhoto.mockReset();
  jest.clearAllMocks();
  jest.restoreAllMocks();
});

test('shows the seller image and rating and keeps saved, phone, buy and quote actions separate', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  render();
  expect(
    tree.root
      .findAllByType(Image)
      .some(n => n.props.source.uri === mockShop.coverUrl),
  ).toBe(true);
  expect(
    tree.root
      .findAllByType(Text)
      .some(n => n.props.children?.includes?.('4.5 · ')),
  ).toBe(true);
  press('Save shop');
  expect(mockSave).toHaveBeenCalledWith(true);
  press('Call now');
  expect(open).toHaveBeenCalledWith('tel:+12025550100');
  press('Buy Example product');
  expect(mockNavigate).toHaveBeenCalledWith('ProductDetail', {
    productId: 'available',
    shopArea: 'Town',
  });
  press('Enquire Custom product');
  expect(mockNavigate).toHaveBeenCalledWith('ShopQuoteRequest', {
    providerId: 'seller',
    area: 'Town',
    search: 'Custom product',
    categoryId: 'custom',
  });
});

test('keeps the seller cover and distinguishes Google ratings from Knock ratings', () => {
  mockReviews.mockReturnValue({
    enabled: true,
    rating: 4.1,
    userRatingCount: 36,
  });
  render();
  expect(mockPhoto).toHaveBeenCalledWith('seller', false);
  expect(
    tree.root
      .findAllByType(Image)
      .some(n => n.props.source.uri === mockShop.coverUrl),
  ).toBe(true);
  const text = tree.root
    .findAllByType(Text)
    .flatMap(n => n.props.children)
    .join('');
  expect(text).toContain('4.1 ★ · 36 reviews');
  expect(text).toContain('Google Maps');
  expect(text).toContain('Knock · 4.5 · 2 reviews');
});

test('falls back to an attributed Google photo without inventing a rating', () => {
  mockShop.coverUrl = '';
  mockReviews.mockReturnValue({
    enabled: true,
    rating: null,
    userRatingCount: 0,
  });
  mockPhoto.mockReturnValue({
    enabled: true,
    photoUri: 'https://example.org/google.jpg',
    authorAttributions: [{ displayName: 'Photographer' }],
  });
  render();
  expect(mockPhoto).toHaveBeenCalledWith('seller', true);
  expect(
    tree.root
      .findAllByType(Image)
      .some(n => n.props.source.uri === 'https://example.org/google.jpg'),
  ).toBe(true);
  const text = tree.root
    .findAllByType(Text)
    .flatMap(n => n.props.children)
    .join('');
  expect(text).toContain('Photographer');
  expect(text).not.toContain('0 reviews');
});

test('a pending seller cannot offer a catalog, purchases or quotes', () => {
  mockShop.reviewStatus = 'pending_review';
  render();
  expect(
    tree.root.findAll(n =>
      [
        'Get local quotes',
        'Buy Example product',
        'Enquire Custom product',
      ].includes(n.props.accessibilityLabel),
    ),
  ).toHaveLength(0);
  expect(
    tree.root.findAllByType(Text).some(n => n.props.children === 'Catalog'),
  ).toBe(false);
});
