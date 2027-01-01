jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock('@/features/provider-onboarding/utils/placeSearch', () => ({
  reversePlace: (point: { latitude: number; longitude: number }) =>
    mockReverse(point),
}));
jest.mock('@/shared/location/LocationPicker', () => ({
  LocationPicker: (props: any) => require('react').createElement('location-picker', props, props.footer),
}));
jest.mock('react-native-maps', () => ({
  __esModule: true,
  default: 'native-map',
  Marker: 'map-marker',
  PROVIDER_GOOGLE: 'google',
}));
jest.mock('react-native-reanimated', () => ({
  ...require('@/test/componentMocks').reanimatedModule,
  useReducedMotion: () => true,
}));
import React from 'react';
import Renderer from 'react-test-renderer';
import { AppState, Dimensions, Text, View } from 'react-native';
import { ServiceDirectorySection } from './ServiceDirectorySection';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';
import { PaginationLoader } from '@/shared/components/PaginationLoader';
import { ScrollVisibility } from '@/shared/components/ScrollVisibility';
import {
  areaLocationNodes,
  findLocationDistrict,
  locationSelection,
  searchLocations,
  type LocationAreaRow,
  type LocationNode,
} from '@/shared/location/locationData';
const mockReverse = jest.fn(),
  mockNavigate = jest.fn(),
  mockNear = jest.fn(),
  mockFilters = jest.fn();
let mockResult: any;
let mockAreas: object[] = [];
const fixtureAreas = [
  { ward: '138', latitude: 13, longitude: 80 },
  { ward: '139' },
  { searchArea: 'Adyar', latitude: 13.1, longitude: 80.2 },
];
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('@/shared/components/SectionHeader', () => ({
  SectionHeader: () => null,
}));
jest.mock('@/shared/components/Button', () => ({
  Button: (p: any) => require('react').createElement('directory-button', p),
}));
jest.mock('@/features/services/components/ProviderCard', () => ({
  ProviderCardLayout: (p: any) =>
    require('react').createElement('directory-card', p, p.children),
}));
jest.mock('@/features/services/components/ProviderCardMedia', () => ({
  providerThumbnailStyle: {},
  ProviderCardMedia: () => null,
}));
jest.mock('@/features/business-profile/businessLocation', () => ({
  locateBusinessViewer: () => mockNear(),
}));
jest.mock('@/features/provider-onboarding/utils/deviceLocation', () => ({
  readCurrentPosition: () => mockNear(),
}));
jest.mock('@/shared/api/serviceDirectory', () => ({
  useDirectoryAreas: () => ({
    data: [
      ...mockAreas,
      ...fixtureAreas,
    ],
  }),
  useServiceDirectory: (f: unknown) => {
    mockFilters(f);
    return mockResult;
  },
}));
let tree: Renderer.ReactTestRenderer;
const appStateDescriptor = Object.getOwnPropertyDescriptor(AppState, 'currentState')!;
const fixture = (id: string, type: string, name: string) => ({
  id,
  name,
  details: { recordType: type },
  district: 'Chennai',
  sourceName: 'OpenStreetMap contributors',
  rating: null,
});
beforeEach(() => {
  jest.clearAllMocks();
  mockAreas = [];
  mockReverse.mockReset().mockResolvedValue({
    state: 'Tamil Nadu',
    district: 'Chennai',
    area: 'Adyar',
  });
  mockNear.mockReset().mockReturnValue(new Promise(() => {}));
  mockResult = {
    data: {
      pages: [
        {
          data: [
            fixture('agency', 'employment_agency', 'Employment Office'),
            fixture('property', 'property_business', 'Property Contact'),
          ],
          total: 2,
        },
      ],
    },
    refetch: jest.fn(),
    fetchNextPage: jest.fn(),
  };
});
afterEach(() => {
  if (tree) Renderer.act(() => tree.unmount());
  Object.defineProperty(AppState, 'currentState', appStateDescriptor);
  jest.restoreAllMocks();
  jest.useRealTimers();
});
const render = () =>
  Renderer.act(() => {
    tree = Renderer.create(
      <ServiceDirectorySection categoryId="home.jobs" q="Employment" />,
    );
  });
