jest.mock('@/shared/location/LocationPicker', () => require('@/test/componentMocks').locationPickerModule);
import React from 'react';
import { AppState, Linking, Modal, Platform, Text, TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import MapView from 'react-native-maps';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { LocationPicker } from '@/shared/location/LocationPicker';
import { ChatLocationCard, ChatLocationPicker } from './ChatLocation';
import { ChatDetailsSheet } from './ChatDetailsSheet';

const mockRead = jest.fn();
const mockPermission = jest.fn();
const mockPrepare = jest.fn();
const mockReadLive = jest.fn();

jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock('react-native-maps', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: React.forwardRef((props: object, ref: object) => React.createElement(View, { ...props, ref })),
    Marker: () => null,
    PROVIDER_GOOGLE: 'google',
  };
});
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('@/shared/components/KeyboardAwareScrollView', () => ({
  KeyboardAwareScrollView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/PressableScale', () => ({
  PressableScale: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({}) }));
jest.mock('@/features/provider-onboarding/utils/deviceLocation', () => ({
  readCurrentPosition: () => mockRead(),
  ensureLocationPermission: () => mockPermission(),
}));
jest.mock('@/features/provider-onboarding/utils/placeSearch', () => ({
  formatCoordinates: () => 'Selected coordinates',
  searchPlaces: jest.fn(),
}));
jest.mock('../chatLiveLocation', () => ({
  chatLiveLocationAvailable: true,
  getChatLiveLocation: (...args: unknown[]) => mockReadLive(...args),
  prepareChatLiveLocation: (...args: unknown[]) => mockPrepare(...args),
  useChatLiveSharing: () => false,
}));
jest.mock('./ChatDetailsSheet', () => ({ ChatDetailsSheet: ({ children }: React.PropsWithChildren) => children }));

const viewerProfile = { id: 'viewer', type: 'personal' } as const;
const scope = { type: 'group', conversationId: 'group' } as const;
let picker: Renderer.ReactTestRenderer;
const choose = jest.fn();
const close = jest.fn();

const render = async () => Renderer.act(async () => {
  picker = Renderer.create(<ChatLocationPicker visible viewerProfile={viewerProfile} scope={scope} chatName="Weekend group" onChoose={choose} onClose={close} />);
});
const tap = (title: string) => Renderer.act(async () => {
  picker.root.findAllByType(Button).find(node => node.props.title === title)!.props.onPress();
});
const select = (title: string) => Renderer.act(async () => {
  picker.root.findAllByType(PressableScale).find(node => node.findAllByType(Text).some(text => text.props.children === title))!.props.onPress();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockPermission.mockResolvedValue(true);
});
afterEach(() => Renderer.act(() => picker?.unmount()));

it('lets a user attach a deliberate map pin after denying location access', async () => {
  mockRead.mockRejectedValueOnce(new Error('Permission denied. Place a pin manually.'));
  await render();
  expect(picker.root.findByType(MapView).props.provider).toBe(Platform.OS === 'android' ? 'google' : undefined);
  expect(picker.root.findByType(Modal).props.visible).toBe(true);
  expect(picker.root.findAllByType(Button).find(node => node.props.title === 'Attach location')?.props.disabled).toBe(true);
  await select('Use current location');
  expect(picker.root.findAllByType(Text).some(node => node.props.children === 'Permission denied. Place a pin manually.')).toBe(true);
  expect(close).not.toHaveBeenCalled();
  expect(picker.root.findByType(Modal).props.visible).toBe(true);
  await Renderer.act(async () => picker.root.findByType(MapView).props.onPress({
    nativeEvent: { coordinate: { latitude: 13.2, longitude: 80.3 } },
  }));
  await Renderer.act(async () => picker.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'Location label')!.props.onChangeText('Meet here'));
  expect(choose).not.toHaveBeenCalled();
  await tap('Attach location');
  expect(choose).toHaveBeenCalledWith({ kind: 'location', latitude: 13.2, longitude: 80.3, label: 'Meet here' });
  expect(close).toHaveBeenCalledTimes(1);
});

it('opens a received location directly from the map preview', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  try {
    await Renderer.act(async () => {
      picker = Renderer.create(
        <ChatLocationCard payload={{ kind: 'location', latitude: 13.2, longitude: 80.3, label: 'Cafe' }} viewerProfile={viewerProfile} />,
      );
    });
    expect(picker.root.findByType(MapView).props.provider).toBe(Platform.OS === 'android' ? 'google' : undefined);
    const preview = picker.root.findAllByType(PressableScale).find(node => node.props.accessibilityLabel === 'Open Cafe in Maps');
    await Renderer.act(async () => preview!.props.onPress());
    expect(open).toHaveBeenCalledWith(Platform.OS === 'ios'
      ? 'https://maps.apple.com/?ll=13.2%2C80.3'
      : 'geo:13.2,80.3?q=13.2%2C80.3');
  } finally {
    open.mockRestore();
  }
});

