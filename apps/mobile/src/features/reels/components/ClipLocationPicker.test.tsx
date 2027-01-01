import React from 'react';
import { TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import { PressableScale } from '@/shared/components/PressableScale';
import { LocationPicker } from '@/shared/location/LocationPicker';
import { findLocationDistrict, locationSelection } from '@/shared/location/locationData';
import type { BusinessPlace } from '@/features/provider-onboarding/utils/placeSearch';
import { ClipLocationPicker } from './ClipLocationPicker';

const mockPlaces = jest.fn<Promise<BusinessPlace[]>, [string]>();
const mockStorage = new Map<string, string>();

jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/location/LocationPicker', () => require('@/test/componentMocks').locationPickerModule);
jest.mock('@/shared/services/storage', () => ({
  storage: {
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => mockStorage.set(key, value),
  },
}));
jest.mock('@/features/provider-onboarding/utils/placeSearch', () => ({
  searchPlaces: (query: string) => mockPlaces(query),
}));
jest.mock('./ClipComposerPanel', () => ({
  ClipComposerPanel: ({ children, fullScreenContent }: React.PropsWithChildren<{ fullScreenContent?: React.ReactNode }>) =>
    fullScreenContent ?? children,
}));

const viewer = { type: 'personal', id: 'creator' } as const;
const onLocation = jest.fn();
const onClose = jest.fn();
let tree: Renderer.ReactTestRenderer | undefined;

function render(as: React.ComponentProps<typeof ClipLocationPicker>['viewer'] = viewer) {
  Renderer.act(() => {
    tree = Renderer.create(
      <ClipLocationPicker viewer={as} location={null} onLocation={onLocation} onClose={onClose} />,
    );
  });
}

const controls = () => tree!.root.findAllByType(PressableScale);
const button = (label: string) => controls().find(item => item.props.accessibilityLabel === label)!;
const press = (label: string) => Renderer.act(() => button(label).props.onPress());
const field = () => tree!.root.findByType(TextInput);

beforeEach(() => {
  mockStorage.clear();
  jest.clearAllMocks();
});

afterEach(() => {
  Renderer.act(() => tree?.unmount());
  tree = undefined;
});

test('adds an area with one tap and limits recently used places to the publishing profile', () => {
  render();
  press('Add Chennai');
  expect(onLocation).toHaveBeenCalledWith({ name: 'Chennai' });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(JSON.parse(mockStorage.get('clip-recent-places:personal:creator')!)).toEqual([{ name: 'Chennai' }]);

  mockStorage.set('clip-recent-places:personal:creator', JSON.stringify([{ name: 'Marina Beach' }]));
  Renderer.act(() => tree!.unmount());
  render({ id: 'different', type: 'personal' });
  expect(button('Add Marina Beach')).toBeUndefined();
  Renderer.act(() => tree!.unmount());
  render();
  expect(button('Add Marina Beach')).toBeDefined();
});

test('ignores stale address results when the query changes and applies new matched coordinates', async () => {
  render();
  let resolveOld!: (results: BusinessPlace[]) => void;
  mockPlaces.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }));
  Renderer.act(() => field().props.onChangeText('Marina'));
  Renderer.act(() => { void button('Search addresses').props.onPress(); });
  Renderer.act(() => field().props.onChangeText('Fort'));
  await Renderer.act(async () => resolveOld([{ address: 'Marina Beach, India', latitude: 13, longitude: 80 }]));
  expect(button('Add Marina Beach, India')).toBeUndefined();

  mockPlaces.mockResolvedValueOnce([{ address: 'Fort St. George, India', latitude: 13.08, longitude: 80.28 }]);
  await Renderer.act(async () => { button('Search addresses').props.onPress(); });
  press('Add Fort St. George, India');
  expect(onLocation).toHaveBeenCalledWith({ name: 'Fort St. George, India', latitude: 13.08, longitude: 80.28 });
});

test('uses the inline browse picker and keeps confirmed GPS coordinates out of suggestions', () => {
  render();
  press('Browse areas and GPS');
  const browser = tree!.root.findByType(LocationPicker);
  expect(browser.props.presentation).toBe('inline');
  const area = locationSelection(findLocationDistrict('Chennai')!);
  const point = { latitude: 13.08, longitude: 80.28 };
  Renderer.act(() => browser.props.onSelect({ ...area, point, source: 'gps' }));
  expect(onLocation).toHaveBeenCalledWith({ name: 'Chennai', ...point });
  expect(JSON.parse(mockStorage.get('clip-recent-places:personal:creator')!)).toEqual([{ name: 'Chennai' }]);
});