const buttons = () => tree.root.findAllByType('directory-button' as any);

const paginationMarkerId = 'directory-pagination-marker';
function renderPaginatedDirectory() {
  jest.useFakeTimers();
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  mockResult.hasNextPage = true;
  mockResult.data.pageParams = [0];
  mockResult.data.pages[0].nextOffset = 2;
  mockResult.fetchNextPage.mockResolvedValue(undefined);

  const listeners = new Set<() => void>();
  const offscreenY = Dimensions.get('window').height + 100;
  let markerY = offscreenY;
  jest.spyOn(View.prototype, 'measureInWindow').mockImplementation(function (
    this: View,
    measure,
  ) {
    if (this.props.testID === paginationMarkerId) measure(0, markerY, 100, 1);
  });
  const view = (q = 'Employment') => (
    <ScrollVisibility.Provider value={listeners}>
      <ServiceDirectorySection categoryId="home.jobs" q={q} />
    </ScrollVisibility.Provider>
  );
  Renderer.act(() => {
    tree = Renderer.create(view());
  });
  return {
    offscreenY,
    update: (q?: string) => Renderer.act(() => tree.update(view(q))),
    scrollTo: (y: number) => {
      markerY = y;
      Renderer.act(() => listeners.forEach(check => check()));
    },
  };
}

function text() {
  return tree.root
    .findAllByType(Text)
    .flatMap(n => n.props.children)
    .flat(Infinity)
    .filter(x => typeof x === 'string')
    .join(' ');
}
test('uses a licensed directory image and credits stored ratings even without Google access', () => {
  const listing = mockResult.data.pages[0].data[0];
  listing.details.image = { url: 'https://upload.wikimedia.org/example.jpg', author: 'QA Artist', license: 'CC0' };
  Object.assign(listing, { rating: 3.9, reviewCount: 15, ratingSourceName: 'Licensed directory' });
  render();
  expect(tree.root.findAllByType('directory-card' as any)[0].props.media.props.imageUrl)
    .toBe(listing.details.image.url);
  expect(text()).toContain('QA Artist');
  expect(text()).toContain('3.9 ★ · 15 reviews · Licensed directory');
  expect(text()).not.toContain('Google Maps');
});
test('shows provider types without inventing vacancy or rental availability and opens the current record by ID', () => {
  render();
  expect(text()).toContain('Employment agency');
  expect(text()).toContain('Property business');
  expect(text()).toContain('Availability unknown');
  expect(text()).not.toContain('Apply for job');
  expect(text()).not.toContain('Rent now');
  Renderer.act(() =>
    tree.root.findAllByType('directory-card' as any)[0].props.onPress(),
  );
  expect(mockNavigate).toHaveBeenCalledWith('DirectoryServiceProfile', {
    id: 'agency',
  });
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({ q: 'Employment', categoryId: 'home.jobs' }),
  );
});
const press = (title: string) =>
  Renderer.act(() => tree.root.findByProps({ title }).props.onPress());
const pick = (accessibilityLabel: string) =>
  Renderer.act(() =>
    tree.root.findByProps({ accessibilityLabel }).props.onPress(),
  );
const picker = () => tree.root.findByType('location-picker' as any);
const selectArea = (node: LocationNode) =>
  Renderer.act(() => picker().props.onSelect(locationSelection(node)));
