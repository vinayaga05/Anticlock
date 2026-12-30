jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock('@/features/provider-onboarding/utils/placeSearch', () => ({
  reversePlace: () => mockReverse(),
}));
jest.mock('react-native-maps', () => ({
  __esModule: true,
  default: 'native-map',
  Marker: 'map-marker',
  PROVIDER_GOOGLE: 'google',
}));
import React from 'react';
import Renderer from 'react-test-renderer';
import { Text } from 'react-native';
import { ServiceDirectorySection } from './ServiceDirectorySection';
const mockReverse = jest.fn(),
  mockNavigate = jest.fn(),
  mockNear = jest.fn(),
  mockFilters = jest.fn();
let mockResult: any;
let mockAreas: object[] = [];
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
}));
jest.mock('@/features/business-profile/businessLocation', () => ({
  locateBusinessViewer: () => mockNear(),
}));
jest.mock('@/shared/api/serviceDirectory', () => ({
  useDirectoryAreas: () => ({
    data: [
      ...mockAreas,
      { ward: '138', latitude: 13, longitude: 80 },
      { ward: '139' },
      { searchArea: 'Adyar', latitude: 13.1, longitude: 80.2 },
    ],
  }),
  useServiceDirectory: (f: unknown) => {
    mockFilters(f);
    return mockResult;
  },
}));
let tree: Renderer.ReactTestRenderer;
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
});
const render = () =>
  Renderer.act(() => {
    tree = Renderer.create(
      <ServiceDirectorySection categoryId="home.jobs" q="Employment" />,
    );
  });
const buttons = () => tree.root.findAllByType('directory-button' as any);
function text() {
  return tree.root
    .findAllByType(Text)
    .flatMap(n => n.props.children)
    .flat(Infinity)
    .filter(x => typeof x === 'string')
    .join(' ');
}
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
test('selects a district then changes ward, locality and district scope', () => {
  render();
  press('Location');
  pick('Chennai');
  pick('Ward 138');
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
  pick('Ward 139');
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({ ward: '139', radiusKm: undefined }),
  );
  press('Location');
  pick('Adyar');
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      locality: 'Adyar',
      ward: undefined,
      radiusKm: 2,
    }),
  );
  press('Location');
  pick('All Chennai');
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      district: 'Chennai',
      ward: undefined,
      locality: undefined,
      radiusKm: undefined,
    }),
  );
});
test('pages large districts and searches all localities and numeric wards', () => {
  mockAreas = [
    ...Array.from({ length: 200 }, (_, i) => ({
      ward: String(i + 1),
      wardCode: String(i + 1000),
    })),
    ...Array.from({ length: 5600 }, (_, i) => ({ searchArea: 'Street ' + i })),
  ];
  render();
  press('Location');
  pick('Chennai');
  expect(text()).toContain('Ward 1 · 1000');
  expect(text()).not.toContain('Ward 31 · 1030');
  pick('More areas');
  expect(text()).toContain('Ward 31 · 1030');
  const search = (term: string) =>
    Renderer.act(() =>
      tree.root
        .findByProps({ accessibilityLabel: 'Ward number or LGD code' })
        .props.onChangeText(term),
    );
  search('Street 5599');
  expect(text()).toContain('Street 5599');
  search('054');
  pick('Ward 54 · 1053');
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
  await Renderer.act(async () => {
    press('Current location');
  });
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
test('offers retry and an honest gap message without substituting inventory', () => {
  mockResult = { isError: true, refetch: jest.fn() };
  render();
  Renderer.act(() =>
    buttons()
      .find(b => b.props.title === 'Retry directory')!
      .props.onPress(),
  );
  expect(mockResult.refetch).toHaveBeenCalled();
  mockResult = { data: { pages: [{ data: [], total: 0 }] } };
  Renderer.act(() =>
    tree.update(<ServiceDirectorySection categoryId="home.jobs" />),
  );
  expect(text()).toContain('No matching services');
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
  pick('Salem');
  pick('All Salem');
  await Renderer.act(async () => resolve({ latitude: 13, longitude: 80 }));
  expect(mockFilters).toHaveBeenLastCalledWith(
    expect.objectContaining({ district: 'Salem' }),
  );
  expect(mockReverse).not.toHaveBeenCalled();
});
