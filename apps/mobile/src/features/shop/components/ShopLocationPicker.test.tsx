import React from 'react';
import { FlatList, Image, Modal } from 'react-native';
import Renderer from 'react-test-renderer';
import { readCurrentPosition } from '@/features/provider-onboarding/utils/deviceLocation';
import { preferredLocationIds } from '@/shared/location/locationData';
import { locationArtwork } from '@/shared/location/locationArtwork';
import { LocationPicker, type LocationPickerHandle } from '@/shared/location/LocationPicker';
import { ShopLocationPicker } from './ShopLocationPicker';
import type { ShopArea } from '../shopDiscovery';

jest.mock('@/features/provider-onboarding/utils/deviceLocation', () => ({
  readCurrentPosition: jest.fn(),
}));
jest.mock('@/shared/config/googleMapsApiKey', () => ({
  GOOGLE_MAPS_API_KEY: 'test-key',
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: React.PropsWithChildren) => children,
  SafeAreaView: ({ children }: React.PropsWithChildren) => children,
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
jest.mock('@/shared/components/Button', () => ({ Button: 'button' }));
jest.mock('@/shared/components/IconButton', () => ({
  IconButton: 'icon-button',
}));
jest.mock('@/shared/components/SearchBar', () => ({ SearchBar: 'search-bar' }));
jest.mock(
  '@/shared/location/locationArtwork',
  () => ({
    locationArtwork: jest.fn(),
  }),
  { virtual: true },
);
jest.mock('@/shared/location/useLocationOptions', () => {
  const { locationChildren, searchLocations } = jest.requireActual(
    '@/shared/location/locationData',
  );
  return {
    useLocationOptions: ({
      parent,
      query,
    }: {
      parent: unknown;
      query: string;
    }) => ({
      nodes: query
        ? searchLocations(query, [], parent)
        : locationChildren(parent),
    }),
  };
});

let tree: Renderer.ReactTestRenderer | undefined;

afterEach(() => {
  Renderer.act(() => tree?.unmount());
  jest.mocked(locationArtwork).mockReset();
  jest.restoreAllMocks();
});

function renderPicker(current: ShopArea = {}) {
  const onSelect = jest.fn();
  Renderer.act(() => {
    tree = Renderer.create(
      <ShopLocationPicker
        current={current}
        onSelect={onSelect}
        onClose={jest.fn()}
      />,
    );
  });
  return { picker: tree!, onSelect };
}

it.each([
  ['Puducherry', 'py-puducherry'],
  ['Karaikal', 'py-karaikal'],
  ['Mahe', 'py-mahe'],
  ['Yanam', 'py-yanam'],
  ['Chennai', 'tn-chennai'],
])('selects %s as a manual district from search', (district, placeId) => {
  const { picker, onSelect } = renderPicker();
  const search = picker.root.findByProps({
    placeholder: 'Search city, town or village',
  });
  Renderer.act(() => search.props.onChangeText(district));
  const row = picker.root.findAllByProps({
    testID: `location-choice-${placeId}`,
  })[0];
  Renderer.act(() => row.props.onPress());

  expect(onSelect).toHaveBeenCalledWith({ placeId, city: district, district });
});

it('finds the Puducherry district using the former Pondicherry name', () => {
  const { picker, onSelect } = renderPicker();
  const search = picker.root.findByProps({
    placeholder: 'Search city, town or village',
  });
  Renderer.act(() => search.props.onChangeText('Pondi'));
  expect(
    picker.root.findAllByProps({ testID: 'location-choice-py-puducherry' })
      .length,
  ).toBeGreaterThan(0);

  Renderer.act(() => search.props.onChangeText('  PoNDicherry  '));
  expect(
    picker.root.findAllByProps({ accessibilityLabel: 'Use “PoNDicherry”' }),
  ).toHaveLength(0);
  const row = picker.root.findAllByProps({
    testID: 'location-choice-py-puducherry',
  })[0];
  Renderer.act(() => row.props.onPress());

  expect(onSelect).toHaveBeenCalledWith({
    placeId: 'py-puducherry',
    city: 'Puducherry',
    district: 'Puducherry',
  });
});

it.each([
  [
    'Tambaram',
    'tn-chengalpattu/municipality/tambaram',
    { city: 'Tambaram', district: 'Chengalpattu' },
  ],
  [
    'Adyar',
    'tn-chennai/municipality/chennai/locality/adyar',
    { city: 'Chennai', district: 'Chennai', area: 'Adyar' },
  ],
])('keeps the exact city and locality for %s', (query, placeId, expected) => {
  const { picker, onSelect } = renderPicker();
  const search = picker.root.findByProps({
    placeholder: 'Search city, town or village',
  });
  Renderer.act(() => search.props.onChangeText(query));
  Renderer.act(() =>
    picker.root
      .findAllByProps({ testID: `location-choice-${placeId}` })[0]
      .props.onPress(),
  );
  expect(onSelect).toHaveBeenCalledWith({ placeId, ...expected });
});

it('marks the saved place selected and falls back from remote art to bundled artwork', () => {
  const remote = { uri: 'https://example.test/chennai.webp' };
  jest.mocked(locationArtwork).mockImplementation((id, bundledOnly) => {
    if (id === 'tn-chennai') return bundledOnly ? 21 : remote;
    return 22;
  });
  const { picker } = renderPicker({
    placeId: 'tn-chennai',
    district: 'Chennai',
    city: 'Chennai',
  });
  const tile = picker.root.findAllByProps({
    testID: 'location-choice-tn-chennai',
  })[0];
  const image = () => tile.findByType(Image).props;
  expect(tile.props.accessibilityState.selected).toBe(true);
  expect(image().source).toBe(remote);
  expect(image().defaultSource).toBe(21);
  Renderer.act(() => image().onError());
  expect(image().source).toBe(21);
  Renderer.act(() => image().onError());
  expect(image().source).toBe(22);
});

it('shows nine illustrated slots before expanding the list and browses without committing', () => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({
    width: 393,
    height: 852,
    scale: 3,
    fontScale: 1,
  });
  const { picker, onSelect } = renderPicker();
  const grid = () => picker.root.findByType(FlatList).props;
  expect(grid().numColumns).toBe(3);
  expect(grid().data.map((node: { id: string }) => node.id)).toEqual(
    preferredLocationIds,
  );
  Renderer.act(() =>
    picker.root
      .findAllByProps({ accessibilityLabel: 'View all locations' })[0]
      .props.onPress(),
  );
  expect(grid().data.length).toBeGreaterThan(9);
  Renderer.act(() =>
    picker.root
      .findAllByProps({ testID: 'location-choice-tn-chennai' })[0]
      .props.onPress(),
  );
  expect(
    grid().data.every(
      (node: { district: string }) => node.district === 'Chennai',
    ),
  ).toBe(true);
  expect(onSelect).not.toHaveBeenCalled();
  Renderer.act(() =>
    picker.root
      .findAllByProps({ accessibilityLabel: 'Use Chennai' })[0]
      .props.onPress(),
  );
  expect(onSelect).toHaveBeenCalledWith({
    placeId: 'tn-chennai',
    city: 'Chennai',
    district: 'Chennai',
  });
});

it.each(['modal', 'inline'] as const)('clears search and walks back without selecting in %s presentation', presentation => {
  const onClose = jest.fn();
  const onSelect = jest.fn();
  const pickerRef = React.createRef<LocationPickerHandle>();
  const content = (
    <LocationPicker title="Choose area" allowBroaderArea presentation={presentation}
      pickerRef={presentation === 'inline' ? pickerRef : undefined} onClose={onClose} onSelect={onSelect} />
  );
  const screen = presentation === 'inline' ? (
    <Modal visible onRequestClose={() => pickerRef.current?.requestBack()}>
      {content}
    </Modal>
  ) : content;
  Renderer.act(() => { tree = Renderer.create(screen); });
  const root = tree!.root;
  const search = () => root.findByProps({ placeholder: 'Search city, town or village' });
  const back = () => Renderer.act(() => root.findByType(Modal).props.onRequestClose());
  Renderer.act(() => root.findAllByProps({ testID: 'location-choice-tn-chennai' })[0].props.onPress());
  Renderer.act(() => search().props.onChangeText('Adyar'));

  back();
  expect(search().props.value).toBe('');
  expect(root.findAllByProps({ accessibilityLabel: 'Use Chennai' }).length).toBeGreaterThan(0);
  expect(onClose).not.toHaveBeenCalled();

  back();
  expect(root.findAllByProps({ accessibilityLabel: 'Use Chennai' })).toHaveLength(0);
  expect(root.findAllByProps({ testID: 'location-choice-tn-chennai' }).length).toBeGreaterThan(0);
  expect(onClose).not.toHaveBeenCalled();

  back();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onSelect).not.toHaveBeenCalled();
});

