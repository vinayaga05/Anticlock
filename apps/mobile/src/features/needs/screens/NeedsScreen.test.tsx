import React from 'react';
import Renderer from 'react-test-renderer';
import { NeedsScreen } from './NeedsScreen';

const mockNavigate = jest.fn();
const mockAllProviders = [
  {
    id: 'onsite',
    name: 'Onsite service',
    categoryIds: ['local'],
    modes: ['center'],
    rating: 5,
    reviewCount: 8,
    location: {},
  },
  {
    id: 'remote',
    name: 'Remote service',
    categoryIds: ['local'],
    modes: ['online'],
    rating: 0,
    reviewCount: 0,
    location: {},
  },
];

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('@/test/componentMocks').safeAreaModule,
);
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/shared/hooks/useSearchScrollRestoration', () => ({
  useSearchScrollRestoration: () => ({
    searchQuery: '',
    onChangeText: jest.fn(),
  }),
}));
jest.mock('@/shared/navigation/FloatingPillTabBar', () => ({
  TAB_BAR_VISIBLE_HEIGHT: 52,
}));
jest.mock('@/shared/components/ScrollToTop', () => ({
  ScrollView: require('react-native').ScrollView,
}));
jest.mock('@/features/assistant/search/useGenieScreen', () => ({
  useGenieScreen: () => undefined,
}));
jest.mock('@/features/assistant/store/assistantStore', () => ({
  useAssistantStore: {},
}));
jest.mock('@/features/needs/components/NeedsShowcaseGrid', () => ({
  NeedsShowcaseGrid: () => null,
}));
jest.mock('@/features/services/components/ServiceCatalogSearchResults', () => ({
  ServiceCatalogSearchResults: () => null,
}));
jest.mock('@/features/services/components/providerVideoNavigation', () => ({
  openProviderVideo: jest.fn(),
}));
jest.mock('@/shared/components/AppHeader', () => ({ AppHeader: () => null }));
jest.mock('@/shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('@/shared/components/SearchBar', () => ({ SearchBar: () => null }));
jest.mock('@/shared/components/SectionHeader', () => ({
  SectionHeader: () => null,
}));
jest.mock('@/shared/components/Card', () => ({ Card: 'needs-card' }));
jest.mock('@/shared/components/EmptyState', () => ({ EmptyState: () => null }));
jest.mock('@/shared/components/FilterPills', () => ({
  FilterPills: 'filter-pills',
}));
jest.mock('@/shared/components/PromoBannerRow', () => ({
  PromoBannerRow: 'promo-row',
}));
jest.mock('@/features/services/components/ProviderCard', () => ({
  ProviderCard: 'provider-card',
}));
jest.mock('@/shared/api/hooks', () => ({
  useCmsBannersQuery: () => ({
    data: [
      {
        id: 'cms',
        title: 'Published banner',
        imageUrl: 'https://example.com/banner.jpg',
      },
    ],
  }),
}));
jest.mock('@/shared/api/marketplaceHooks', () => ({
  marketplaceUsesApi: true,
  useMarketplaceProvidersQuery: (filters: {
    categoryId?: string;
    treeId?: string;
  }) => ({
    data: filters.categoryId || filters.treeId ? [] : mockAllProviders,
  }),
}));

test('renders the live provider and banner data and filters it without changing the booking navigation', () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<NeedsScreen />);
  });
  const providers = () =>
    tree.root
      .findAllByType('provider-card' as any)
      .map(card => card.props.provider.id);
  const filter = (id: string) =>
    Renderer.act(() =>
      tree.root.findByType('filter-pills' as any).props.onChange(id),
    );
  try {
    expect(providers()).toEqual(['onsite', 'remote']);
    expect(tree.root.findAllByProps({ children: 'Local directory' })).toHaveLength(0);
    expect(tree.root.findByType('promo-row' as any).props.banners).toEqual([
      {
        id: 'cms',
        title: 'Published banner',
        imageUrl: 'https://example.com/banner.jpg',
      },
    ]);
    filter('online');
    expect(providers()).toEqual(['remote']);
    filter('bookings');
    expect(mockNavigate).toHaveBeenCalledWith('MyBookings');
    expect(providers()).toEqual(['remote']);
    filter('rated');
    expect(providers()).toEqual(['onsite']);
  } finally {
    Renderer.act(() => tree.unmount());
  }
});
