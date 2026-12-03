import React from 'react';
import Renderer from 'react-test-renderer';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import type { PublishingIdentity } from '@/shared/api/publishingHooks';
import { PressableScale } from '@/shared/components/PressableScale';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { FloatingPillTabBar } from './FloatingPillTabBar';

const mockDispatch = jest.fn();
const mockTabPress = jest.fn(() => ({ defaultPrevented: false }));
const mockCloseComments = jest.fn();
let mockCommentsOpen = false;
let mockActive: PublishingIdentity | null;

jest.mock('@react-navigation/bottom-tabs', () => ({
  BottomTabBarHeightCallbackContext: require('react').createContext(null),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 20, left: 0, right: 0 }),
}));
jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/navigation/CommentsBottomSheetHost', () => ({ CommentsBottomSheetHost: () => null }));
jest.mock('@/shared/store/commentsSheetStore', () => ({
  useCommentsSheetStore: (select: (state: unknown) => unknown) => select({ open: mockCommentsOpen, requestClose: mockCloseComments }),
}));
jest.mock('@/shared/store/cartStore', () => ({ useCartStore: () => 0 }));
jest.mock('@/shared/hooks/useKnockUnreadCounts', () => ({ useKnockUnreadCounts: () => ({ messages: 0 }) }));
jest.mock('@/shared/context/AuthProvider', () => ({
  useAuth: () => ({ user: { displayName: 'Personal account', avatarUrl: 'https://example.com/personal.png' } }),
}));
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: mockActive }) }));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));

const tabs = [
  ['PlayFeed', 'Clips'], ['Flash', 'Flash'], ['Needs', 'Needs'],
  ['Community', 'Nexus'], ['Knock', 'Knock'], ['Shop', 'Shop'], ['Settings', 'Settings'],
];
const props = {
  state: { key: 'main-tabs', index: 1, routes: tabs.map(([name]) => ({ key: name, name })) },
  descriptors: Object.fromEntries(tabs.map(([name, label]) => [name, { options: { tabBarAccessibilityLabel: label } }])),
  navigation: {
    dispatch: mockDispatch,
    emit: mockTabPress,
  },
} as unknown as BottomTabBarProps;

let tree: Renderer.ReactTestRenderer;
function render(input = props) {
  Renderer.act(() => { tree = Renderer.create(<FloatingPillTabBar {...input} />); });
  return tree.root.findAllByType(PressableScale);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockActive = null;
  mockCommentsOpen = false;
});
afterEach(() => Renderer.act(() => tree.unmount()));

test('uses the avatar as the Settings tab button', () => {
  const buttons = render();
  expect(buttons.map(button => button.props.accessibilityLabel)).toEqual(tabs.map(([, label]) => label));
  expect(tree.root.findByType(ProfileAvatar).props.uri).toBe('https://example.com/personal.png');
  Renderer.act(() => buttons.at(-1)!.props.onPress());
  expect(mockTabPress).toHaveBeenCalledWith({ type: 'tabPress', target: 'Settings', canPreventDefault: true });
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'JUMP_TO', payload: { name: 'Settings', params: undefined } }));
});

test('excludes the swipe-only uploader from tabs and hides the bar when it is active', () => {
  const routes = [{ key: 'clip-upload', name: 'ClipUpload' }, ...props.state.routes];
  const state = { ...props.state, index: 1, routes };
  const buttons = render({ ...props, state });
  expect(buttons.map(button => button.props.accessibilityLabel)).toEqual(tabs.map(([, label]) => label));
  expect(buttons[0].props.accessibilityState.selected).toBe(true);
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...state, index: 0 }} />));
  expect(tree.toJSON()).toBeNull();
});

test('shows the active business logo and waits for comments to close before opening Settings', () => {
  mockActive = { id: 'studio', type: 'provider', name: 'Studio', avatarUrl: 'https://example.com/studio.png' };
  mockCommentsOpen = true;
  const buttons = render();
  expect(tree.root.findByType(ProfileAvatar).props).toMatchObject({
    name: 'Studio', uri: 'https://example.com/studio.png', business: true,
  });
  Renderer.act(() => buttons.at(-1)!.props.onPress());
  expect(mockDispatch).not.toHaveBeenCalled();
  Renderer.act(() => mockCloseComments.mock.calls[0][0]());
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'JUMP_TO', payload: { name: 'Settings', params: undefined } }));
});


test.each(['ios', 'android'] as const)('Settings selection and reset preserve the Knock route on %s', platform => {
  const { Platform } = require('react-native');
  jest.replaceProperty(Platform, 'OS', platform);
  const settingsIndex = tabs.findIndex(([name]) => name === 'Settings');
  const knockIndex = tabs.findIndex(([name]) => name === 'Knock');
  const routes = [...props.state.routes];
  routes[settingsIndex] = {
    ...routes[settingsIndex],
    state: { key: 'settings-stack', index: 1, routes: [{ name: 'AccountSettings' }, { name: 'MyRewards' }] },
  };
  const knock = routes[knockIndex];
  const buttons = render({ ...props, state: { ...props.state, index: settingsIndex, routes } });
  expect(buttons[settingsIndex].props.accessibilityState.selected).toBe(true);
  expect(buttons[knockIndex].props.accessibilityState.selected).toBe(false);
  Renderer.act(() => buttons[settingsIndex].props.onPress());
  expect(mockDispatch).toHaveBeenCalledWith({ type: 'POP_TO_TOP', target: 'settings-stack' });
  expect(mockDispatch).toHaveBeenCalledTimes(1);
  routes[settingsIndex] = { ...routes[settingsIndex], state: { key: 'settings-stack', index: 0, routes: [{ name: 'AccountSettings' }] } };
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: settingsIndex, routes }} />));
  Renderer.act(() => {
    buttons[settingsIndex].props.onPress();
    buttons[settingsIndex].props.onPress();
    buttons[knockIndex].props.onPress();
  });
  expect(mockDispatch).toHaveBeenCalledTimes(2);
  expect(mockDispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'JUMP_TO', payload: { name: 'Knock', params: undefined } }));
  expect(routes[knockIndex]).toBe(knock);
  jest.restoreAllMocks();
});
