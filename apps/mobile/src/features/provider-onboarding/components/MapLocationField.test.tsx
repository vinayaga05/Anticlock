jest.mock('@/shared/location/LocationPicker', () => require('@/test/componentMocks').locationPickerModule);
import React from 'react';
import Renderer from 'react-test-renderer';
import { Modal, Platform, TextInput } from 'react-native';
import { MapLocationField } from './MapLocationField';

const mockSearch = jest.fn(), mockReverse = jest.fn(), mockLocate = jest.fn(), mockSave = jest.fn(), mockAnimate = jest.fn();
jest.mock('../utils/placeSearch', () => ({ formatCoordinates: (point: any) => `${point.latitude}, ${point.longitude}`, searchPlaces: (...args: any[]) => mockSearch(...args), reversePlace: (...args: any[]) => mockReverse(...args) }));
jest.mock('../utils/deviceLocation', () => ({ readCurrentPosition: () => mockLocate() }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View, useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@/shared/components/Button', () => ({ Button: ({ title, ...props }: any) => { const { Pressable, Text } = require('react-native'); return <Pressable {...props} accessibilityLabel={title}><Text>{title}</Text></Pressable>; } }));
jest.mock('react-native-maps', () => {
  const React = require('react'); const { View } = require('react-native');
  return { __esModule: true, PROVIDER_GOOGLE: 'google', default: React.forwardRef((props: any, ref: any) => { React.useImperativeHandle(ref, () => ({ animateToRegion: mockAnimate })); return <View {...props} testID="business-map" />; }) };
});
let tree: Renderer.ReactTestRenderer;
const descriptor = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
const place = { latitude: 13.01, longitude: 80.23, address: '10 Test Road, Chennai', city: 'Chennai', pincode: '600020' };
const button = (name: string) => tree.root.findAll(node => node.props.accessibilityLabel === name && node.props.onPress)[0];
const map = () => tree.root.findAll(node => node.props.testID === 'business-map' && node.props.onMapLoaded)[0];
async function press(name: string) { await Renderer.act(async () => button(name).props.onPress()); }
beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); mockSearch.mockResolvedValue([place]); mockReverse.mockResolvedValue({ ...place, address: 'Exact business entrance' }); mockLocate.mockRejectedValue(new Error('Location permission was denied. Search or move the pin manually.')); });
afterEach(() => { Renderer.act(() => tree.unmount()); Object.defineProperty(Platform, 'OS', descriptor); jest.useRealTimers(); });

test.each(['ios', 'android'])('%s searches, moves, confirms and restores a pin after denied GPS', async platform => {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: platform });
  await Renderer.act(async () => { tree = Renderer.create(<MapLocationField value={null} addressQuery="" onChange={mockSave} />); });
  await press('Choose on map');
  await press('Choose directly on map');
  expect(mockLocate).not.toHaveBeenCalled(); expect(mockSearch).not.toHaveBeenCalled();
  await Renderer.act(async () => map().props.onMapLoaded());
  expect(button('Confirm location').props.disabled).toBe(true);
  await press('Confirm location'); expect(mockSave).not.toHaveBeenCalled();
  await press('Use my current location'); expect(mockLocate).toHaveBeenCalledTimes(1);
  Renderer.act(() => tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'Search business address')!.props.onChangeText('Test Road'));
  await press('Find address'); await press(place.address);
  await Renderer.act(async () => map().props.onRegionChangeComplete({ latitude: 13.012, longitude: 80.234 }, { isGesture: true }));
  await Renderer.act(async () => jest.advanceTimersByTime(400));
  await press('Confirm location');
  expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ latitude: '13.012000', longitude: '80.234000', pinConfirmed: true, address: 'Exact business entrance' }));
  const saved = mockSave.mock.calls[0][0];
  await Renderer.act(async () => tree.update(<MapLocationField value={saved} addressQuery={saved.address} onChange={mockSave} />));
  await press('Adjust on map');
  expect(map().props.initialRegion).toMatchObject({ latitude: 13.012, longitude: 80.234 });
  expect(tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'Suggested business address')!.props.value).toBe(saved.address);
});

test('map/search failures retain the draft and expose Retry; cancelling never saves it', async () => {
  await Renderer.act(async () => { tree = Renderer.create(<MapLocationField value={null} addressQuery="Test Road" onChange={mockSave} />); });
  await press('Choose on map');
  await press('Choose directly on map');
  mockSearch.mockRejectedValueOnce(new Error('Offline'));
  await press('Find address'); expect(button('Retry')).toBeDefined();
  await press('Retry'); await press(place.address);
  await Renderer.act(async () => jest.advanceTimersByTime(15_000));
  expect(button('Retry map')).toBeDefined(); expect(button('Confirm location').props.disabled).toBe(true);
  await press('Retry map');
  expect(map().props.initialRegion).toMatchObject({ latitude: place.latitude, longitude: place.longitude });
  expect(tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'Suggested business address')!.props.value).toBe(place.address);
  await press('Cancel'); expect(mockSave).not.toHaveBeenCalled();
});