it('opens the live map inside chat and hides the point when the share ends', async () => {
  jest.useFakeTimers();
  const originalState = AppState.currentState;
  AppState.currentState = 'active';
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  try {
    const updatedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 30_000).toISOString();
    const point = { latitude: 13.2, longitude: 80.3, recordedAt: updatedAt };
    mockReadLive
      .mockResolvedValueOnce({ status: 'active', expiresAt, point, updatedAt, canStop: false })
      .mockResolvedValueOnce({ status: 'active', expiresAt, point: { ...point, latitude: 13.3 }, updatedAt, canStop: false })
      .mockResolvedValueOnce({ status: 'ended', expiresAt, point: null, updatedAt: null, canStop: false });

    await Renderer.act(async () => {
      picker = Renderer.create(<ChatLocationCard payload={{ kind: 'live_location', sessionId: 'session' }} viewerProfile={viewerProfile} />);
    });
    const preview = picker.root.findAllByType(PressableScale).find(node => node.props.accessibilityLabel?.startsWith('View live map'));
    await Renderer.act(async () => preview!.props.onPress());
    const sheet = picker.root.findByType(ChatDetailsSheet);
    expect(sheet.findByType(MapView).props.region).toMatchObject({ latitude: 13.2, longitude: 80.3 });
    expect(open).not.toHaveBeenCalled();
    await Renderer.act(async () => jest.advanceTimersByTime(8_000));
    expect(sheet.findByType(MapView).props.region).toMatchObject({ latitude: 13.3, longitude: 80.3 });
    await Renderer.act(async () => jest.advanceTimersByTime(8_000));
    expect(sheet.findAllByType(MapView)).toHaveLength(0);
    expect(sheet.findAllByType(Button)).toHaveLength(0);
    expect(sheet.findAllByType(Text).some(node => node.props.children === 'Live location ended')).toBe(true);
  } finally {
    open.mockRestore();
    AppState.currentState = originalState;
    jest.useRealTimers();
  }
});

it('centers the map on a browsing area and still requires an exact pin', async () => {
  await render();
  await select('Browse map areas');
  await Renderer.act(async () => picker.root.findByType(LocationPicker).props.onSelect({
    id: 'test-district', name: 'Chennai', district: 'Chennai', kind: 'district', source: 'manual',
    point: { latitude: 13.2, longitude: 80.3 },
  }));
  expect(picker.root.findByType(MapView).props.initialRegion).toMatchObject({ latitude: 13.2, longitude: 80.3 });
  expect(picker.root.findAllByType(Button).find(node => node.props.title === 'Attach location')?.props.disabled).toBe(true);
  expect(choose).not.toHaveBeenCalled();
});

it('returns from browsing to the exact map pin draft on native Back', async () => {
  await render();
  await Renderer.act(async () => picker.root.findByType(MapView).props.onPress({
    nativeEvent: { coordinate: { latitude: 13.2, longitude: 80.3 } },
  }));
  const label = () => picker.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'Location label')!;
  await Renderer.act(async () => label().props.onChangeText('Meet here'));
  await select('Browse map areas');
  await Renderer.act(async () => picker.root.findByType(Modal).props.onRequestClose());

  expect(picker.root.findAllByType(LocationPicker)).toHaveLength(0);
  expect(picker.root.findByType(MapView).props.initialRegion).toMatchObject({ latitude: 13.2, longitude: 80.3 });
  expect(label().props.value).toBe('Meet here');
  expect(choose).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it('asks permission before preparing the chosen timed share and dismisses the picker', async () => {
  const prepared = { kind: 'live_location', sessionId: 'session' };
  mockPrepare.mockResolvedValueOnce(prepared);
  await render();
  await select('Live location');
  await select('1 hour');
  expect(mockPermission).not.toHaveBeenCalled();
  expect(mockPrepare).not.toHaveBeenCalled();
  await tap('Attach live location');
  expect(mockPermission).toHaveBeenCalledTimes(1);
  expect(mockPrepare).toHaveBeenCalledWith(viewerProfile, scope, 60, expect.anything());
  expect(choose).toHaveBeenCalledWith(prepared);
  expect(close).toHaveBeenCalledTimes(1);
});