const districtNode = (name: string) => findLocationDistrict(name)!;
const areasIn = (name: string) => areaLocationNodes(districtNode(name), [
  ...mockAreas as LocationAreaRow[], ...fixtureAreas,
]);
async function useCurrentLocation() {
  const props = picker().props;
  const result = await props.locate();
  expect(result.status).toBe('resolved');
  props.onSelect(result.selection);
}
test('selects a district then changes ward, locality and district scope', () => {
  render();
  press('Location');
  selectArea(areasIn('Chennai').find(area => area.ward === '138')!);
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      district: 'Chennai',
      ward: '138',
      radiusKm: 2,
      lat: 13,
      lng: 80,
      q: 'Employment',
    }),
  );
  press('Location');
  expect(picker().props.current.ward).toBe('138');
  selectArea(areasIn('Chennai').find(area => area.ward === '139')!);
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({ ward: '139', radiusKm: undefined }),
  );
  press('Location');
  selectArea(areasIn('Chennai').find(area => area.name === 'Adyar')!);
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      locality: 'Adyar',
      ward: undefined,
      radiusKm: 2,
    }),
  );
  press('Location');
  selectArea(districtNode('Chennai'));
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      district: 'Chennai',
      ward: undefined,
      locality: undefined,
      radiusKm: undefined,
    }),
  );
});
test('finds the last locality and leading-zero ward code in large district data', () => {
  mockAreas = [
    ...Array.from({ length: 200 }, (_, i) => ({
      ward: String(i + 1),
      wardCode: String(i + 1000),
    })),
    ...Array.from({ length: 5600 }, (_, i) => ({ searchArea: 'Street ' + i })),
  ];
  render();
  press('Location');
  const chennai = districtNode('Chennai');
  const areas = areasIn('Chennai');
  expect(searchLocations('Street 5599', areas, chennai)[0].name).toBe('Street 5599');
  selectArea(searchLocations('054', areas, chennai).find(area => area.ward === '1053')!);
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({ district: 'Chennai', ward: '1053' }),
  );
});
test('denied GPS preserves browsing and current location retries with a district filter', async () => {
  mockNear.mockRejectedValueOnce(new Error('denied'));
  await Renderer.act(async () => {
    render();
  });
  expect(text()).toContain('Location unavailable');
  mockNear.mockResolvedValueOnce({ latitude: 13, longitude: 80 });
  press('Location');
  await Renderer.act(useCurrentLocation);
  expect(text()).toContain('Adyar');
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      district: 'Chennai',
      sort: 'nearest',
      lat: 13,
      lng: 80,
    }),
  );
});
test('uses the original GPS point for locality lookup and directory distance after changing location', async () => {
  const chennai = { latitude: 13.037732, longitude: 80.261313 };
  const puducherry = { latitude: 11.936937, longitude: 79.833543 };
  mockNear.mockResolvedValueOnce(chennai).mockResolvedValueOnce(puducherry);
  mockReverse
    .mockResolvedValueOnce({
      state: 'Tamil Nadu',
      district: 'Chennai',
      area: 'Alwarpet',
    })
    .mockResolvedValueOnce({
      state: 'Puducherry',
      district: 'Puducherry',
      area: 'White Town',
    });

  await Renderer.act(async () => {
    render();
  });
  expect(mockReverse).toHaveBeenNthCalledWith(1, chennai);
  expect(text()).toContain('Current location · Alwarpet · Chennai');
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      district: 'Chennai',
      sort: 'nearest',
      lat: chennai.latitude,
      lng: chennai.longitude,
    }),
  );

  press('Location');
  await Renderer.act(useCurrentLocation);
  expect(mockReverse).toHaveBeenNthCalledWith(2, puducherry);
  expect(text()).toContain('Current location · White Town · Puducherry');
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      district: 'Puducherry',
      sort: 'nearest',
      lat: puducherry.latitude,
      lng: puducherry.longitude,
    }),
  );
});
test('Pondicherry current location, street and whole-region searches stay in Puducherry', async () => {
  mockNear.mockResolvedValueOnce({ latitude: 11.94, longitude: 79.83 });
  mockReverse.mockResolvedValueOnce({
    state: 'Puducherry',
    district: 'Pondicherry',
    city: 'Pondicherry',
  });
  mockAreas = [{ searchArea: 'Anna Salai', latitude: 11.94, longitude: 79.83 }];
  await Renderer.act(async () => {
    render();
  });
  expect(text()).toContain('Current location · Puducherry');
  press('Location');
  const pondicherry = districtNode('Pondicherry');
  selectArea(areasIn(pondicherry.name).find(area => area.name === 'Anna Salai')!);
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      district: 'Puducherry',
      locality: 'Anna Salai',
      radiusKm: 2,
    }),
  );
  press('Location');
  selectArea(pondicherry);
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      district: 'Puducherry',
      locality: undefined,
      radiusKm: undefined,
    }),
  );
});
test('map pins only known coordinates and opens the tapped business', () => {
  mockResult.data.pages[0].data[0].latitude = 12;
  mockResult.data.pages[0].data[0].longitude = 80;
  render();
  pick('Show map');
  Renderer.act(() =>
    tree.root
      .findByType('map-marker' as any)
      .props.onPress({ stopPropagation: jest.fn() }),
  );
  Renderer.act(() =>
    tree.root.findByType('directory-card' as any).props.onPress(),
  );
  expect(mockNavigate).toHaveBeenCalledWith('DirectoryServiceProfile', {
    id: 'agency',
  });
  pick('Show list');
  expect(tree.root.findAllByType('directory-card' as any)).toHaveLength(2);
});
test('shows the empty map state after the directory settles and keeps the list available', () => {
  const directoryData = mockResult.data;
  mockResult.data = undefined;
  mockResult.isPending = true;
  render();
  pick('Show map');
  expect(tree.root.findAllByType(DirectoryFeedback)).toHaveLength(0);

  mockResult.data = directoryData;
  mockResult.isPending = false;
  Renderer.act(() =>
    tree.update(<ServiceDirectorySection categoryId="home.jobs" q="Employment" />),
  );
  expect(text()).toContain('No locations to pin yet');
  expect(text()).toContain('Switch to the list or try a different location.');
  expect(tree.root.findAllByType('map-marker' as any)).toHaveLength(0);

  pick('Show list');
  expect(tree.root.findAllByType('directory-card' as any)).toHaveLength(2);
});
test('automatically fetches when the list marker enters view and re-arms for a fresh page', () => {
  const { offscreenY, scrollTo, update } = renderPaginatedDirectory();

  expect(buttons().some(b => b.props.title === 'Show more providers')).toBe(false);
  scrollTo(offscreenY);
  expect(mockResult.fetchNextPage).not.toHaveBeenCalled();

  scrollTo(100);
  scrollTo(110);
  expect(mockResult.fetchNextPage).toHaveBeenCalledTimes(1);
  expect(mockResult.fetchNextPage).toHaveBeenLastCalledWith({ cancelRefetch: false });

  scrollTo(offscreenY);
  mockResult.data.pageParams.push(2);
  mockResult.data.pages.push({
    data: [fixture('next', 'employment_agency', 'Next Provider')],
    total: 4,
    nextOffset: 3,
  });
  update();
  scrollTo(offscreenY);
  expect(mockResult.fetchNextPage).toHaveBeenCalledTimes(1);
  expect(
    tree.root.findAllByType('directory-card' as any).map(card => card.props.name),
  ).toEqual(['Employment Office', 'Property Contact', 'Next Provider']);

  scrollTo(100);
  expect(mockResult.fetchNextPage).toHaveBeenCalledTimes(2);

  mockResult.hasNextPage = false;
  update();
  expect(tree.root.findAllByProps({ testID: paginationMarkerId })).toHaveLength(0);
  scrollTo(100);
  expect(mockResult.fetchNextPage).toHaveBeenCalledTimes(2);
});

