jest.mock('@/features/assistant/search/SearchFilterChips', () => ({ SearchFilterChips: () => null }));
jest.mock('@/features/assistant/search/providerSearch', () => ({
  filterProviderResults: (providers: unknown[]) => providers,
  useProvidersAvailableToday: () => ({}),
}));
jest.mock('@/features/assistant/search/useGenieScreen', () => ({ useGenieScreen: () => undefined }));
import React from 'react';
import Renderer from 'react-test-renderer';
import { Image, RefreshControl } from 'react-native';
import { ServiceCategoryScreen } from './ServiceCategoryScreen';
import { useMarketplaceProvidersQuery } from '@/shared/api/marketplaceHooks';
import { getAllCategories } from '@/shared/data/services';
import { getCatalogSnapshot, setCatalogSnapshot } from '@/shared/data/services/catalogState';
const mockNavigate = jest.fn();
const mockGetPosition = jest.fn();
jest.mock('@/features/business-profile/businessLocation', () => ({
  locateBusinessViewer: () => mockGetPosition(),
}));
let mockCategoryId = 'health.doctors';
let mockProviders: any[] = [];
let mockSearchQuery = '';
let mockDirectoryListings: any[] = [];
jest.mock('@/shared/api/localDirectory', () => ({
  useLocalDirectory: (filters: unknown, enabled: boolean) => ({
    data: enabled ? { pages: [{ data: mockDirectoryListings }] } : undefined,
    hasNextPage: false,
  }),
}));
jest.mock('@/shared/hooks/useDebouncedValue', () => ({
  useDebouncedValue: (value: string) => value,
}));
jest.mock('@/features/needs/screens/LocalDirectoryScreen', () => ({
  ListingCard: (props: any) => require('react').createElement('directory-doctor', props),
  ListingDetails: (props: any) => require('react').createElement('directory-details', props),
}));
const mockRefetchService = jest.fn();
let mockServiceAd: { id: string; title: string; imageUrl: string } | null;
jest.mock('@/shared/api/serviceDetail', () => ({
  useServiceDetail: (id: string) => ({
    ad: id === 'health.doctors' ? mockServiceAd : null,
    refetch: mockRefetchService,
    isRefetching: false,
  }),
}));
let mockMarketplaceUsesApi = true;
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, setOptions: jest.fn() }),
  useRoute: () => ({
    params: { treeId: 'health', categoryId: mockCategoryId },
  }),
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/shared/hooks/useSearchScrollRestoration', () => ({
  useSearchScrollRestoration: () => ({
    searchQuery: mockSearchQuery,
    onChangeText: jest.fn(),
  }),
}));
jest.mock('@/shared/api/marketplaceHooks', () => ({
  isMarketplaceProviderId: () => true,
  get marketplaceUsesApi() { return mockMarketplaceUsesApi; },
  useMarketplaceProvidersQuery: jest.fn(() => ({ data: mockProviders })),
}));
jest.mock('@/shared/navigation/businessNavigation', () => ({
  navigateToProvider: (nav: any, id: string, categoryId: string) =>
    nav.navigate('BusinessProfile', { providerId: id, categoryId }),
}));
jest.mock('@/shared/components/ScreenContainer', () => ({
  ScreenContainer: ({ children, refreshControl }: any) => <>{refreshControl}{children}</>,
}));
jest.mock('@/shared/components/HealthScreenShell', () => ({
  HealthScreenShell: ({ children, refreshControl }: any) => <>{refreshControl}{children}</>,
}));
jest.mock('@/shared/components/SearchBar', () => ({
  SearchBar: (props: any) => require('react').createElement('search-input', props),
}));
jest.mock('@/shared/components/EmptyState', () => ({
  EmptyState: (props: any) => require('react').createElement('empty-state', props),
}));
jest.mock('@/shared/components/SectionHeader', () => ({
  SectionHeader: (props: any) => require('react').createElement('section-header', props),
}));
jest.mock('@/shared/components/FilterPills', () => ({
  FilterPills: (props: any) => require('react').createElement('filter-pills', props),
}));
jest.mock('@/shared/components/Button', () => ({
  Button: (props: any) => require('react').createElement('directory-button', props),
}));
jest.mock('@/features/services/components/ServiceCategoryGrid', () => ({
  ServiceCategoryGrid: (props: any) =>
    require('react').createElement('specialty-grid', props),
}));
jest.mock('@/features/services/components/ProviderCard', () => ({
  ProviderCard: (props: any) => require('react').createElement('provider-card', props),
}));
jest.mock('@/features/services/components/EventCard', () => ({
  EventCard: () => null,
}));
jest.mock('@/features/services/components/CourseCard', () => ({
  CourseCard: () => null,
}));
jest.mock('@/features/services/components/ProductCard', () => ({
  ProductCard: () => null,
}));
let tree: Renderer.ReactTestRenderer;
beforeEach(() => {
  mockCategoryId = 'health.doctors';
  mockProviders = [];
  mockSearchQuery = '';
  mockDirectoryListings = [];
  mockServiceAd = null;
  mockRefetchService.mockClear();
  mockMarketplaceUsesApi = true;
  mockNavigate.mockClear();
});
const bundledCatalog = getCatalogSnapshot();
afterEach(() => {
  Renderer.act(() => tree?.unmount());
  setCatalogSnapshot(bundledCatalog);
});
function render() {
  Renderer.act(() => {
    tree = Renderer.create(<ServiceCategoryScreen />);
  });
}
test('shows published directory doctors in Doctors and opens their details', () => {
  mockDirectoryListings = [{ id: 'practice-1', name: 'Dr Example', kind: 'practice' }];
  render();
  const doctor = tree.root.findByType('directory-doctor' as any);
  expect(doctor.props.listing.name).toBe('Dr Example');
  expect(tree.root.findAllByType('empty-state' as any)).toHaveLength(0);
  Renderer.act(() => doctor.props.onPress());
  expect(tree.root.findByType('directory-details' as any).props.listing.id).toBe('practice-1');
});
test('Doctors skips specialties and shows real provider cards with normal search and near-you filters', () => {
  mockProviders = [
    {
      id: 'approved-doctor',
      name: 'Doctor',
      type: 'doctor',
      location: { city: 'Chennai', area: 'Anna Nagar' },
    },
  ];
  render();
  expect(useMarketplaceProvidersQuery).toHaveBeenCalledWith({
    categoryId: 'health.doctors',
    limit: 50,
  });
  expect(tree.root.findAllByType('specialty-grid' as any)).toHaveLength(0);
  expect(tree.root.findByType('search-input' as any).props.placeholder).toBe(
    'Search Hospital & Doctors',
  );
  expect(tree.root.findByType('filter-pills' as any).props.activeId).toBe(
    'near',
  );
  const card = tree.root.findByType('provider-card' as any);
  expect(card.props.provider.id).toBe('approved-doctor');
  Renderer.act(() => card.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', {
    providerId: 'approved-doctor',
    categoryId: 'health.doctors',
  });
});
test('applies a PIN without accessing GPS and limits the next search to the selected radius', async () => {
  render();
  const showLocation=()=>Renderer.act(()=>tree.root.findByType('filter-pills' as any).props.onChange('near'));
  showLocation();
  const field=()=>tree.root.findByProps({accessibilityLabel:'City, area or PIN'});
  Renderer.act(()=>field().props.onChangeText('605001'));
  Renderer.act(()=>field().props.onSubmitEditing());
  expect(mockGetPosition).not.toHaveBeenCalled();
  expect(useMarketplaceProvidersQuery).toHaveBeenLastCalledWith(expect.objectContaining({
    discovery:expect.objectContaining({areaLabel:'605001',sort:'relevance'}),
  }));
  showLocation();
  const point={latitude:11.93,longitude:79.83};
  mockGetPosition.mockResolvedValueOnce(point);
  Renderer.act(()=>tree.root.findAllByType('filter-pills' as any)[1].props.onChange('10'));
  const share=tree.root.findAllByProps({accessibilityRole:'button'}).find(el=>el.props.children?.props?.children==='Share location and search');
  await Renderer.act(async()=>{await share!.props.onPress();});
  expect(useMarketplaceProvidersQuery).toHaveBeenLastCalledWith(expect.objectContaining({
    discovery:expect.objectContaining({position:point,radiusKm:10,sort:'closest',areaLabel:undefined}),
  }));
});
test('Doctors without results shows the normal nearby empty state, never the specialty grid', () => {
  render();
  expect(tree.root.findByType('empty-state' as any).props.title).toBe(
    'No providers listed yet',
  );
  expect(tree.root.findAllByType('specialty-grid' as any)).toHaveLength(0);
});
test('opening a doctor video starts at the tapped row in the filtered video order', () => {
  mockSearchQuery = 'clinic';
  mockProviders = [
    { id: 'first', name: 'First Clinic', video: 'first.mp4' },
    { id: 'photo', name: 'Photo Clinic' },
    { id: 'selected', name: 'Selected Clinic', video: 'selected.mp4' },
    { id: 'hidden', name: 'Dentist', video: 'hidden.mp4' },
    { id: 'last', name: 'Last Clinic', video: 'last.mp4' },
  ].map(({ id, name, video }) => ({ id, name, introVideoUrl: video, imageUrl: `${id}.jpg`, location: {} }));
  render();
  const card = tree.root.findAllByType('provider-card' as any)
    .find(node => node.props.provider.id === 'selected');
  Renderer.act(() => card!.props.onPlayVideo('selected'));
  expect(mockNavigate).toHaveBeenCalledWith('ProviderVideos', {
    initialIndex: 1,
    videos: [
      { id: 'first', name: 'First Clinic', url: 'first.mp4', poster: 'first.jpg' },
      { id: 'selected', name: 'Selected Clinic', url: 'selected.mp4', poster: 'selected.jpg' },
      { id: 'last', name: 'Last Clinic', url: 'last.mp4', poster: 'last.jpg' },
    ],
  });
});
test('other health services keep their direct provider-list behavior', () => {
  mockCategoryId = 'health.physiotherapist';
  render();
  expect(tree.root.findByType('search-input' as any).props.placeholder).toBe(
    'Search Physiotherapy',
  );
  expect(tree.root.findAllByType('specialty-grid' as any)).toHaveLength(0);
});
test('a school-tuition provider can be searched by subject and opens the exact offer', () => {
  mockCategoryId = 'course.school_tuition';
  mockSearchQuery = 'mathematics';
  mockProviders = [{
    id: 'tuition-provider',
    name: 'Learning Centre',
    categoryIds: ['course.other', 'course.school_tuition'],
    matchedCategoryId: 'course.school_tuition',
    serviceDetails: { templateId: 'tuition', facts: { subjects: 'Mathematics' } },
    location: {},
  }];
  render();
  const card = tree.root.findByType('provider-card' as any);
  Renderer.act(() => card.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', {
    providerId: 'tuition-provider',
    categoryId: 'course.school_tuition',
  });
});

