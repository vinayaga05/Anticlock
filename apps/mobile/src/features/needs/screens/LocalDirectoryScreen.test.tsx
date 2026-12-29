import React from 'react';
import { FlatList, Linking, Text, TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import type { DirectoryListing } from '@/shared/api/localDirectory';
import { LocalDirectoryScreen } from './LocalDirectoryScreen';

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
  const listingCard = tree.root
    .findAllByType('directory-card' as any)
    .find(node => node.props.onPress)!;
  Renderer.act(() => listingCard.props.onPress());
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