test('waits for a new search to settle before loading pages for that search', () => {
  const { scrollTo, update } = renderPaginatedDirectory();
  scrollTo(100);
  expect(mockResult.fetchNextPage).toHaveBeenCalledTimes(1);

  update('Repairs');
  scrollTo(100);
  expect(mockResult.fetchNextPage).toHaveBeenCalledTimes(1);
  Renderer.act(() => jest.advanceTimersByTime(250));
  expect(mockFilters).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'Repairs' }));
  scrollTo(100);
  expect(mockResult.fetchNextPage).toHaveBeenCalledTimes(2);
});

test('shows inline pagination status and retries a failed page from the footer', () => {
  const { scrollTo, update } = renderPaginatedDirectory();

  mockResult.isFetching = true;
  update();
  scrollTo(100);
  expect(mockResult.fetchNextPage).not.toHaveBeenCalled();

  mockResult.isFetching = false;
  update();
  scrollTo(100);
  expect(mockResult.fetchNextPage).toHaveBeenLastCalledWith({
    cancelRefetch: false,
  });

  mockResult.isFetching = true;
  mockResult.isFetchingNextPage = true;
  update();
  const loader = tree.root.findByType(PaginationLoader);
  expect(loader.props.label).toBe('Loading more providers…');
  expect(text()).toContain('Loading more providers…');
  expect(tree.root.findAllByType('directory-card' as any)).toHaveLength(2);
  scrollTo(100);
  expect(mockResult.fetchNextPage).toHaveBeenCalledTimes(1);

  Object.assign(mockResult, {
    isFetching: false,
    isFetchingNextPage: false,
    isError: true,
    isFetchNextPageError: true,
  });
  update();
  expect(tree.root.findAllByType(PaginationLoader)).toHaveLength(0);
  expect(text()).toContain('More providers couldn’t be loaded');
  expect(text()).not.toContain('Directory couldn’t be refreshed');
  const feedback = tree.root.findByType(DirectoryFeedback);
  expect(feedback.props.compact).toBe(true);
  expect(feedback.props.actionLabel).toBe('Try again');
  scrollTo(100);
  expect(mockResult.fetchNextPage).toHaveBeenCalledTimes(1);
  Renderer.act(() => feedback.props.onAction());
  expect(mockResult.fetchNextPage).toHaveBeenCalledTimes(2);
  expect(mockResult.refetch).not.toHaveBeenCalled();
});

