import React from 'react';
import Renderer from 'react-test-renderer';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import type { PublishingIdentity } from '@/shared/api/publishingHooks';
import { PressableScale } from '@/shared/components/PressableScale';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { FloatingPillTabBar } from './FloatingPillTabBar';

const mockRootNavigate = jest.fn();
const mockTabNavigate = jest.fn();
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
jest.mock('@/shared/store/clipPlaybackStore', () => ({ useClipPlaybackStore: () => 0 }));
jest.mock('@/shared/hooks/useKnockUnreadCounts', () => ({ useKnockUnreadCounts: () => ({ messages: 0 }) }));
jest.mock('@/shared/context/AuthProvider', () => ({
  useAuth: () => ({ user: { displayName: 'Personal account', avatarUrl: 'https://example.com/personal.png' } }),
}));
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: mockActive }) }));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));

const tabs = [
  ['PlayFeed', 'Clips'], ['Flash', 'Flash'], ['Needs', 'Needs'],
  ['Community', 'Nexus'], ['Knock', 'Knock'], ['Shop', 'Shop'],
];
const props = {
  state: { index: 1, routes: tabs.map(([name]) => ({ key: name, name })) },
  descriptors: Object.fromEntries(tabs.map(([name, label]) => [name, { options: { tabBarAccessibilityLabel: label } }])),
  navigation: {
    getParent: () => ({ navigate: mockRootNavigate }),
    navigate: mockTabNavigate,
    emit: mockTabPress,
  },
} as unknown as BottomTabBarProps;

let tree: Renderer.ReactTestRenderer;
function render() {
  Renderer.act(() => { tree = Renderer.create(<FloatingPillTabBar {...props} />); });
  return tree.root.findAllByType(PressableScale);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockActive = null;
  mockCommentsOpen = false;
});
afterEach(() => Renderer.act(() => tree.unmount()));

test('places Settings after Shop and opens the root screen without switching tabs', () => {
  const buttons = render();
  expect(buttons.map(button => button.props.accessibilityLabel)).toEqual([...tabs.map(([, label]) => label), 'Settings']);
  expect(tree.root.findByType(ProfileAvatar).props.uri).toBe('https://example.com/personal.png');
  Renderer.act(() => buttons.at(-1)!.props.onPress());
  expect(mockRootNavigate).toHaveBeenCalledWith('AccountSettings');
  expect(mockTabPress).not.toHaveBeenCalled();
  expect(mockTabNavigate).not.toHaveBeenCalled();
});

test('shows the active business logo and waits for comments to close before opening Settings', () => {
  mockActive = { id: 'studio', type: 'provider', name: 'Studio', avatarUrl: 'https://example.com/studio.png' };
  mockCommentsOpen = true;
  const buttons = render();
  expect(tree.root.findByType(ProfileAvatar).props).toMatchObject({
    name: 'Studio', uri: 'https://example.com/studio.png', business: true,
  });
  Renderer.act(() => buttons.at(-1)!.props.onPress());
  expect(mockRootNavigate).not.toHaveBeenCalled();
  Renderer.act(() => mockCloseComments.mock.calls[0][0]());
  expect(mockRootNavigate).toHaveBeenCalledWith('AccountSettings');
});
