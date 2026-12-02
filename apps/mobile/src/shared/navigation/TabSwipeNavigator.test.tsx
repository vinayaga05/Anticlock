import React from 'react';
import Renderer from 'react-test-renderer';
import { ScrollView } from 'react-native';
import { TabSwipeNavigator, TabSwipeScrollView } from './TabSwipeNavigator';

const mockPan = {
  enabled: jest.fn().mockReturnThis(),
  activeOffsetX: jest.fn().mockReturnThis(),
  failOffsetY: jest.fn().mockReturnThis(),
  onEnd: jest.fn().mockReturnThis(),
};
const mockNative = {
  shouldCancelWhenOutside: jest.fn().mockReturnThis(),
  blocksExternalGesture: jest.fn().mockReturnThis(),
};

jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => true,
  useNavigation: () => ({ getParent: () => undefined }),
}));
jest.mock('react-native-gesture-handler', () => ({
  Gesture: { Pan: () => mockPan, Native: () => mockNative },
  GestureDetector: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('react-native-reanimated', () => ({ runOnJS: (fn: Function) => fn }));

let tree: Renderer.ReactTestRenderer;
afterEach(() => {
  Renderer.act(() => tree.unmount());
  jest.clearAllMocks();
});

test('gives a horizontal collection native scroll priority inside a swipeable tab', () => {
  Renderer.act(() => {
    tree = Renderer.create(
      <TabSwipeNavigator activeTab="PlayFeed">
        <TabSwipeScrollView horizontal />
      </TabSwipeNavigator>,
    );
  });
  expect(mockNative.blocksExternalGesture).toHaveBeenCalledWith(mockPan);
  expect(mockPan.enabled).toHaveBeenCalledWith(true);
  expect(tree.root.findByType(ScrollView).props.nestedScrollEnabled).toBe(true);
  expect(tree.root.findByType(ScrollView).props.horizontal).toBe(true);
});

test.each(['Flash', 'Needs', 'Community', 'Knock', 'Shop'] as const)(
  'disables tab swipes on %s and preserves native horizontal scrolling', activeTab => {
    Renderer.act(() => {
      tree = Renderer.create(
        <TabSwipeNavigator activeTab={activeTab}>
          <TabSwipeScrollView horizontal />
        </TabSwipeNavigator>,
      );
    });
    expect(mockPan.enabled).toHaveBeenCalledWith(false);
    expect(mockNative.blocksExternalGesture).not.toHaveBeenCalled();
  },
);

test('renders the native collection without a tab gesture on a standalone screen', () => {
  Renderer.act(() => {
    tree = Renderer.create(<TabSwipeScrollView horizontal />);
  });
  expect(mockNative.blocksExternalGesture).not.toHaveBeenCalled();
  expect(tree.root.findByType(ScrollView).props.horizontal).toBe(true);
});