test('keeps explicit pagination for map results', () => {
  const { scrollTo, update } = renderPaginatedDirectory();
  pick('Show map');
  scrollTo(100);
  expect(mockResult.fetchNextPage).not.toHaveBeenCalled();
  expect(buttons().some(b => b.props.title === 'Show more on map')).toBe(true);
  press('Show more on map');
  expect(mockResult.fetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });

  mockResult.hasNextPage = false;
  update();
  expect(buttons().some(b => b.props.title === 'Show more on map')).toBe(false);
});
test('offers retry and an honest gap message without substituting inventory', () => {
  mockResult = { isError: true, refetch: jest.fn() };
  render();
  expect(text()).toContain('Services couldn’t be loaded');
  const feedback = tree.root.findByType(DirectoryFeedback);
  expect(feedback.props.actionLabel).toBe('Try again');
  Renderer.act(() => feedback.props.onAction());
  expect(mockResult.refetch).toHaveBeenCalled();
  mockResult = { data: { pages: [{ data: [], total: 0 }] } };
  Renderer.act(() =>
    tree.update(<ServiceDirectorySection categoryId="home.jobs" />),
  );
  expect(text()).toContain('No services match yet');
  expect(text()).toContain('Try another category, search term, or location.');
});

test('retains a radius and no guessed district when reverse lookup fails', async () => {
  mockReverse.mockRejectedValueOnce(new Error('unavailable'));
  mockNear.mockResolvedValueOnce({ latitude: 12.4, longitude: 79.1 });
  await Renderer.act(async () => {
    render();
  });
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      district: undefined,
      radiusKm: 25,
      lat: 12.4,
      lng: 79.1,
    }),
  );
});
test('late GPS result cannot override a manual choice', async () => {
  let resolve!: (p: { latitude: number; longitude: number }) => void;
  mockNear.mockReturnValueOnce(
    new Promise(done => {
      resolve = done;
    }),
  );
  render();
  press('Location');
  selectArea(districtNode('Salem'));
  await Renderer.act(async () => resolve({ latitude: 13, longitude: 80 }));
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({ district: 'Salem' }),
  );
  expect(mockReverse).not.toHaveBeenCalled();
});
