jest.mock('react-native-maps',()=>({__esModule:true,default:'native-map',Marker:'map-marker',PROVIDER_GOOGLE:'google'}));
jest.mock('@/features/jobs/JobsRoutes', () => ({
  JobsEntryRoute: (props: unknown) => require('react').createElement('jobs-entry', props),
}));
jest.mock('@/shared/api/serviceDirectory', () => ({
  useDirectoryAreas: () => ({ data: [] }),
  useServiceDirectory: (filters: unknown, enabled = true) => ({
    input: mockServiceDirectoryParams(filters, enabled),
    data: enabled ? { pages: [{ data: mockServiceDirectoryRows, total: mockServiceDirectoryRows.length }] } : undefined,
    ...mockHospitalPaging,
    refetch: jest.fn(),
    fetchNextPage: mockFetchHospitals,
  }),
}));
jest.mock('@/shared/api/healthcareOffers', () => ({
  useHealthcareOffers: (filters: unknown) => ({
    data: mockHealthcareOffers(filters),
    refetch: jest.fn(),
  }),
}));
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/PaginationLoader', () => ({ PaginationLoader: 'pagination-loader' }));
jest.mock('@/shared/location/LocationPicker', () => ({
  LocationPicker: (props: any) => require('react').createElement('location-picker', props, props.footer),
}));
jest.mock('@/features/assistant/search/SearchFilterChips', () => ({ SearchFilterChips: () => null }));
jest.mock('@/features/assistant/search/providerSearch', () => ({
  filterProviderResults: (providers: unknown[]) => providers,
  useProvidersAvailableToday: () => ({}),
}));
jest.mock('@/features/assistant/search/useGenieScreen', () => ({ useGenieScreen: () => undefined }));
import React from 'react';
import Renderer from 'react-test-renderer';
import { Alert, Image, RefreshControl, ScrollView, Text } from 'react-native';
import type { HealthcareOffer } from '@anticlock/contracts';
import { ServiceCategoryScreen } from './ServiceCategoryScreen';
import { useMarketplaceProvidersQuery } from '@/shared/api/marketplaceHooks';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';
import { PaginationLoader } from '@/shared/components/PaginationLoader';
import { getAllCategories } from '@/shared/data/services';
import { getCatalogSnapshot, setCatalogSnapshot } from '@/shared/data/services/catalogState';
import { findLocationDistrict, locationSelection } from '@/shared/location/locationData';
const mockNavigate = jest.fn();
const mockGetPosition = jest.fn();
const mockPlace = jest.fn();
const mockServiceDirectoryParams = jest.fn();
const mockFetchHospitals = jest.fn();
let mockHospitalPaging: Record<string, boolean>;
const mockHealthcareOffers = jest.fn<HealthcareOffer[], [unknown]>();
let mockServiceDirectoryRows: Array<{
  id: string;
  name: string;
  categoryId: string;
  googleDetails?: { rating: number };
}> = [];
jest.mock('@/features/provider-onboarding/utils/placeSearch', () => ({
  reversePlace:async()=>({state:'Tamil Nadu',district:'Chennai'}),
  searchPlace: (area:string) => mockPlace(area),
}));
jest.mock('@/features/business-profile/businessLocation', () => ({
  locateBusinessViewer: () => mockGetPosition(),
}));
jest.mock('@/features/provider-onboarding/utils/deviceLocation', () => ({
  readCurrentPosition: () => mockGetPosition(),
}));
let mockCategoryId = 'health.doctors';
let mockRecruitmentDirectory = false;
let mockProviders: any[] = [];
let mockSearchQuery = '';
let mockRouteQuery: string | undefined;
let mockDirectoryListings: any[] = [];
const mockRefetchDoctors = jest.fn();
const mockFetchDoctors = jest.fn();
let mockDoctorPaging: Record<string, boolean>;
let mockMapped: any[] = [];
const mockDirectoryParams = jest.fn();
jest.mock('@/shared/api/localDirectory', () => ({
  useMappedDoctorPractices: (enabled: boolean) => ({ data: enabled ? mockMapped : undefined, refetch: jest.fn() }),
  useLocalDirectory: (filters: unknown, enabled: boolean) => ({
    input: mockDirectoryParams(filters, enabled),
    data: enabled ? { pages: [{ data: mockDirectoryListings }] } : undefined,
    hasNextPage: false,
    ...mockDoctorPaging,
    refetch: mockRefetchDoctors,
    fetchNextPage: mockFetchDoctors,
  }),
}));
jest.mock('@/shared/hooks/useDebouncedValue', () => ({
  useDebouncedValue: (value: string) => value,
}));
jest.mock('@/features/needs/components/DirectoryDoctorCard', () => ({
  DirectoryDoctorCard: (props: any) => require('react').createElement('directory-doctor', props),
  UnverifiedBadge: () => null,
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
    params: {
      treeId: mockCategoryId === 'home.jobs' ? 'home_services' : 'health',
      categoryId: mockCategoryId,
      q: mockRouteQuery,
      showRecruitmentDirectory: mockRecruitmentDirectory,
    },
  }),
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/shared/hooks/useSearchScrollRestoration', () => ({
  useSearchScrollRestoration: (initial: string) =>
    jest.requireActual('@/shared/hooks/useSearchScrollRestoration')
      .useSearchScrollRestoration(initial || mockSearchQuery),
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
jest.mock('@/shared/components/KeyboardAwareScrollView', () => ({
  KeyboardAwareScrollView: require('react-native').ScrollView,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@/shared/components/HealthScreenShell', () => ({
  HealthScreenShell: ({ children, refreshControl }: any) => <>{refreshControl}{children}</>,
}));
jest.mock('@/shared/components/SearchBar', () => ({
  SearchBar: (props: any) => require('react').createElement('search-input', props),
}));
jest.mock('@/shared/components/PaginationLoader', () => ({
  PaginationLoader: (props: any) => require('react').createElement('pagination-loader', props),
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
  ProviderCardLayout: (props: any) => require('react').createElement('provider-card-layout', props),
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
  mockRecruitmentDirectory = false;
  mockProviders = [];
  mockSearchQuery = '';
  mockRouteQuery = undefined;
  mockDirectoryListings = [];
  mockMapped = [];
  mockGetPosition.mockReset().mockReturnValue(new Promise(() => {}));
  mockPlace.mockReset().mockReturnValue(new Promise(() => {}));
  mockServiceAd = null;
  mockRefetchService.mockClear();
  mockRefetchDoctors.mockClear();
  mockFetchDoctors.mockClear();
  mockFetchHospitals.mockClear();
  mockDoctorPaging = {};
  mockHospitalPaging = {};
  mockMarketplaceUsesApi = true;
  mockNavigate.mockClear();
  mockServiceDirectoryRows = [];
  mockServiceDirectoryParams.mockClear();
  mockHealthcareOffers.mockReset().mockReturnValue([]);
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
test('opens Knock Jobs from Job Opportunities and retains the recruitment directory route', () => {
  mockCategoryId = 'home.jobs';
  mockRouteQuery = 'Designer';
  render();
  expect(tree.root.findByType('jobs-entry' as any).props.params.q).toBe('Designer');

  mockRecruitmentDirectory = true;
  Renderer.act(() => tree.update(<ServiceCategoryScreen />));
  expect(tree.root.findAllByType('jobs-entry' as any)).toHaveLength(0);
  expect(tree.root.findByType('search-input' as any).props.placeholder).toBe('Search Job Opportunities');
});
function press(testID: string) {
  Renderer.act(() => tree.root.findAllByProps({ testID })[0].props.onPress());
}
function showLocation() {
  press('healthcare-location');
}
const locationPicker = () => tree.root.findAllByType('location-picker' as any).at(-1)!;
const pressLocationButton = (title: string) =>
  Renderer.act(() => tree.root.findByProps({ title }).props.onPress());
const chooseTypedWard = (code: string) => {
  Renderer.act(() => locationPicker().props.onBrowse(findLocationDistrict('Chennai')));
  pressLocationButton('Enter a ward or LGD code');
  Renderer.act(() => tree.root.findByProps({ accessibilityLabel: 'Ward number or LGD code' }).props.onChangeText(code));
  pressLocationButton('Apply ward filter');
};
test('a new service link replaces the previous category search on the same screen', () => {
  mockCategoryId = 'rooms.cake_sweet_stall';
  mockRouteQuery = 'Adyar';
  render();
  const search = () => tree.root.findByType('search-input' as any).props;
  expect(search().value).toBe('Adyar');
  Renderer.act(() => search().onChangeText('Local edit'));
  expect(search().value).toBe('Local edit');
  mockCategoryId = 'rooms.hotel';
  mockRouteQuery = 'Taj';
  Renderer.act(() => tree.update(<ServiceCategoryScreen />));
  expect(search().value).toBe('Taj');
});
test('shows published directory doctors in Doctors and opens their details', () => {
  mockDirectoryListings = [{ id: 'practice-1', name: 'Dr Example', kind: 'practice' }];
  render();
  const doctor = tree.root.findByType('directory-doctor' as any);
  expect(doctor.props.listing.name).toBe('Dr Example');
  expect(tree.root.findAllByType(DirectoryFeedback)).toHaveLength(0);
  Renderer.act(() => doctor.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('DirectoryDoctorProfile', {
    listing: mockDirectoryListings[0],
  });
  Renderer.act(() => tree.root.findByType(RefreshControl).props.onRefresh());
  expect(mockRefetchDoctors).toHaveBeenCalledTimes(1);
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
    'Search doctors or hospitals',
  );
  expect(tree.root.findAllByType('filter-pills' as any)).toHaveLength(0);
  const card = tree.root.findByType('provider-card' as any);
  expect(card.props.provider.id).toBe('approved-doctor');
  Renderer.act(() => card.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', {
    providerId: 'approved-doctor',
    categoryId: 'health.doctors',
  });
});

test('puts search above the location and keeps quick filters on one horizontal rail', () => {
  render();
  const controlsInOrder = tree.root.findAll(node =>
    node.type === ('search-input' as any) || node.props.testID === 'healthcare-location',
  );
  expect(controlsInOrder[0].props.placeholder).toBe('Search doctors or hospitals');
  expect(controlsInOrder[1].props.testID).toBe('healthcare-location');

  const rail = tree.root.findAllByType(ScrollView).find(
    node => node.props.testID === 'healthcare-quick-filters',
  );
  expect(rail?.props.horizontal).toBe(true);
  expect(rail?.findAllByProps({ testID: 'healthcare-filter-sort' }).length).toBeGreaterThan(0);
  expect(rail?.findAllByProps({ testID: 'healthcare-filter-offers' }).length).toBeGreaterThan(0);
  expect(rail?.findAllByProps({ testID: 'healthcare-filter-price' }).length).toBeGreaterThan(0);

  press('healthcare-filter-sort');
  expect(tree.root.findByType('filter-pills' as any).props.activeId).toBe('near');
  press('healthcare-filter-rating');
  const ratingSelected = () => tree.root.findAllByProps({ testID: 'healthcare-filter-rating' })[0].props.accessibilityState.selected;
  expect(ratingSelected()).toBe(true);
  expect(useMarketplaceProvidersQuery).toHaveBeenCalledWith(expect.objectContaining({
    discovery: expect.objectContaining({ sort: 'rating' }),
  }));
  press('healthcare-filter-rating');
  expect(ratingSelected()).toBe(false);
});

test('Hospitals tab queries hospitals and opens the surfaced directory entry', () => {
  mockDirectoryListings = [{ id: 'practice-1', name: 'Directory doctor', kind: 'practice' }];
  mockServiceDirectoryRows = [{ id: 'hospital-1', name: 'Directory hospital', categoryId: 'health.hospitals' }];
  render();
  press('healthcare-scope-hospitals');
  expect(mockServiceDirectoryParams).toHaveBeenLastCalledWith(
    expect.objectContaining({ categoryId: 'health.hospitals' }), true,
  );
  expect(tree.root.findAllByType('directory-doctor' as any)).toHaveLength(0);
  const hospital = tree.root.findAllByType('provider-card-layout' as any)
    .find(node => node.props.name === 'Directory hospital');
  expect(hospital).toBeDefined();
  Renderer.act(() => hospital!.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('DirectoryServiceProfile', { id: 'hospital-1' });
});

test('All uses a hospital feed rating without duplicating the matching practice or changing its destination', () => {
  mockDirectoryListings = [
    { id: 'unrated', name: 'Unrated practice', rating: null },
    { id: 'rated', name: 'Rated practice', rating: 4.1 },
    { id: 'same-record', name: 'Mapped hospital', rating: null },
  ];
  mockServiceDirectoryRows = [{
    id: 'same-record',
    name: 'Mapped hospital',
    categoryId: 'health.hospitals',
    googleDetails: { rating: 4.9 },
  }];
  render();
  press('healthcare-filter-rating');
  const cards = tree.root.findAllByType('directory-doctor' as any);
  expect(cards.map(card => card.props.listing.id)).toEqual(['same-record', 'rated', 'unrated']);
  expect(tree.root.findAllByType('provider-card-layout' as any)).toHaveLength(0);
  Renderer.act(() => cards[0].props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('DirectoryDoctorProfile', {
    listing: mockDirectoryListings[2], distanceKm: undefined,
  });
});

test('All promotes a practice when its card resolves a Google rating', () => {
  mockDirectoryListings = [
    { id: 'unrated', name: 'Unrated practice', rating: null },
    { id: 'google-only', name: 'Google-rated practice', rating: null },
  ];
  render();
  press('healthcare-filter-rating');
  const cards = () => tree.root.findAllByType('directory-doctor' as any);
  expect(cards().map(card => card.props.listing.id)).toEqual(['unrated', 'google-only']);
  Renderer.act(() => cards()[1].props.onGoogleRating('google-only', 4.7));
  expect(cards().map(card => card.props.listing.id)).toEqual(['google-only', 'unrated']);
});

test('surfaces the query’s provider offers with their published terms', async () => {
  const offer: HealthcareOffer = {
    id: 'known-offer',
    providerId: 'clinic-id',
    categoryId: 'health.doctors',
    providerName: 'Published clinic',
    title: 'Consultation offer',
    terms: 'Applies to eligible consultations',
    badge: '₹150 off',
    imageUrl: 'https://example.test/clinic.jpg',
    endsAt: '2030-01-01T00:00:00.000Z',
  };
  mockGetPosition.mockResolvedValueOnce({ latitude: 13.038, longitude: 80.26 });
  mockHealthcareOffers.mockReturnValue([offer]);
  await Renderer.act(async () => { tree = Renderer.create(<ServiceCategoryScreen />); });
  expect(mockHealthcareOffers).toHaveBeenLastCalledWith(expect.objectContaining({
    enabled: true, latitude: 13.038, longitude: 80.26, search: undefined,
  }));
  const featuredRail = tree.root.findAllByType(ScrollView).find(
    node => node.props.horizontal && node.props.testID !== 'healthcare-quick-filters',
  );
  Renderer.act(() => featuredRail!.props.onLayout({ nativeEvent: { layout: { width: 350 } } }));
  expect(tree.root.findAllByType(Image).map(image => image.props.source.uri)).toContain(offer.imageUrl);

  const featured = tree.root.findAllByProps({ accessibilityLabel: 'View all nearby offers' })[0];
  Renderer.act(() => featured.props.onPress());

  expect(tree.root.findAllByProps({ testID: 'healthcare-filter-offers' })[0].props.accessibilityState.selected).toBe(true);
  expect(tree.root.findAllByType(Image).map(image => image.props.source.uri)).toContain(offer.imageUrl);
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Book visit, Published clinic' })).toHaveLength(0);
  expect(tree.root.findAllByType(Text).map(node => node.props.children).flat()).toContain('₹150 off');
  const offerButton = tree.root.findAllByProps({ accessibilityLabel: 'View offer, Published clinic, Consultation offer' })[0];
  const details = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    Renderer.act(() => offerButton.props.onPress());
    expect(details).toHaveBeenCalledWith(offer.title, offer.terms, expect.any(Array));
  } finally {
    details.mockRestore();
  }
});

test('the Offers filter uses an empty state when the query has no active offers', async () => {
  mockGetPosition.mockResolvedValueOnce({ latitude: 13.038, longitude: 80.26 });
  await Renderer.act(async () => { tree = Renderer.create(<ServiceCategoryScreen />); });
  expect(tree.root.findAllByProps({ accessibilityLabel: 'View all nearby offers' })).toHaveLength(0);
  press('healthcare-filter-offers');
  expect(tree.root.findByType(DirectoryFeedback).props.title).toMatch(/no.*offers/i);
});

test('applies a PIN without another GPS request and limits the next search to the selected radius', async () => {
  render();
  showLocation();
  pressLocationButton('City, PIN or radius');
  pressLocationButton('Enter another city or PIN');
  const field=()=>tree.root.findByProps({accessibilityLabel:'City, area or PIN'});
  Renderer.act(()=>field().props.onChangeText('605001'));
  Renderer.act(()=>field().props.onSubmitEditing());
  expect(mockGetPosition).toHaveBeenCalledTimes(1);
  expect(mockPlace).toHaveBeenCalledWith('605001, India');
  expect(useMarketplaceProvidersQuery).toHaveBeenLastCalledWith(expect.objectContaining({
    discovery:expect.objectContaining({areaLabel:'605001',sort:'relevance'}),
  }));
  showLocation();
  pressLocationButton('City, PIN or radius');
  const point={latitude:11.93,longitude:79.83};
  mockGetPosition.mockResolvedValueOnce(point);
  Renderer.act(()=>tree.root.findAllByType('filter-pills' as any).slice(-1)[0].props.onChange('10'));
  await Renderer.act(async () => {
    const props = locationPicker().props;
    const resolved = await props.locate();
    expect(resolved.status).toBe('resolved');
    expect(useMarketplaceProvidersQuery).toHaveBeenLastCalledWith(expect.objectContaining({
      discovery: expect.objectContaining({ areaLabel: '605001' }),
    }));
    props.onSelect(resolved.selection);
  });
  expect(useMarketplaceProvidersQuery).toHaveBeenLastCalledWith(expect.objectContaining({
    discovery:expect.objectContaining({position:point,radiusKm:10,sort:'closest',areaLabel:undefined}),
  }));
});
test('Doctors without results shows the normal nearby empty state, never the specialty grid', () => {
  render();
  expect(tree.root.findByType(DirectoryFeedback).props.title).toMatch(/^No providers listed/);
  expect(tree.root.findAllByType('specialty-grid' as any)).toHaveLength(0);
});
test('Healthcare preloads at the list end, keeps rows visible, and retries only the failed source', () => {
  mockDirectoryListings = [{ id: 'practice-1', name: 'Dr Example', kind: 'practice' }];
  mockDoctorPaging = { hasNextPage: true };
  mockHospitalPaging = { hasNextPage: true };
  render();
  const scrollTo = (y: number) => {
    const scroll = tree.root.findAllByType(ScrollView).find(node => node.props.onContentSizeChange)!;
    Renderer.act(() => scroll.props.onScroll({ nativeEvent: {
      contentOffset: { x: 0, y }, contentSize: { width: 390, height: 1600 },
      layoutMeasurement: { width: 390, height: 800 },
    } }));
  };
  scrollTo(500);
  expect(mockFetchDoctors).not.toHaveBeenCalled();
  scrollTo(700);
  expect(mockFetchDoctors).toHaveBeenCalledWith({ cancelRefetch: false });
  expect(mockFetchHospitals).toHaveBeenCalledWith({ cancelRefetch: false });

  mockDoctorPaging = { hasNextPage: true, isFetching: true, isFetchingNextPage: true };
  Renderer.act(() => tree.update(<ServiceCategoryScreen />));
  expect(tree.root.findByType(PaginationLoader).props.label).toBe('Loading more healthcare results…');
  expect(tree.root.findAllByType('directory-doctor' as any)).toHaveLength(1);
  scrollTo(720);
  expect(mockFetchDoctors).toHaveBeenCalledTimes(1);

  mockDoctorPaging = { hasNextPage: true, isFetchNextPageError: true };
  Renderer.act(() => tree.update(<ServiceCategoryScreen />));
  scrollTo(740);
  expect(mockFetchDoctors).toHaveBeenCalledTimes(1);
  const error = tree.root.findByType(DirectoryFeedback);
  expect(error.props).toMatchObject({ kind: 'error', compact: true, actionLabel: 'Try again' });
  Renderer.act(() => error.props.onAction());
  expect(mockFetchDoctors).toHaveBeenCalledTimes(2);
  expect(mockFetchHospitals).toHaveBeenCalledTimes(1);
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
  mockRecruitmentDirectory = category.id === 'home.jobs';
  render();
  const placeholder = tree.root.findByType('search-input' as any).props.placeholder;
  if (category.id === 'health.doctors') {
    expect(placeholder).toBe('Search doctors or hospitals');
  } else {
    expect(placeholder).toContain(category.name);
  }
  if (category.treeId === 'entertainment') {
    expect(tree.root.findAllByType('filter-pills' as any)[0].props.accent).toBe('#E11D48');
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
  expect(tree.root.findAllByType('filter-pills' as any)[0].props.accent).toBe('#654321');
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

test('Doctors requests the current location, sorts across both sources and applies district and ward with a name', async () => {
  mockGetPosition.mockResolvedValueOnce({latitude:13.038, longitude:80.26});
  mockSearchQuery='Dr Test';
  mockProviders=[{id:'p',name:'Test',type:'doctor',location:{latitude:13.91,longitude:80.26}}];
  mockMapped=[{id:'mapped',name:'Dr Test',district:'Chennai',category:'Doctors',ward:'123',latitude:13.038,longitude:80.261}];
  mockDirectoryListings=[{id:'registration',name:'Test',district:'Chennai',category:'TNMC registration record'}];
  await Renderer.act(async () => {tree = Renderer.create(<ServiceCategoryScreen />);});
  const cards = () => tree.root.findAll(node=>['provider-card','directory-doctor'].includes(node.type as string));
  expect(cards().map(card=>card.props.provider?.id || card.props.listing.id)).toEqual(['mapped','p','registration']);
  showLocation();
  chooseTypedWard('0123');
  expect(mockDirectoryParams).toHaveBeenLastCalledWith({kind:'practice',q:'Test',district:'Chennai',ward:'123'},true);
  expect(cards().map(card=>card.props.listing.id)).toEqual(['mapped']);
});

test('waits for GPS before first ranking and keeps a manually chosen city when a ward is applied', async () => {
  let resolvePosition!: (point: {latitude: number; longitude: number}) => void;
  mockGetPosition.mockReturnValueOnce(new Promise(resolve => {resolvePosition=resolve;}));
  mockMapped = [13.04, 13.06].map((latitude, i) => ({
    id: String(i), name: 'Doctor ' + i, category: 'Doctors', district: 'Chennai',
    latitude, longitude: 80.26, ward: String(123 + i),
  }));
  const ids = () => tree.root.findAllByType('directory-doctor' as any).map(node => node.props.listing.id);
  render();
  expect(ids()).toEqual([]);
  await Renderer.act(async () => resolvePosition({latitude:13.06, longitude:80.26}));
  expect(ids()).toEqual(['1','0']);
  mockPlace.mockResolvedValueOnce({latitude:13.04, longitude:80.26});
  showLocation();
  pressLocationButton('City, PIN or radius');
  pressLocationButton('Enter another city or PIN');
  const input = () => tree.root.findByProps({accessibilityLabel:'City, area or PIN'});
  Renderer.act(() => input().props.onChangeText('Chennai'));
  await Renderer.act(async () => input().props.onSubmitEditing());
  expect(ids()).toEqual(['0','1']);
  showLocation();
  expect(locationPicker().props.current.district).toBe('Chennai');
  chooseTypedWard('123');
  expect(ids()).toEqual(['0']);
  expect(tree.root.findByType('directory-doctor' as any).props.distanceKm).toBe(0);
  expect(mockGetPosition).toHaveBeenCalledTimes(1);
});

test('location permission denial leaves searchable entries available without distance', async () => {
  mockGetPosition.mockRejectedValueOnce(new Error('denied'));
  mockMapped = [{id:'clinic', name:'Dr Test',category:'Doctors', latitude:13.038,longitude:80.261}];
  await Renderer.act(async () => {tree = Renderer.create(<ServiceCategoryScreen />);});
  expect(tree.root.findByType('directory-doctor' as any).props.distanceKm).toBeUndefined();
});

test('specialist filter uses practice types and opens the same card from a marker', () => {
  mockGetPosition.mockReturnValue(new Promise(() => {}));
  mockSearchQuery = 'Dr';
  mockMapped = ['dentist', 'cardiology'].map((subcategory, i) => ({
    id: String(i),
    category: 'Doctors',
    name: 'Dr ' + i,
    subcategory,
    latitude: 13 + i,
    longitude: 80,
    district: 'Chennai',
  }));
  render();
  press('healthcare-filter-specialty');
  const options = tree.root.findByType('filter-pills' as any);
  Renderer.act(() => options.props.onChange('cardiology'));
  expect(tree.root.findByType('directory-doctor' as any).props.listing.id).toBe(
    '1',
  );
  Renderer.act(() =>
    tree.root.findAllByProps({ accessibilityLabel: 'Show map' })[0].props.onPress(),
  );
  expect(tree.root.findAllByType('directory-doctor' as any)).toHaveLength(0);
  Renderer.act(() =>
    tree.root
      .findByType('map-marker' as any)
      .props.onPress({ stopPropagation: jest.fn() }),
  );
  expect(tree.root.findByType('directory-doctor' as any).props.listing.id).toBe(
    '1',
  );
});
test('Puducherry specialists exclude doctors from other districts', () => {
  mockMapped = [
    { id: 'dentist', name: 'Dental', category: 'Doctors', district: 'Puducherry', subcategory: 'Dentist' },
    { id: 'child', name: 'Child Care', category: 'Doctors', district: 'Puducherry', subcategory: 'Paediatrics' },
    { id: 'cardio', name: 'Heart', category: 'Doctors', district: 'Chennai', subcategory: 'Cardiology' },
  ];
  render();
  showLocation();
  Renderer.act(() => locationPicker().props.onSelect(locationSelection(findLocationDistrict('Pondicherry')!)));
  press('healthcare-filter-specialty');
  const options = tree.root.findByType('filter-pills' as any);
  expect(options.props.pills.map((p: {id: string}) => p.id)).toEqual(['', 'dentist', 'paediatrics']);
  Renderer.act(() => options.props.onChange('dentist'));
  expect(tree.root.findByType('directory-doctor' as any).props.listing.id).toBe('dentist');
});
test('plumber has no specialist selector', () => {
  mockCategoryId = 'home.plumber';
  render();
  expect(tree.root.findAllByType('filter-pills' as any)).toHaveLength(1);
});
