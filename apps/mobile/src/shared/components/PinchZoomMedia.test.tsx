import React from 'react';
import { View } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { PinchZoomMedia } from './PinchZoomMedia';
import { PinchZoomOverlayProvider } from './PinchZoomOverlay';
import { MediaGestureBoundary } from './MediaGestureBoundary';
import type { Gesture } from 'react-native-gesture-handler';

type Touch = { id: number; x: number; y: number };
type Manager = { begin: jest.Mock; activate: jest.Mock; end: jest.Mock; fail: jest.Mock };
type TouchHandler = (event: { allTouches: Touch[]; changedTouches: Touch[] }, manager: Manager) => void;
const mockHandlers: Record<string, TouchHandler> = {};
const mockBlocks = jest.fn();
const mockCompletions: Array<(finished: boolean) => void> = [];
const mockMeasure = jest.fn();
const mockTiming = jest.fn((value, _options?, complete?: (finished: boolean) => void) => {
  if (complete) mockCompletions.push(complete);
  return value;
});
jest.mock('react-native-teleport', () => ({
  Portal: (props: any) => require('react').createElement('pinch-portal', props, props.children),
  PortalHost: () => null,
}));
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
  useAnimatedRef: () => require('react').useRef(null),
  measure: (ref: unknown) => mockMeasure(ref),
  runOnJS: (fn: Function) => fn,
  withTiming: (value: unknown, options: unknown, complete?: (finished: boolean) => void) => mockTiming(value, options, complete),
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
  expect(mockAnimatedStyle()).toMatchObject({ transform: [{ translateX }, { translateY }, { scale }] });

beforeEach(() => {
  jest.clearAllMocks();
  mockCompletions.length = 0;
  mockMeasure.mockReset();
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


it('lifts the same media out of the post until the return animation completes', () => {
  const child = <View testID="same-media" />;
  act(() => tree.update(<PinchZoomOverlayProvider>
    <PinchZoomMedia mediaKey="photo" liftOnPinch>{child}</PinchZoomMedia>
  </PinchZoomOverlayProvider>));
  tree.root.findAllByType(View).find(node => node.props.onLayout)?.props.onLayout({
    nativeEvent: { layout: { width: 200, height: 160 } },
  });
  const original = tree.root.findByProps({ testID: 'same-media' });
  mockMeasure.mockReturnValueOnce({ pageX: 12, pageY: 240, width: 200, height: 160 })
    .mockReturnValueOnce({ pageX: 0, pageY: 20 });
  act(() => {
    send('onTouchesDown', [touch(0, 10)]);
    send('onTouchesDown', [touch(0, 10), touch(1, 30)]);
    send('onTouchesMove', [touch(0, 0), touch(1, 40)]);
  });
  expect(tree.root.findByType('pinch-portal' as any).props.hostName).toMatch(/^media-pinch:/);
  expect(tree.root.findByProps({ testID: 'same-media' })).toBe(original);
  expect(mockAnimatedStyle()).toMatchObject({ left: 12, top: 220, width: 200, height: 160 });
  act(() => send('onTouchesUp', [], [touch(0, 0), touch(1, 40)]));
  expect(tree.root.findByType('pinch-portal' as any).props.hostName).toBeDefined();
  act(() => mockCompletions.at(-1)?.(true));
  expect(tree.root.findByType('pinch-portal' as any).props.hostName).toBeUndefined();
  expect(mockAnimatedStyle()).toMatchObject({ left: 0, top: 0, width: '100%', height: '100%' });
  expect(tree.root.findByProps({ testID: 'same-media' })).toBe(original);
});

it('keeps media inline if measurement is unavailable', () => {
  act(() => tree.update(<PinchZoomOverlayProvider>
    <PinchZoomMedia mediaKey="photo" liftOnPinch><View /></PinchZoomMedia>
  </PinchZoomOverlayProvider>));
  send('onTouchesDown', [touch(0, 10)]);
  send('onTouchesDown', [touch(0, 10), touch(1, 30)]);
  expect(tree.root.findByType('pinch-portal' as any).props.hostName).toBeUndefined();
});
