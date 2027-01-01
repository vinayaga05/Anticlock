jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('@/features/services/components/ProviderGoogle', () => ({
  useDirectoryGoogle: () => mockGoogle,
}));
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
let mockGoogle: any;
jest.mock('react-native-maps', () => ({
  __esModule: true,
  default: 'native-map',
  Marker: 'map-marker',
  PROVIDER_GOOGLE: 'google',
}));
import React from 'react';
import Renderer from 'react-test-renderer';
import { Text } from 'react-native';
import { DirectoryServiceProfileScreen } from './DirectoryServiceProfileScreen';
const mockBack = jest.fn();
let mockQuery: any;
jest.mock('@tanstack/react-query', () => ({ useQuery: () => mockQuery }));
jest.mock('@/shared/api/client', () => ({ apiRequest: jest.fn() }));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  'react-native-safe-area-context',
  () => require('@/test/componentMocks').safeAreaModule,
);
jest.mock(
  '@/features/business-profile/components/BusinessProfileHeader',
  () => ({
    BusinessProfileHeader: (p: any) =>
      require('react').createElement('directory-header', p),
  }),
);
jest.mock('@/features/business-profile/components/ProfileLayout', () => ({
  CompactProfileBar: () => null,
  ProfileSection: ({ children }: any) => <>{children}</>,
  ProfileAction: (p: any) =>
    require('react').createElement('directory-action', p),
  profileColors: () => ({}),
  profileStyles: { sections: {} },
}));
jest.mock('@/shared/components/ScrollToTop', () => ({
  ScrollView: ({ children }: any) => <>{children}</>,
}));
jest.mock('@/shared/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: any) => <>{children}</>,
}));
jest.mock('@/shared/components/EmptyState', () => ({
  EmptyState: (p: any) => require('react').createElement('empty-state', p),
}));
jest.mock('@/shared/components/Button', () => ({
  Button: (p: any) => require('react').createElement('profile-button', p),
}));
jest.mock('../components/DirectoryListingInfo', () => ({
  DirectoryContacts: () => null,
  DirectoryRating: () => null,
  DirectorySources: () => null,
}));
let tree: Renderer.ReactTestRenderer;
const listing = {
  id: 'local',
  name: 'Sourced business',
  sourceName: 'OpenStreetMap contributors',
  district: 'Chennai',
  latitude: null,
  longitude: null,
  rating: null,
  reviewCount: null,
  details: {
    recordType: 'property_business',
    retrievedAt: '2026-12-29T16:00:00Z',
    sourceUpdatedAt: '2021-01-01T00:00:00Z',
    availability: 'unknown',
    classificationEvidence: {},
  },
};
beforeEach(() => {
  mockGoogle = null;
  mockQuery = { data: listing };
});
afterEach(() => {
  if (tree) Renderer.act(() => tree.unmount());
});
const render = () =>
  Renderer.act(() => {
    tree = Renderer.create(
      <DirectoryServiceProfileScreen
        route={{ params: { id: 'local' } } as any}
        navigation={{ goBack: mockBack } as any}
      />,
    );
  });
const text = () =>
  tree.root
    .findAllByType(Text)
    .flatMap(n => n.props.children)
    .flat(Infinity)
    .filter(x => typeof x === 'string')
    .join(' ');
