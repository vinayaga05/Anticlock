import React from 'react';
import Renderer from 'react-test-renderer';
import { ScrollView } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import { MainTabGestureProvider } from './MainTabGestureProvider';
import { MainTabHorizontalScrollView, MainTabVerticalScrollBoundary } from './MainTabGestures';

const mockNativeScroll = {
  enabled: jest.fn().mockReturnThis(),
  shouldCancelWhenOutside: jest.fn().mockReturnThis(),
  blocksExternalGesture: jest.fn().mockReturnThis(),
  simultaneousWithExternalGesture: jest.fn().mockReturnThis(),
  onTouchesDown: jest.fn().mockReturnThis(),
  onTouchesMove: jest.fn().mockReturnThis(),
};

jest.mock('react-native-reanimated', () => ({
  useSharedValue: (value: number) => require('react').useRef({ value }).current,
}));

jest.mock('react-native-gesture-handler', () => ({
  Gesture: { Native: () => mockNativeScroll, Pan: () => ({}) },
  GestureDetector: ({ children }: React.PropsWithChildren) => children,
}));

let tree: Renderer.ReactTestRenderer;
afterEach(() => {
  Renderer.act(() => tree.unmount());
  jest.clearAllMocks();
});

test('lets a horizontal collection consume the swipe before the parent pager', () => {
  const pagerGesture = Gesture.Pan();
  Renderer.act(() => {
    tree = Renderer.create(
      <MainTabGestureProvider gesture={pagerGesture}>
        <MainTabHorizontalScrollView pagingEnabled />
      </MainTabGestureProvider>,
    );
  });

  Renderer.act(() => {
    const { onLayout, onContentSizeChange } = tree.root.findByType(ScrollView).props;
    onLayout({ nativeEvent: { layout: { width: 320 } } });
    onContentSizeChange(960, 100);
  });
  expect(mockNativeScroll.blocksExternalGesture).toHaveBeenCalledWith(pagerGesture);
  expect(tree.root.findByType(ScrollView).props).toMatchObject({
    horizontal: true,
    nestedScrollEnabled: true,
    pagingEnabled: true,
  });
});

test('lets the pager handle horizontal swipes across a filter row that fits', () => {
  const onLayout = jest.fn();
  const onContentSizeChange = jest.fn();
  Renderer.act(() => {
    tree = Renderer.create(
      <MainTabGestureProvider gesture={Gesture.Pan()}>
        <MainTabHorizontalScrollView onLayout={onLayout} onContentSizeChange={onContentSizeChange} />
      </MainTabGestureProvider>,
    );
  });

  const layout = { nativeEvent: { layout: { width: 320 } } };
  Renderer.act(() => {
    const scroll = tree.root.findByType(ScrollView);
    scroll.props.onLayout(layout);
    scroll.props.onContentSizeChange(310, 40);
  });
  expect(mockNativeScroll.blocksExternalGesture).not.toHaveBeenCalled();
  expect(tree.root.findByType(ScrollView).props.scrollEnabled).toBe(false);
  expect(onLayout).toHaveBeenCalledWith(layout);
  expect(onContentSizeChange).toHaveBeenCalledWith(310, 40);
});

test('hands outward drags to the pager at either edge and keeps inward drags', () => {
  Renderer.act(() => {
    tree = Renderer.create(
      <MainTabGestureProvider gesture={Gesture.Pan()}>
        <MainTabHorizontalScrollView />
      </MainTabGestureProvider>,
    );
  });
  const scroll = tree.root.findByType(ScrollView);
  Renderer.act(() => {
    scroll.props.onLayout({ nativeEvent: { layout: { width: 320 } } });
    scroll.props.onContentSizeChange(960, 100);
  });
  const [down] = mockNativeScroll.onTouchesDown.mock.lastCall!;
  const [move] = mockNativeScroll.onTouchesMove.mock.lastCall!;
  const event = (absoluteX: number) => ({ allTouches: [{ absoluteX, absoluteY: 50 }] });
  const manager = { fail: jest.fn() };
  down(event(100));
  move(event(85), manager);
  expect(manager.fail).not.toHaveBeenCalled();
  move(event(115), manager);
  expect(manager.fail).toHaveBeenCalledTimes(1);
  scroll.props.onScroll({ nativeEvent: { contentOffset: { x: 640 } } });
  down(event(100));
  move(event(115), manager);
  expect(manager.fail).toHaveBeenCalledTimes(1);
  move(event(85), manager);
  expect(manager.fail).toHaveBeenCalledTimes(2);
});

test('lets a vertical list and the pager recognize together', () => {
  const pagerGesture = Gesture.Pan();
  Renderer.act(() => {
    tree = Renderer.create(
      <MainTabGestureProvider gesture={pagerGesture}>
        <MainTabVerticalScrollBoundary>
          <ScrollView />
        </MainTabVerticalScrollBoundary>
      </MainTabGestureProvider>,
    );
  });
  expect(mockNativeScroll.simultaneousWithExternalGesture).toHaveBeenCalledWith(pagerGesture);
  expect(mockNativeScroll.blocksExternalGesture).not.toHaveBeenCalled();
});

test('keeps standalone and disabled horizontal views on the ordinary native scroll path', () => {
  Renderer.act(() => {
    tree = Renderer.create(
      <>
        <MainTabHorizontalScrollView />
        <MainTabGestureProvider gesture={Gesture.Pan()}>
          <MainTabHorizontalScrollView scrollEnabled={false} />
        </MainTabGestureProvider>
      </>,
    );
  });

  expect(mockNativeScroll.blocksExternalGesture).not.toHaveBeenCalled();
  expect(tree.root.findAllByType(ScrollView)).toHaveLength(2);
});
