import React from 'react';
import Renderer from 'react-test-renderer';
import { StyleSheet, Text, View } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import type { PublishingIdentity } from '@/shared/api/publishingHooks';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon } from '@/shared/components/AppIcon';
import { GlassSurface } from '@/shared/components/GlassSurface';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { FloatingPillTabBar } from './FloatingPillTabBar';
import { getGlassMaterial } from '@/shared/theme/glassTokens';

const mockPlayFeedback = jest.fn();
const mockPrepareFeedback = jest.fn();
jest.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@/shared/services/tabFeedback', () => ({
  playTabFeedback: () => mockPlayFeedback(),
  prepareTabFeedback: () => mockPrepareFeedback(),
}));
const mockDispatch = jest.fn();
const mockTabPress = jest.fn(() => ({ defaultPrevented: false }));
const mockCloseComments = jest.fn();
let mockCommentsOpen = false;
let mockUnread = 0;
let mockCartCount = 0;
let mockActive: PublishingIdentity | null;
let mockThemeMode = 'light';
let mockReduceMotion = false;
let mockReduceTransparency = false;
jest.mock('@/shared/theme/GlassAccessibility', () => ({
  useGlassAccessibility: () => ({ reduceMotion: mockReduceMotion, reduceTransparency: mockReduceTransparency }),
}));

jest.mock('@react-navigation/bottom-tabs', () => ({
  BottomTabBarHeightCallbackContext: require('react').createContext(null),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 20, left: 0, right: 0 }),
}));
jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock('@/shared/hooks/useTheme', () => ({
  useTheme: () => ({ ...require('@/test/componentMocks').themeModule.useTheme(), mode: mockThemeMode }),
}));
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/navigation/CommentsBottomSheetHost', () => ({ CommentsBottomSheetHost: () => null }));
jest.mock('@/shared/store/commentsSheetStore', () => ({
  useCommentsSheetStore: (select: (state: unknown) => unknown) => select({ open: mockCommentsOpen, requestClose: mockCloseComments }),
}));
jest.mock('@/shared/store/cartStore', () => ({ useCartStore: () => mockCartCount }));
jest.mock('@/shared/hooks/useKnockUnreadCounts', () => ({ useKnockUnreadCounts: () => ({ messages: mockUnread }) }));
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
  state: { key: 'main-tabs', index: 2, routes: tabs.map(([name]) => ({ key: name, name })) },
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
function outerSurface() {
  return tree.root.findAllByType(GlassSurface).find(surface => surface.props.testID === 'main-tab-bar')!;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockActive = null;
  mockCommentsOpen = false;
  mockUnread = 0;
  mockCartCount = 0;
  mockThemeMode = 'light';
  mockReduceMotion = false;
  mockReduceTransparency = false;
});
afterEach(() => Renderer.act(() => tree.unmount()));

test('shows only the circular profile avatar in the Settings tab while preserving its accessible name', () => {
  const buttons = render();
  expect(buttons.map(button => button.props.accessibilityLabel)).toEqual(tabs.map(([, label]) => label));
  expect(tree.root.findByType(ProfileAvatar).props).toMatchObject({ circular: true, uri: 'https://example.com/personal.png' });
  expect(buttons.at(-1)!.findAllByType(Text)).toHaveLength(0);
  expect(buttons.every(button => button.findAllByType(Text).length === 0)).toBe(true);
  expect(tree.root.findByType(ProfileAvatar).props.ringColor).toBeTruthy();
  expect(tree.root.findByType(ProfileAvatar).props.inactiveRingColor).toBeTruthy();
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

test('keeps the common tab bar, icons, Settings and unread count when Flash takes focus', () => {
  mockUnread = 3;
  const buttons = render();
  const pill = outerSurface();
  const initialGeometry = StyleSheet.flatten(pill.props.style);
  const initialIcons = tree.root.findAllByType(AppIcon).map(icon => icon.props.name);

  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: 1 }} />));
  expect(outerSurface()).toBe(pill);
  expect(pill.props.variant).toBe('tabBar');
  expect(pill.props.optics).toBe(true);
  expect(pill.props.dark).toBe(false);
  expect(StyleSheet.flatten(pill.props.style)).toMatchObject(initialGeometry);
  expect(StyleSheet.flatten(pill.props.style).backgroundColor).toBeUndefined();
  expect(tree.root.findAllByType(AppIcon).map(icon => icon.props.name)).toEqual(initialIcons);
  expect(buttons.map(button => button.props.accessibilityLabel)).toEqual([
    'Clips', 'Flash', 'Needs', 'Nexus', 'Knock, 3 unread', 'Shop', 'Settings',
  ]);
  expect(buttons[1].props.accessibilityState.selected).toBe(true);
  expect(tree.root.findByType(ProfileAvatar).props.uri).toBe('https://example.com/personal.png');
  expect(tree.root.findAllByType(View).filter(view => view.props.testID === 'tab-selection-pill')).toHaveLength(1);
  Renderer.act(() => buttons[6].props.onPress());
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'JUMP_TO', payload: { name: 'Settings', params: undefined } }));
  Renderer.act(() => buttons[4].props.onPress());
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'JUMP_TO', payload: { name: 'Knock', params: undefined } }));
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: 0 }} />));
  expect(outerSurface()).toBe(pill);
  expect(pill.props.variant).toBe('tabBar');
  expect(pill.props.optics).toBe(true);
  expect(pill.props.dark).toBe(true);
});