it.each([[1.5, 2], [2, 1]])('gives larger text at scale %s enough space to wrap', (fontScale, columns) => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({
    width: 393,
    height: 852,
    scale: 3,
    fontScale,
  });
  const { picker } = renderPicker();
  const grid = picker.root.findByType(FlatList).props;
  expect(grid.numColumns).toBe(columns);
  expect(grid.data.map((node: { id: string }) => node.id)).toContain('tn-kanniyakumari');
});

it.each([
  {
    description: 'selects White Town and its Puducherry district',
    gps: { latitude: 11.9353156, longitude: 79.8331401 },
    geometry: { lat: 11.93545, lng: 79.83305 },
    components: [
      {
        long_name: 'White Town',
        types: ['sublocality', 'sublocality_level_1'],
      },
      { long_name: 'Rajbhavan', types: ['locality'] },
      { long_name: 'Puducherry', types: ['administrative_area_level_4'] },
      { long_name: 'Puducherry', types: ['administrative_area_level_3'] },
      { long_name: 'Puducherry', types: ['administrative_area_level_1'] },
    ],
    city: 'Puducherry',
    area: 'White Town',
  },
  {
    description: 'selects Kuniyamuthur and its Coimbatore district',
    gps: { latitude: 10.9658053, longitude: 76.9471691 },
    geometry: { lat: 10.96581, lng: 76.94718 },
    components: [
      { long_name: 'Kuniyamuthur', types: ['locality'] },
      { long_name: 'Perur', types: ['administrative_area_level_4'] },
      { long_name: 'Coimbatore', types: ['administrative_area_level_3'] },
      { long_name: 'Tamil Nadu', types: ['administrative_area_level_1'] },
    ],
    city: 'Coimbatore',
    area: 'Kuniyamuthur',
  },
  {
    description: 'selects Kattukoil Garden and its Chennai district',
    gps: { latitude: 13.037732, longitude: 80.261313 },
    geometry: { lat: 13.03774, lng: 80.26133 },
    components: [
      {
        long_name: 'Kattukoil Garden',
        types: ['sublocality', 'sublocality_level_2'],
      },
      { long_name: 'Mylapore', types: ['sublocality', 'sublocality_level_1'] },
      { long_name: 'Chennai', types: ['locality'] },
      { long_name: 'Mylapore', types: ['administrative_area_level_4'] },
      { long_name: 'Chennai', types: ['administrative_area_level_3'] },
      { long_name: 'Tamil Nadu', types: ['administrative_area_level_1'] },
    ],
    city: 'Chennai',
    area: 'Kattukoil Garden',
  },
  {
    description: 'omits the locality when it matches the district name',
    gps: { latitude: 13.0691547, longitude: 80.2609342 },
    geometry: { lat: 13.06917, lng: 80.26098 },
    components: [
      { long_name: 'Chennai', types: ['locality'] },
      { long_name: 'Chennai', types: ['administrative_area_level_3'] },
      { long_name: 'Tamil Nadu', types: ['administrative_area_level_1'] },
    ],
    city: 'Chennai',
    area: undefined,
  },
])(
  '$description while preserving the original GPS coordinates',
  async ({ gps, geometry, components, city, area }) => {
    jest.mocked(readCurrentPosition).mockResolvedValue(gps);
    const fetchGeocode = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'OK',
        results: [
          {
            geometry: { location: geometry },
            address_components: components,
          },
        ],
      }),
    } as Response);
    const { picker, onSelect } = renderPicker();

    await Renderer.act(async () => {
      picker.root.findByProps({ title: 'Use my location' }).props.onPress();
    });

    expect(fetchGeocode).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchGeocode.mock.calls[0][0]));
    expect(url.searchParams.get('latlng')).toBe(
      `${gps.latitude},${gps.longitude}`,
    );
    expect(onSelect).not.toHaveBeenCalled();
    Renderer.act(() =>
      picker.root
        .findAllByProps({ accessibilityLabel: 'Use this location' })[0]
        .props.onPress(),
    );
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({
      ...gps,
      placeId: expect.any(String),
      city,
      area,
    });
  },
);