test('a search chosen before native map readiness is centered when the map becomes ready', async () => {
  await Renderer.act(async () => { tree = Renderer.create(<MapLocationField value={null} addressQuery="Test Road" onChange={mockSave} />); });
  await press('Choose on map');
  await press('Choose directly on map');
  await press('Find address'); await press(place.address);
  expect(mockAnimate).not.toHaveBeenCalled();
  Renderer.act(() => map().props.onMapReady());
  expect(mockAnimate).toHaveBeenLastCalledWith(expect.objectContaining({ latitude: place.latitude, longitude: place.longitude }), 0);
  mockAnimate.mockClear();
  Renderer.act(() => map().props.onRegionChangeComplete({ latitude: 13.02, longitude: 80.24, latitudeDelta: 0.001, longitudeDelta: 0.001 }, { isGesture: true }));
  expect(mockAnimate).not.toHaveBeenCalled();
});

test('typing a corrected address cancels a pending reverse lookup and keeps the pin', async () => {
  await Renderer.act(async () => { tree = Renderer.create(<MapLocationField value={null} addressQuery="" onChange={mockSave} />); });
  await press('Choose on map');
  await press('Choose directly on map');
  Renderer.act(() => map().props.onMapLoaded());
  Renderer.act(() => map().props.onPress({ nativeEvent: { coordinate: place } }));
  Renderer.act(() => tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'Suggested business address')!.props.onChangeText('Shop 7, exact entrance'));
  await Renderer.act(async () => jest.advanceTimersByTime(400));
  expect(mockReverse).not.toHaveBeenCalled();
  await press('Confirm location');
  expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ address: 'Shop 7, exact entrance', latitude: '13.010000', longitude: '80.230000' }));
});

test('GPS success releases the busy state while reverse lookup is debounced', async () => {
  mockLocate.mockResolvedValueOnce(place);
  await Renderer.act(async () => { tree = Renderer.create(<MapLocationField value={null} addressQuery="" onChange={mockSave} />); });
  await press('Choose on map'); await press('Choose directly on map'); await press('Use my current location');
  expect(button('Use my current location').props.disabled).toBe(false);
  await Renderer.act(async () => jest.advanceTimersByTime(400));
  expect(mockReverse).toHaveBeenCalledWith(expect.objectContaining({ latitude: place.latitude, longitude: place.longitude }));
});

test('restores the confirmed address embedded in a saved location when separate fields are blank', async () => {
  const saved = { ...place, pinConfirmed: true };
  await Renderer.act(async () => { tree = Renderer.create(<MapLocationField value={saved} addressQuery="" addressParts={{ address: '' }} onChange={mockSave} />); });
  await press('Adjust on map');
  expect(tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'Suggested business address')!.props.value).toBe(place.address);
});

test('choosing an area centers the map without validating a business entrance', async () => {
  await Renderer.act(async () => { tree = Renderer.create(<MapLocationField value={null} addressQuery="" onChange={mockSave} />); });
  await press('Choose on map');
  const picker = tree.root.findByType('location-picker' as any);
  Renderer.act(() => picker.props.onSelect({
    id: 'tn-chennai', name: 'Chennai', district: 'Chennai', kind: 'district',
    source: 'manual', point: { latitude: 13.01, longitude: 80.23 },
  }));
  expect(map().props.initialRegion).toMatchObject({ latitude: 13.01, longitude: 80.23 });
  Renderer.act(() => map().props.onMapLoaded());
  expect(button('Confirm location').props.disabled).toBe(true);
  await press('Cancel');
  expect(mockSave).not.toHaveBeenCalled();
});

test('native Back leaves the area picker without discarding the entrance draft', async () => {
  await Renderer.act(async () => { tree = Renderer.create(<MapLocationField value={null} addressQuery="Test Road" onChange={mockSave} />); });
  await press('Choose on map');
  await press('Choose directly on map');
  await press('Find address');
  await press(place.address);
  const address = () => tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'Suggested business address')!;
  Renderer.act(() => address().props.onChangeText('Exact entrance draft'));
  await press('Browse business areas');
  Renderer.act(() => tree.root.findByType(Modal).props.onRequestClose());

  expect(address().props.value).toBe('Exact entrance draft');
  expect(map().props.initialRegion).toMatchObject({ latitude: place.latitude, longitude: place.longitude });
  expect(mockSave).not.toHaveBeenCalled();
});
