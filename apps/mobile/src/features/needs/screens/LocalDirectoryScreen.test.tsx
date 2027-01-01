jest.mock('@/features/services/components/ProviderGoogle', () => ({
  useDirectoryGoogle: () => null,
  LiveDirectoryCard: ({children}: any) => children(mockLiveDetails()),
}));
jest.mock('@/shared/location/LocationPicker', () => require('@/test/componentMocks').locationPickerModule);
jest.mock('@/features/business-profile/businessLocation', () => ({
  locateBusinessViewer: jest.fn(),
}));
jest.mock('@/features/provider-onboarding/utils/deviceLocation', () => ({
  readCurrentPosition: jest.fn(),
}));
jest.mock('@/shared/api/serviceDirectory', () => ({
  useDirectoryAreas: () => ({}),
}));
jest.mock('react-native-maps',()=>({__esModule:true,default:'native-map',Marker:'map-marker',PROVIDER_GOOGLE:'google'}));
import React from 'react';
import {
  FlatList,
  Linking,
  Modal,
  ScrollView,
  Text,
  TextInput,
} from 'react-native';
import Renderer from 'react-test-renderer';
import type { DirectoryListing } from '@/shared/api/localDirectory';
import { LocalDirectoryScreen } from './LocalDirectoryScreen';
import { DirectoryDoctorProfileScreen } from './DirectoryDoctorProfileScreen';
import { DirectoryDoctorCard } from '../components/DirectoryDoctorCard';
import { ProviderCardLayout } from '@/features/services/components/ProviderCard';
import { BusinessProfileHeader } from '@/features/business-profile/components/BusinessProfileHeader';

const mockNavigate = jest.fn();
const mockLiveDetails = jest.fn();
const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => true,
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('@/test/componentMocks').safeAreaModule,
);
jest.mock('@/shared/components/Glass', () => ({ Glass: 'glass' }));
jest.mock('@/shared/components/GlassSurface', () => ({
  GlassBackdrop: () => null,
}));
jest.mock('@/shared/components/ScrollToTop', () => ({
  ScrollView: require('react-native').ScrollView,
}));
jest.mock('@/features/services/components/ProviderCardMedia', () => ({
  ProviderCardMedia: () => null,
}));
jest.mock('react-native-svg', () => {
  const View = require('react-native').View;
  return {
    __esModule: true,
    default: View,
    Circle: View,
    Defs: View,
    LinearGradient: View,
    Path: View,
    Rect: View,
    Stop: View,
  };
});

function profile(listing: DirectoryListing) {
  return (
    <DirectoryDoctorProfileScreen
      route={{
        name: 'DirectoryDoctorProfile',
        key: 'directory-profile',
        params: { listing },
      }}
      navigation={{ goBack: mockGoBack } as any}
    />
  );
}

const mockListings: DirectoryListing[] = [
  {
    id: 'practice-id',
    kind: 'practice',
    name: 'Dr. Example',
    category: 'Health',
    subcategory: null,
    district: 'Chennai',
    localBody: 'Chennai',
    ward: '179',
    wardCode: null,
    searchArea: 'Velachery',
    address: 'Test health centre',
    phone: '+91 44 1234 5678 | +91 44 8765 4321',
    email: 'practice@example.com',
    latitude: null,
    longitude: null,
    sourceUrl: 'https://www.openstreetmap.org/node/123',
    sourceName: 'OpenStreetMap',
    sourceLinks: [
      'https://www.openstreetmap.org/node/123',
      'javascript:alert(1)',
    ],
    license: 'ODbL-1.0',
    rating: 4.5,
    reviewCount: 1,
    ratingSourceUrl: 'https://mangrove.reviews/list?signature=test',
    ratingSourceName: 'Mangrove Reviews',
    ratingLicense: 'CC-BY-4.0',
  },
];

const mockFetchNextPage = jest.fn();
const mockRefetch = jest.fn();
const mockPracticeAvailability = jest.fn(() => ({ data: true }));
const directoryResult = {
  data: { pages: [{ data: mockListings }] },
  isError: false,
  isFetching: false,
  isRefetching: false,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
  hasNextPage: true,
  fetchNextPage: mockFetchNextPage,
  refetch: mockRefetch,
};
const mockReadDirectory = jest.fn<Partial<typeof directoryResult>, [unknown]>(
  () => directoryResult,
);