test('moves one persistent selection pill and keeps transparent glyph targets as focus changes', () => {
  render();
  const surface = outerSurface();
  const glyphs = () => tree.root.findAllByType(View).filter(view => view.props.testID === 'tab-glyph');
  const selection = () => tree.root.findAllByType(View).find(view => view.props.testID === 'tab-selection-pill')!;
  const indicator = selection();
  const translation = () => StyleSheet.flatten(selection().props.style).transform[0].translateX;
  const initialX = translation();
  expect(glyphs()).toHaveLength(6);
  for (const index of [6, 0, 1, 4, 2]) {
    Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index }} />));
    expect(outerSurface()).toBe(surface);
    expect(selection()).toBe(indicator);
    expect(translation() > initialX).toBe(index > 2);
    expect(glyphs().every(glyph => !StyleSheet.flatten(glyph.props.style)?.backgroundColor)).toBe(true);
    expect(tree.root.findAllByType(PressableScale)[index].props.accessibilityState.selected).toBe(true);
  }
});

test.each([
  ['light', 1, false],
  ['light', 0, true],
  ['dark', 2, true],
] as const)('uses neutral glass and glyphs with theme %s on tab %s', (mode, index, dark) => {
  mockThemeMode = mode;
  render({ ...props, state: { ...props.state, index } });
  expect(outerSurface().props).toMatchObject({ variant: 'tabBar', optics: true, dark });
  for (const icon of tree.root.findAllByType(AppIcon)) {
    expect(dark ? ['#FFFFFF', '#F0F0F2'] : ['#101113', '#252628']).toContain(icon.props.color);
  }
  const avatar = tree.root.findByType(ProfileAvatar);
  expect(avatar.props.ringColor).toBe(dark ? '#FFFFFF' : '#101113');
  expect(avatar.props.inactiveRingColor).toBe(dark ? '#F0F0F2' : '#252628');
});

test('uses an opaque neutral backdrop when Reduce Transparency is enabled', () => {
  mockReduceTransparency = true;
  render();
  const expectedTint = getGlassMaterial('tabBar', false, true).tint;
  expect(expectedTint).toMatch(/^#[\da-f]{6}$/i);
  const fills = outerSurface().findAllByType(View).map(view => StyleSheet.flatten(view.props.style)?.backgroundColor);
  expect(fills).toContain(expectedTint);
  expect(tree.root.findAllByType(PressableScale).map(button => button.props.accessibilityLabel)).toEqual(tabs.map(([, label]) => label));
});

test('keeps the selection lens unstretched when Reduce Motion is enabled', () => {
  mockReduceMotion = true;
  Renderer.act(() => {
    tree = Renderer.create(<FloatingPillTabBar {...props} tabPosition={{ value: 2.4 } as any} />);
  });
  const selection = tree.root.findAllByType(View).find(view => view.props.testID === 'tab-selection-pill')!;
  const transforms = StyleSheet.flatten(selection.props.style).transform;
  expect(transforms.find((transform: Record<string, number>) => 'scaleX' in transform)?.scaleX).toBe(1);
  expect(transforms.find((transform: Record<string, number>) => 'scaleY' in transform)?.scaleY).toBe(1);
});

test('keeps unread and cart badges visible in the icon-only bar', () => {
  mockUnread = 3;
  mockCartCount = 101;
  const buttons = render();
  expect(tree.root.findAllByType(Text).map(label => String(label.props.children))).toEqual(['3', '99+']);
  expect(buttons[4].props.accessibilityLabel).toBe('Knock, 3 unread');
  expect(buttons[5].props.accessibilityLabel).toBe('Shop, 101 items in cart');
});

test('shows the active business logo and waits for comments to close before opening Settings', () => {
  mockActive = { id: 'studio', type: 'provider', name: 'Studio', avatarUrl: 'https://example.com/studio.png' };
  mockCommentsOpen = true;
  const buttons = render();
  expect(tree.root.findByType(ProfileAvatar).props).toMatchObject({
    name: 'Studio', uri: 'https://example.com/studio.png', business: true, circular: true,
  });
  Renderer.act(() => buttons.at(-1)!.props.onPress());
  expect(mockDispatch).not.toHaveBeenCalled();
  Renderer.act(() => mockCloseComments.mock.calls[0][0]());
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'JUMP_TO', payload: { name: 'Settings', params: undefined } }));
});