test.each(getAllCategories())('opens the published service $id', category => {
  mockCategoryId = category.id;
  render();
  expect(tree.root.findByType('search-input' as any).props.placeholder)
    .toContain(category.name);
  if (category.treeId === 'entertainment') {
    expect(tree.root.findByType('filter-pills' as any).props.accent).toBe('#E11D48');
  }
});

test('uses the catalog accent for a newly published service tree', () => {
  setCatalogSnapshot({
    ...bundledCatalog,
    trees: [...bundledCatalog.trees, {
      id: 'custom-services', name: 'Custom services', status: 'published', sortOrder: 100, accentColor: '#654321',
    }],
    categories: [...bundledCatalog.categories, {
      id: 'custom-services.first', treeId: 'custom-services', name: 'First service', status: 'published', sortOrder: 0,
    }],
  });
  mockCategoryId = 'custom-services.first';
  render();
  expect(tree.root.findByType('filter-pills' as any).props.accent).toBe('#654321');
});

test.each(['event_booking', 'product_purchase', 'course_enrollment', 'property_enquiry'])(
  'uses the live catalog offering for %s categories',
  actionType => {
    const category = getAllCategories().find(candidate => candidate.actionType === actionType)!;
    mockCategoryId = category.id;
    mockProviders = [{
      id: 'live-listing',
      name: 'Published business',
      categoryIds: [category.id],
      matchedCategoryId: category.id,
      location: {},
    }];
    render();
    const card = tree.root.findByType('provider-card' as any);
    Renderer.act(() => card.props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', {
      providerId: 'live-listing',
      categoryId: category.id,
    });
  },
);