jest.mock('@/shared/api/localDirectory', () => ({
  useDirectoryPracticeAvailability: () => mockPracticeAvailability(),
  useLocalDirectory: (filters: unknown) => mockReadDirectory(filters),
}));
jest.mock('@/shared/api/config', () => ({
  getApiBaseUrl: () => 'https://api.example.com',
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/shared/hooks/useDebouncedValue', () => ({
  useDebouncedValue: (value: string) => value,
}));
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock('@/shared/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: any) => <>{children}</>,
}));
jest.mock('@/shared/components/Card', () => ({ Card: 'directory-card' }));
jest.mock('@/shared/components/Button', () => ({ Button: 'directory-button' }));
jest.mock('@/shared/components/SearchBar', () => ({
  SearchBar: 'directory-search',
}));
jest.mock('@/shared/components/FilterPills', () => ({
  FilterPills: 'directory-pills',
}));
jest.mock('@/shared/components/DirectoryFeedback', () => ({
  DirectoryFeedback: 'directory-feedback',
}));
jest.mock('@/shared/components/PaginationLoader', () => ({
  PaginationLoader: 'pagination-loader',
}));

let tree: Renderer.ReactTestRenderer;
beforeEach(() => {
  jest.clearAllMocks();
  mockLiveDetails.mockReset();
  mockReadDirectory.mockReturnValue(directoryResult);
  Renderer.act(() => {
    tree = Renderer.create(<LocalDirectoryScreen />);
  });
});
afterEach(() => {
  Renderer.act(() => tree.unmount());
  jest.restoreAllMocks();
});

function button(title: string) {
  return tree.root
    .findAllByType('directory-button' as any)
    .find(node => node.props.title === title)!;
}

function updateDirectoryResult(state: Partial<typeof directoryResult>) {
  mockReadDirectory.mockReturnValue({ ...directoryResult, ...state });
  Renderer.act(() => tree.update(<LocalDirectoryScreen />));
}

function directoryFeedback() {
  return tree.root.findByType('directory-feedback' as any).props;
}

test('shows the directory without a Doctors filter when practices are unavailable', () => {
  mockPracticeAvailability.mockReturnValue({ data: false });
  try {
    Renderer.act(() => tree.update(<LocalDirectoryScreen />));
    expect(tree.root.findAllByType('directory-pills' as any)).toHaveLength(0);
    expect(mockReadDirectory).toHaveBeenLastCalledWith({
      q: '',
      kind: undefined,
      district: '',
      ward: '',
      category: '',
    });
  } finally {
    mockPracticeAvailability.mockReturnValue({ data: true });
  }
});

test('picker changes only the directory location draft until filters are applied', () => {
  Renderer.act(() => button('District, ward and category').props.onPress());
  Renderer.act(() => button('Location').props.onPress());
  const picker = tree.root.findByType('location-picker' as any);
  Renderer.act(() => picker.props.onSelect({
    id: 'chennai-ward-54', name: 'Ward 54', district: 'Chennai', kind: 'ward', ward: '1053', source: 'manual',
  }));
  expect(mockReadDirectory).toHaveBeenLastCalledWith(expect.objectContaining({ district: '', ward: '' }));
  expect(button('Chennai · Ward 1053')).toBeDefined();
  Renderer.act(() => button('Apply filters').props.onPress());
  expect(mockReadDirectory).toHaveBeenLastCalledWith(expect.objectContaining({ district: 'Chennai', ward: '1053' }));
});

test('native Back leaves the location picker with the directory filter draft intact', () => {
  Renderer.act(() => button('District, ward and category').props.onPress());
  const category = () => tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'Category')!;
  Renderer.act(() => category().props.onChangeText('Food and drink'));
  Renderer.act(() => button('Location').props.onPress());
  Renderer.act(() => tree.root.findByType(Modal).props.onRequestClose());

  expect(category().props.value).toBe('Food and drink');
  expect(button('Location')).toBeDefined();
  expect(mockReadDirectory).toHaveBeenLastCalledWith(expect.objectContaining({ district: '', ward: '', category: '' }));
});