test('uses the shared profile header and labels property contacts without rental availability', () => {
  render();
  expect(tree.root.findByType('directory-header' as any).props.category).toBe(
    'Property business',
  );
  expect(text()).toContain(
    'No available rental or property advert has been sourced',
  );
  expect(
    tree.root.findByType('directory-header' as any).props.directoryKind,
  ).toBe('service');
  expect(text()).not.toContain('Retrieved');
  expect(text()).not.toContain('Source last edited');
  expect(tree.root.findAllByType('map-marker' as any)).toHaveLength(0);
  expect(text()).toContain('Public contact not recorded');
});
test('uses the hospital classification for the provider profile category', () => {
  mockQuery = {
    data: {
      ...listing,
      name: 'Government General Hospital',
      kind: 'practice',
      category: 'Doctors',
      subcategory: 'Hospital',
      details: { ...listing.details, recordType: 'service_provider' },
    },
  };
  render();
  const header = tree.root.findByType('directory-header' as any);
  expect(header.props.category).toBe('Hospital');
  expect(text()).toContain('Record type Service provider Category Hospital');
  expect(text()).not.toContain('Doctors');
});
test('shows licensed image attribution and keeps unknown dietary subtypes absent', () => {
  mockQuery = {
    data: {
      ...listing,
      details: {
        ...listing.details,
        recordType: 'food_business',
        image: {
          url: 'https://upload.wikimedia.org/test.jpg',
          sourceUrl: 'https://commons.wikimedia.org/wiki/File:Test.jpg',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
          author: 'Source author',
          caption: 'Source caption',
        },
      },
    },
  };
  render();
  expect(tree.root.findByType('directory-header' as any).props.coverUrl).toBe(
    'https://upload.wikimedia.org/test.jpg',
  );
  expect(text()).toContain('Source author');
  expect(text()).not.toContain('Cuisine as sourced');
  expect(text()).not.toContain('Dietary tags as sourced');
});
test('has an error recovery action rather than showing a stale removed record', () => {
  mockQuery = { isError: true, refetch: jest.fn() };
  render();
  const empty = tree.root.findByType('empty-state' as any);
  expect(empty.props.title).toBe('Could not load this directory record');
  Renderer.act(() => empty.props.onAction());
  expect(mockQuery.refetch).toHaveBeenCalled();
});

test('shows recorded hours and a pin at the supplied coordinates', () => {
  mockQuery = {
    data: {
      ...listing,
      latitude: 13,
      longitude: 80,
      details: {
        ...listing.details,
        openingHours: 'Mo-Fr 10:00-18:00',
        sourceDates: { survey: '2020' },
      },
    },
  };
  render();
  expect(tree.root.findByType('map-marker' as any).props.coordinate).toEqual({
    latitude: 13,
    longitude: 80,
  });
  expect(text()).toContain('Mo-Fr 10:00-18:00');
  expect(text()).not.toContain('survey');
  expect(tree.root.findAllByProps({ label: 'Get directions' })).toHaveLength(0);
});

test('Needs keeps Google details and skips the shop catalog even when supplied', () => {
  mockGoogle = {
    rating: 4,
    userRatingCount: 4900,
    googleMapsUri: 'https://maps.google.com/?cid=42',
    photo: { src: 'https://example.org/branch.jpg', authorAttributions: [] },
  };
  mockQuery = {
    data: {
      ...listing,
      latitude: 11,
      longitude: 78,
      googleAvailable: true,
      merchantProducts: [
        {
          name: 'Special Mysore pak',
          url: 'https://merchant.test/special',
          imageUrl: 'https://merchant.test/photo.jpg',
          price: { paise: 20476, variant: '250 g', observedOn: '2026-12-30' },
        },
      ],
    },
  };
  render();
  const header = tree.root.findByType('directory-header' as any);
  expect(header.props.directoryPhoto).toBe(mockGoogle.photo);
  expect(header.props.googleRating.props.google).toBe(mockGoogle);
  expect(header.props.rating).toBeNull();
  expect(text()).not.toMatch(/Mysore pak|₹204\.76|merchant site|branch stock/);
  expect(tree.root.findAll(
    n => n.props.source?.uri === 'https://merchant.test/photo.jpg',
  )).toHaveLength(0);
  expect(tree.root.findByType('map-marker' as any).props.coordinate).toEqual({
    latitude: 11,
    longitude: 78,
  });
  expect(tree.root.findByType('native-map' as any).props.initialCamera).toMatchObject({
    center: { latitude: 11, longitude: 78 },
    zoom: 15,
  });
});