test.each(['ios', 'android'] as const)('Settings preserves its stack on return and resets on reselect on %s', platform => {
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
  const buttons = render({ ...props, state: { ...props.state, index: knockIndex, routes } });
  Renderer.act(() => buttons[settingsIndex].props.onPress());
  expect(mockDispatch).toHaveBeenCalledTimes(1);
  expect(mockDispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'JUMP_TO', payload: { name: 'Settings', params: undefined } }));
  mockDispatch.mockClear();
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: settingsIndex, routes }} />));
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


test.each(['ios', 'android'] as const)('plays once for confirmed user tab changes, including Settings, on %s', platform => {
  const { Platform } = require('react-native');
  jest.replaceProperty(Platform, 'OS', platform);
  let input = props;
  render(input);
  expect(mockPrepareFeedback).toHaveBeenCalledTimes(1);
  expect(mockPlayFeedback).not.toHaveBeenCalled();
  for (const index of [0, 1, 2, 3, 4, 5, 6]) {
    const buttons = tree.root.findAllByType(PressableScale);
    expect(buttons[index].props.android_disableSound).toBe(true);
    const previousCount = mockPlayFeedback.mock.calls.length;
    Renderer.act(() => {
      buttons[index].props.onPress();
      buttons[index].props.onPress();
    });
    expect(mockDispatch).toHaveBeenCalled();
    expect(mockPlayFeedback).toHaveBeenCalledTimes(previousCount);
    input = { ...props, state: { ...props.state, index } };
    Renderer.act(() => tree.update(<FloatingPillTabBar {...input} />));
    expect(mockPlayFeedback).toHaveBeenCalledTimes(previousCount + 1);
    Renderer.act(() => tree.root.findAllByType(PressableScale)[index].props.onPress());
    expect(mockPlayFeedback).toHaveBeenCalledTimes(previousCount + 1);
  }
  jest.restoreAllMocks();
});

test('skips automatic navigation, prevented presses, and stale taps overtaken by another destination', () => {
  render();
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: 4 }} />));
  expect(mockPlayFeedback).not.toHaveBeenCalled();
  mockTabPress.mockReturnValueOnce({ defaultPrevented: true });
  Renderer.act(() => tree.root.findAllByType(PressableScale)[5].props.onPress());
  expect(mockDispatch).not.toHaveBeenCalled();
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: 5 }} />));
  expect(mockPlayFeedback).not.toHaveBeenCalled();
  Renderer.act(() => tree.root.findAllByType(PressableScale)[6].props.onPress());
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: 2 }} />));
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: 6 }} />));
  expect(mockPlayFeedback).not.toHaveBeenCalled();
});

test('waits for a deferred comments dismissal and navigation commit before feedback', () => {
  mockCommentsOpen = true;
  const buttons = render();
  Renderer.act(() => buttons[6].props.onPress());
  expect(mockPlayFeedback).not.toHaveBeenCalled();
  Renderer.act(() => mockCloseComments.mock.calls[0][0]());
  expect(mockPlayFeedback).not.toHaveBeenCalled();
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: 6 }} />));
  expect(mockPlayFeedback).toHaveBeenCalledTimes(1);
});


test('uses the latest selected tab when navigation changes during comments dismissal', () => {
  mockCommentsOpen = true;
  const buttons = render();
  Renderer.act(() => buttons[6].props.onPress());
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: 2 }} />));
  expect(mockPlayFeedback).not.toHaveBeenCalled();
  Renderer.act(() => mockCloseComments.mock.calls[0][0]());
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: 6 }} />));
  expect(mockPlayFeedback).toHaveBeenCalledTimes(1);
});


test('delegates taps to the pager so taps and swipes share one feedback emitter', () => {
  const onTabChangeRequested = jest.fn();
  Renderer.act(() => {
    tree = Renderer.create(<FloatingPillTabBar {...props} onTabChangeRequested={onTabChangeRequested} />);
  });
  Renderer.act(() => tree.root.findAllByType(PressableScale)[6].props.onPress());
  expect(onTabChangeRequested).toHaveBeenCalledWith('Needs', 'Settings');
  Renderer.act(() => tree.update(<FloatingPillTabBar {...props} state={{ ...props.state, index: 6 }} onTabChangeRequested={onTabChangeRequested} />));
  expect(mockPlayFeedback).not.toHaveBeenCalled();
  expect(mockPrepareFeedback).not.toHaveBeenCalled();
});