test('shows the matched practice photo and review count on the card before a tap', () => {
  const photo = { src: 'https://example.test/practice.jpg', authorAttributions: [] };
  mockLiveDetails.mockReturnValue({ photo, rating: 4.2, userRatingCount: 19 });
  const onPress = jest.fn();
  Renderer.act(() => {
    tree.update(<DirectoryDoctorCard listing={{ ...mockListings[0], latitude: 13, longitude: 80 }} onPress={onPress} />);
  });
  expect(tree.root.findByType(ProviderCardLayout).props.media.props.directoryPhoto).toEqual(photo);
  expect(JSON.stringify(tree.toJSON())).toContain('4.2 ★ · 19 reviews');
  expect(onPress).not.toHaveBeenCalled();
});

test.each([
  [null, 'doctor-photo-placeholder'],
  ['Nursing home', 'hospital-photo-placeholder'],
])('shows a healthcare image placeholder for a compact listing with specialty %s', (subcategory, placeholder) => {
  mockLiveDetails.mockReturnValue(null);
  Renderer.act(() => {
    tree.update(<DirectoryDoctorCard listing={{ ...mockListings[0], subcategory }} compact onPress={jest.fn()} />);
  });
  expect(JSON.stringify(tree.toJSON())).toContain(placeholder);
});

test.each(['Chennai', 'Not specified'])(
  'uses the provider layout without treating a Gazette district (%s) as a clinic',
  district => {
    const listing = {
      ...mockListings[0],
      sourceName: 'Tamil Nadu Government Gazette',
      sourceUrl:
        'https://www.stationeryprinting.tn.gov.in/gazette/example.pdf#page=10',
      name: 'A EXAMPLE KUMAR',
      subcategory: 'TNMC 123456 · M.B.B.S., MEDICAL UNIVERSITY 2023',
      district,
      rating: null,
      reviewCount: null,
      address: null,
      license: 'Official Gazette',
      sourceLinks: [],
    };
    Renderer.act(() => {
      tree.update(
        <DirectoryDoctorCard listing={listing} onPress={jest.fn()} />,
      );
    });
    const card = tree.root.findByType(ProviderCardLayout);
    expect(card.props.health).toBe(true);
    expect(card.props.name).toBe('A Example Kumar');
    expect(card.props.accessibilityLabel).toContain('Unverified');
    const text = () =>
      tree.root.findAllByType(Text).map(node => node.props.children);
    expect(text()).toEqual(
      expect.arrayContaining([
        'Unverified',
        'TNMC 123456 · MBBS',
        district === 'Not specified'
          ? 'Registered district not specified'
          : 'Registered district: Chennai',
      ]),
    );
    Renderer.act(() => tree.update(profile(listing)));
    const header = tree.root.findByType(BusinessProfileHeader);
    expect(header.props.variant).toBe('directory');
    expect(header.props.location).toBe('');
    expect(text()).toEqual(
      expect.arrayContaining([
        'Unverified',
        'TNMC 123456 · MBBS',
        'M.B.B.S., MEDICAL UNIVERSITY 2023',
        'Registered address district',
        district,
        'Historical Gazette registration. Current registration and practice details have not been verified.',
        'Tamil Nadu Government Gazette',
      ]),
    );
    for (const label of [
      'Practice contact',
      'New on Knock',
      'Book now',
      'Admin Approved',
      'Pending admin review',
      'Customer rating',
    ]) {
      expect(text()).not.toContain(label);
    }
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'Save business' }),
    ).toHaveLength(0);
    Renderer.act(() =>
      tree.root
        .findAllByProps({ accessibilityLabel: 'Back' })[0]
        .props.onPress(),
    );
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  },
);