test('shows the confirmed service ad, leaves other services without a slot, and collapses it after refresh', () => {
  mockServiceAd = { id: 'banner', title: 'Live banner', imageUrl: 'https://example.test/banner.jpg' };
  render();
  const slots = () => tree.root.findAllByProps({ testID: 'service-ad' });
  expect(slots().length).toBeGreaterThan(0);
  mockCategoryId = 'health.physiotherapist';
  Renderer.act(() => tree.update(<ServiceCategoryScreen />));
  expect(slots()).toHaveLength(0);
  mockCategoryId = 'health.doctors';
  Renderer.act(() => tree.update(<ServiceCategoryScreen />));
  expect(slots().length).toBeGreaterThan(0);
  Renderer.act(() => tree.root.findByType(RefreshControl).props.onRefresh());
  expect(mockRefetchService).toHaveBeenCalledTimes(1);
  mockServiceAd = null;
  Renderer.act(() => tree.update(<ServiceCategoryScreen />));
  expect(slots()).toHaveLength(0);
});

test('collapses the ad slot when the banner image cannot load', () => {
  mockServiceAd = { id: 'banner', title: 'Live banner', imageUrl: 'https://example.test/banner.jpg' };
  render();
  const image = tree.root.findAllByType(Image).find(node => node.props.accessibilityLabel === 'Live banner');
  Renderer.act(() => image!.props.onError());
  expect(tree.root.findAllByProps({ testID: 'service-ad' })).toHaveLength(0);
});
