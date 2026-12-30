jest.mock('@/features/services/components/ProviderGoogle', () => ({
  useDirectoryGoogle: () => null,
  LiveDirectoryCard: ({children}: any) => children(null),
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
const mockPracticeAvailability = jest.fn(() => ({ data: true }));
const mockReadDirectory = jest.fn((_: unknown) => ({
  data: { pages: [{ data: mockListings }] },
  isRefetching: false,
  isFetchingNextPage: false,
  hasNextPage: true,
  fetchNextPage: mockFetchNextPage,
}));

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
jest.mock('@/shared/components/EmptyState', () => ({
  EmptyState: 'directory-empty',
}));

let tree: Renderer.ReactTestRenderer;
beforeEach(() => {
  jest.clearAllMocks();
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
        'TNMC 123456',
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
  const field = (label: string) =>
    tree.root
      .findAllByType(TextInput)
      .find(node => node.props.accessibilityLabel === label)!;
  Renderer.act(() => field('District').props.onChangeText(' Chennai '));
  Renderer.act(() =>
    field('Ward number or LGD code').props.onChangeText('179'),
  );
  Renderer.act(() => button('Apply filters').props.onPress());
  expect(mockReadDirectory).toHaveBeenLastCalledWith({
    q: 'example',
    kind: 'practice',
    district: 'Chennai',
    ward: '179',
    category: '',
  });
  expect(tree.root.findByType(FlatList).props.data).toEqual(mockListings);
  Renderer.act(() => button('Load more').props.onPress());
  expect(mockFetchNextPage).toHaveBeenCalledTimes(1);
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
    data: { pages: [{ data: rows }] },
    isRefetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    fetchNextPage: mockFetchNextPage,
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
