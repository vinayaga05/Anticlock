jest.mock('react-native-maps',()=>({__esModule:true,default:'native-map',Marker:'map-marker',PROVIDER_GOOGLE:'google'}));
jest.mock('@/shared/api/serviceDirectory', () => ({ useDirectoryAreas:()=>({data:[]}), useServiceDirectory: () => ({data: {pages: [{data: [], total: 0}]}}) }));
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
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
const mockPlace = jest.fn();
jest.mock('@/features/provider-onboarding/utils/placeSearch', () => ({
  reversePlace:async()=>({state:'Tamil Nadu',district:'Chennai'}),
  searchPlace: (area:string) => mockPlace(area),
}));
jest.mock('@/features/business-profile/businessLocation', () => ({
  locateBusinessViewer: () => mockGetPosition(),
}));
let mockCategoryId = 'health.doctors';
let mockProviders: any[] = [];
let mockSearchQuery = '';
let mockRouteQuery: string | undefined;
let mockDirectoryListings: any[] = [];
const mockRefetchDoctors = jest.fn();
let mockMapped: any[] = [];
const mockDirectoryParams = jest.fn();
jest.mock('@/shared/api/localDirectory', () => ({
  useMappedDoctorPractices: (enabled: boolean) => ({ data: enabled ? mockMapped : undefined, refetch: jest.fn() }),
  useLocalDirectory: (filters: unknown, enabled: boolean) => ({
    input: mockDirectoryParams(filters, enabled),
    data: enabled ? { pages: [{ data: mockDirectoryListings }] } : undefined,
    hasNextPage: false,
    refetch: mockRefetchDoctors,
  }),
}));
jest.mock('@/shared/hooks/useDebouncedValue', () => ({
  useDebouncedValue: (value: string) => value,
}));
jest.mock('@/features/needs/components/DirectoryDoctorCard', () => ({
  DirectoryDoctorCard: (props: any) => require('react').createElement('directory-doctor', props),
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
    params: { treeId: 'health', categoryId: mockCategoryId, q: mockRouteQuery },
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
  mockRouteQuery = undefined;
  mockDirectoryListings = [];
  mockMapped = [];
  mockGetPosition.mockReset().mockReturnValue(new Promise(() => {}));
  mockPlace.mockReset().mockReturnValue(new Promise(() => {}));
  mockServiceAd = null;
  mockRefetchService.mockClear();
  mockRefetchDoctors.mockClear();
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
  expect(tree.root.findAllByType('empty-state' as any)).toHaveLength(0);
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
    'Search Hospital & Doctors',
  );
  expect(tree.root.findAllByType('filter-pills' as any)[0].props.activeId).toBe(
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
test('applies a PIN without another GPS request and limits the next search to the selected radius', async () => {
  render();
  const showLocation=()=>Renderer.act(()=>tree.root.findAllByType('filter-pills' as any)[0].props.onChange('near'));
  showLocation();
  Renderer.act(()=>tree.root.findByProps({title:'City, PIN or radius'}).props.onPress());
  const field=()=>tree.root.findByProps({accessibilityLabel:'City, area or PIN'});
  Renderer.act(()=>field().props.onChangeText('605001'));
  Renderer.act(()=>field().props.onSubmitEditing());
  expect(mockGetPosition).toHaveBeenCalledTimes(1);
  expect(mockPlace).toHaveBeenCalledWith('605001, India');
  expect(useMarketplaceProvidersQuery).toHaveBeenLastCalledWith(expect.objectContaining({
    discovery:expect.objectContaining({areaLabel:'605001',sort:'relevance'}),
  }));
  showLocation();
  Renderer.act(()=>tree.root.findByProps({title:'City, PIN or radius'}).props.onPress());
  const point={latitude:11.93,longitude:79.83};
  mockGetPosition.mockResolvedValueOnce(point);
  Renderer.act(()=>tree.root.findAllByType('filter-pills' as any).slice(-1)[0].props.onChange('10'));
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
  Renderer.act(()=>tree.root.findAllByType('filter-pills' as any)[0].props.onChange('near'));
  Renderer.act(()=>tree.root.findByProps({accessibilityLabel:'District'}).props.onChangeText('chennai'));
  Renderer.act(()=>tree.root.findByProps({accessibilityLabel:'Ward number or LGD code'}).props.onChangeText('0123'));
  Renderer.act(()=>tree.root.findByProps({title:'Apply filters'}).props.onPress());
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
  const select = (id: string) => Renderer.act(() => tree.root.findAllByType('filter-pills' as any)[0].props.onChange(id));
  render();
  expect(ids()).toEqual([]);
  await Renderer.act(async () => resolvePosition({latitude:13.06, longitude:80.26}));
  expect(ids()).toEqual(['1','0']);
  mockPlace.mockResolvedValueOnce({latitude:13.04, longitude:80.26});
  select('near');
  Renderer.act(()=>tree.root.findByProps({title:'City, PIN or radius'}).props.onPress());
  const input = () => tree.root.findByProps({accessibilityLabel:'City, area or PIN'});
  Renderer.act(() => input().props.onChangeText('Chennai'));
  await Renderer.act(async () => input().props.onSubmitEditing());
  expect(ids()).toEqual(['0','1']);
  select('near');
  expect(tree.root.findByProps({accessibilityLabel:'District'}).props.value).toBe('Chennai');
  Renderer.act(() => tree.root.findByProps({accessibilityLabel:'Ward number or LGD code'}).props.onChangeText('123'));
  Renderer.act(() => tree.root.findByProps({title:'Apply filters'}).props.onPress());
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
  const options = tree.root.findAllByType('filter-pills' as any)[1];
  Renderer.act(() => options.props.onChange('cardiology'));
  expect(tree.root.findByType('directory-doctor' as any).props.listing.id).toBe(
    '1',
  );
  Renderer.act(() =>
    tree.root.findByProps({ accessibilityLabel: 'Show map' }).props.onPress(),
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
test('plumber has no specialist selector', () => {
  mockCategoryId = 'home.plumber';
  render();
  expect(tree.root.findAllByType('filter-pills' as any)).toHaveLength(1);
});