test('filters and pages the database directory by service and location', () => {
  Renderer.act(() =>
    tree.root
      .findByType('directory-search' as any)
      .props.onChangeText('example'),
  );
  Renderer.act(() =>
    tree.root.findByType('directory-pills' as any).props.onChange('practice'),
  );
  Renderer.act(() => button('District, ward and category').props.onPress());
  Renderer.act(() => button('Location').props.onPress());
  Renderer.act(() => tree.root.findByType('location-picker' as any).props.onSelect({
    id: 'chennai-ward-179', name: 'Ward 179', district: 'Chennai', kind: 'ward', ward: '179', source: 'manual',
  }));
  Renderer.act(() => button('Apply filters').props.onPress());
  expect(mockReadDirectory).toHaveBeenLastCalledWith({
    q: 'example',
    kind: 'practice',
    district: 'Chennai',
    ward: '179',
    category: '',
  });
  expect(tree.root.findByType(FlatList).props.data).toEqual(mockListings);
  Renderer.act(() => tree.root.findByType(FlatList).props.onEndReached());
  expect(mockFetchNextPage).toHaveBeenCalledTimes(1);
  expect(mockFetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
});

test('shows pagination progress and retries a failed page only on demand', () => {
  const list = () => tree.root.findByType(FlatList);
  const reachEnd = () => Renderer.act(() => list().props.onEndReached());

  reachEnd();
  updateDirectoryResult({ isFetching: true, isFetchingNextPage: true });
  expect(tree.root.findByType('pagination-loader' as any).props.label).toBe(
    'Loading more listings…',
  );
  expect(list().props.data).toEqual(mockListings);
  reachEnd();
  expect(mockFetchNextPage).toHaveBeenCalledTimes(1);

  updateDirectoryResult({ isFetchNextPageError: true });
  expect(tree.root.findAllByType('pagination-loader' as any)).toHaveLength(0);
  expect(directoryFeedback()).toMatchObject({
    kind: 'error',
    compact: true,
    title: 'More listings couldn’t be loaded',
    actionLabel: 'Retry',
  });
  expect(list().props.data).toEqual(mockListings);
  reachEnd();
  expect(mockFetchNextPage).toHaveBeenCalledTimes(1);
  Renderer.act(() => directoryFeedback().onAction());
  expect(mockFetchNextPage).toHaveBeenCalledTimes(2);
  expect(mockFetchNextPage).toHaveBeenLastCalledWith({ cancelRefetch: false });

  updateDirectoryResult({ hasNextPage: false });
  reachEnd();
  expect(mockFetchNextPage).toHaveBeenCalledTimes(2);
  expect(list().props.ListFooterComponent).toBeNull();
});

test('offers an initial directory retry when no listings could be loaded', () => {
  updateDirectoryResult({ data: undefined, isError: true, hasNextPage: false });
  expect(directoryFeedback()).toMatchObject({
    kind: 'error',
    title: 'The directory couldn’t be loaded',
    actionLabel: 'Retry',
  });
  Renderer.act(() => directoryFeedback().onAction());
  expect(mockRefetch).toHaveBeenCalledTimes(1);
  expect(mockFetchNextPage).not.toHaveBeenCalled();
});

test('offers to reset the directory when an active search has no matches', () => {
  updateDirectoryResult({ data: { pages: [{ data: [] }] }, hasNextPage: false });
  expect(directoryFeedback()).toMatchObject({
    kind: 'empty',
    title: 'No listings available yet',
    actionLabel: undefined,
  });

  Renderer.act(() => {
    tree.root.findByType('directory-search' as any).props.onChangeText('example');
    tree.root.findByType('directory-pills' as any).props.onChange('practice');
  });
  expect(directoryFeedback()).toMatchObject({
    kind: 'empty',
    title: 'No listings match yet',
    actionLabel: 'Browse all listings',
  });
  Renderer.act(() => directoryFeedback().onAction());
  expect(mockReadDirectory).toHaveBeenLastCalledWith({
    q: '',
    kind: undefined,
    district: '',
    ward: '',
    category: '',
  });
});

test('opens contact actions and separate licensed sources without showing a booking action', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const listingCard = tree.root.findByType(DirectoryDoctorCard);
  Renderer.act(() => listingCard.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('DirectoryDoctorProfile', {
    listing: mockListings[0],
  });
  Renderer.act(() => tree.update(profile(mockListings[0])));
  expect(
    tree.root
      .findAllByType(Text)
      .filter(
        node => node.props.accessibilityLabel === 'Unverified doctor listing',
      ),
  ).toHaveLength(1);
  expect(tree.root.findByType(BusinessProfileHeader).props.location).toBe(
    'Velachery, Chennai',
  );
  expect(
    tree.root.findAllByType(Text).map(node => node.props.children),
  ).toEqual(
    expect.arrayContaining([
      'Ward 179',
      'Test health centre',
      '4.5 / 5 (1 review)',
      '© OpenStreetMap contributors',
    ]),
  );
  const clickable = (label: string) =>
    tree.root.findAll(
      node => node.props.accessibilityLabel === label && !!node.props.onPress,
    )[0];
  expect(
    tree.root
      .findAllByType(Text)
      .some(node => node.props.children === 'Practice contact'),
  ).toBe(true);
  expect(clickable('javascript:alert(1)')).toBeUndefined();
  expect(button('Book')).toBeUndefined();
  Renderer.act(() => clickable('+91 44 1234 5678').props.onPress());
  Renderer.act(() => clickable('practice@example.com').props.onPress());
  Renderer.act(() => clickable('Mangrove Reviews').props.onPress());
  Renderer.act(() => clickable('ODbL listings export').props.onPress());
  expect(open.mock.calls).toEqual([
    ['tel:+914412345678'],
    ['mailto:practice@example.com'],
    ['https://mangrove.reviews/list?signature=test'],
    [
      'https://api.example.com/v1/local-directory?license=ODbL-1.0&limit=50&offset=0',
    ],
  ]);
});

test('keeps a back action while scrolling and only pins mapped practices', () => {
  const listing = { ...mockListings[0], latitude: 12.95, longitude: 80.2 };
  const actions = (label: string) =>
    tree.root.findAllByProps({ accessibilityLabel: label });
  Renderer.act(() =>
    tree.update(
      profile({ ...listing, sourceName: 'Tamil Nadu Government Gazette' }),
    ),
  );
  expect(tree.root.findAllByType('map-marker' as any)).toHaveLength(0);
  Renderer.act(() => tree.update(profile(mockListings[0])));
  expect(tree.root.findAllByType('map-marker' as any)).toHaveLength(0);
  Renderer.act(() => tree.update(profile(listing)));
  expect(tree.root.findByType('map-marker' as any).props.coordinate).toEqual({latitude:12.95,longitude:80.2});
  Renderer.act(() =>
    tree.root.findByType(ScrollView).props.onScroll({
      nativeEvent: { contentOffset: { y: 52 } },
    }),
  );
  expect(tree.root.findByType(BusinessProfileHeader).props.compact).toBe(true);
  Renderer.act(() => actions('Back')[0].props.onPress());
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});

test('business listings retain their own details without doctor badges', () => {
  const rows = [
    { ...mockListings[0], kind: 'business' as const, name: 'Example shop' },
  ];
  mockReadDirectory.mockReturnValueOnce({
    ...directoryResult,
    data: { pages: [{ data: rows }] },
    hasNextPage: false,
  });
  Renderer.act(() => tree.update(<LocalDirectoryScreen />));
  const card = tree.root
    .findAllByType('directory-card' as any)
    .find(node => node.props.onPress)!;
  Renderer.act(() => card.props.onPress());
  const text = tree.root
    .findByType(Modal)
    .findAllByType(Text)
    .map(node => node.props.children);
  expect(text).toContain('Business contact');
  expect(text).not.toContain('Unverified');
  expect(mockNavigate).not.toHaveBeenCalled();
});

test('shows a mapped TNMC hospital affiliation with a caution and ward details', () => {
  const row = {
    ...mockListings[0], name: 'A EXAMPLE KUMAR',
    subcategory: 'TNMC 123456 · M.B.B.S., MEDICAL UNIVERSITY 2023',
    sourceName: 'Published hospital clinical affiliation (roster 2026-03) · OpenStreetMap contributors',
  };
  Renderer.act(() => tree.update(profile(row)));
  const text = tree.root.findAllByType(Text).map(node => node.props.children);
  expect(text).toContain('Affiliated hospital');
  expect(text).toContain('Published hospital clinical affiliation. Confirm the doctor’s current department and outpatient availability with the hospital before visiting.');
  expect(tree.root.findByType(BusinessProfileHeader).props.name).toBe('A Example Kumar');
  expect(text).toContain('Unverified');
});
