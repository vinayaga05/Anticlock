import React from 'react';
import { View } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { PinchZoomMedia } from './PinchZoomMedia';
import { MediaGestureBoundary } from './MediaGestureBoundary';
import type { Gesture } from 'react-native-gesture-handler';

type Touch = { id: number; x: number; y: number };
type Manager = { begin: jest.Mock; activate: jest.Mock; end: jest.Mock; fail: jest.Mock };
type TouchHandler = (event: { allTouches: Touch[]; changedTouches: Touch[] }, manager: Manager) => void;
const mockHandlers: Record<string, TouchHandler> = {};
const mockBlocks = jest.fn();
const mockTiming = jest.fn(value => value);
let mockAnimatedStyle: () => unknown;

jest.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: React.PropsWithChildren) => children,
  Gesture: {
    Manual: () => {
      const gesture = {
        enabled: () => gesture,
        shouldCancelWhenOutside: () => gesture,
        blocksExternalGesture: mockBlocks,
      };
      for (const name of ['onTouchesDown', 'onTouchesMove', 'onTouchesUp', 'onTouchesCancelled', 'onFinalize']) {
        Object.assign(gesture, { [name]: (fn: TouchHandler) => { mockHandlers[name] = fn; return gesture; } });
      }
      return gesture;
    },
  },
}));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: require('react-native').View },
  ReduceMotion: { System: 'system' },
  useSharedValue: (value: unknown) => require('react').useRef({ value }).current,
  useAnimatedStyle: (style: () => unknown) => {
    mockAnimatedStyle = style;
    return {};
  },
  withTiming: (value: unknown) => mockTiming(value),
}));

let tree: Renderer.ReactTestRenderer;
let manager: Manager;
const parent = {} as ReturnType<typeof Gesture.Native>;
const media = (id: string) => (
  <MediaGestureBoundary gesture={parent}><PinchZoomMedia mediaKey={id}><View /></PinchZoomMedia></MediaGestureBoundary>
);
const touch = (id: number, x: number, y = 40): Touch => ({ id, x, y });
const send = (name: string, allTouches: Touch[], changedTouches: Touch[] = []) =>
  mockHandlers[name]({ allTouches, changedTouches }, manager);
const expectTransform = (translateX: number, translateY: number, scale: number) =>
  expect(mockAnimatedStyle()).toEqual({ transform: [{ translateX }, { translateY }, { scale }] });

beforeEach(() => {
  jest.clearAllMocks();
  manager = { begin: jest.fn(), activate: jest.fn(), end: jest.fn(), fail: jest.fn() };
  act(() => { tree = Renderer.create(media('first')); });
  tree.root.findAllByType(View).find(node => node.props.onLayout)?.props.onLayout({
    nativeEvent: { layout: { width: 200, height: 160 } },
  });
});
afterEach(() => act(() => tree.unmount()));

it('anchors the zoom near an edge, caps scale, and holds ownership after either finger lifts', () => {
  expect(mockBlocks).toHaveBeenCalledWith(parent);
  send('onTouchesDown', [touch(0, 10)]);
  expect(manager.activate).not.toHaveBeenCalled();
  send('onTouchesDown', [touch(0, 10), touch(1, 30)]);
  expect(manager.activate).toHaveBeenCalledTimes(1);
  send('onTouchesMove', [touch(0, 0), touch(1, 80)]);
  expectTransform(180, 80, 3);
  send('onTouchesUp', [touch(0, 0), touch(1, 80)], [touch(0, 0)]);
  expectTransform(0, 0, 1);
  expect(mockTiming).toHaveBeenCalledTimes(3);
  expect(manager.end).not.toHaveBeenCalled();
  send('onTouchesMove', [touch(1, 150)]);
  expect(manager.fail).not.toHaveBeenCalled();
  send('onTouchesUp', [], [touch(1, 150)]);
  expect(manager.end).toHaveBeenCalledTimes(1);
  send('onFinalize', []);
  send('onTouchesDown', [touch(2, 10)]);
  send('onTouchesMove', [touch(2, 20)]);
  expect(manager.fail).toHaveBeenCalledTimes(1);
});

it('clears a transform on cancellation and when a cell renders another item', () => {
  const zoom = () => {
    send('onTouchesDown', [touch(0, 10)]);
    send('onTouchesDown', [touch(0, 10), touch(1, 30)]);
    send('onTouchesMove', [touch(0, 0), touch(1, 40)]);
    expectTransform(80, 40, 2);
  };
  zoom();
  send('onTouchesCancelled', []);
  send('onFinalize', []);
  expectTransform(0, 0, 1);
  zoom();
  act(() => tree.update(media('second')));
  expectTransform(0, 0, 1);
});
