import React from 'react';
import { Modal, Platform, Text, TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import MapView from 'react-native-maps';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { ChatLocationCard, ChatLocationPicker } from './ChatLocation';

const mockRead = jest.fn();
const mockPermission = jest.fn();
const mockPrepare = jest.fn();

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
  prepareChatLiveLocation: (...args: unknown[]) => mockPrepare(...args),
  useChatLiveSharing: () => false,
}));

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
  await tap('Use current location');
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

it('uses the platform-native provider for a received location pin', async () => {
  await Renderer.act(async () => {
    picker = Renderer.create(
      <ChatLocationCard payload={{ kind: 'location', latitude: 13.2, longitude: 80.3 }} viewerProfile={viewerProfile} />,
    );
  });
  expect(picker.root.findByType(MapView).props.provider).toBe(Platform.OS === 'android' ? 'google' : undefined);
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
