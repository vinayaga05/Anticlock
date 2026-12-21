import React, { useContext, useLayoutEffect, useState } from 'react';
import Renderer from 'react-test-renderer';
import { Dimensions, Text } from 'react-native';
import { NavigationContainer, useIsFocused } from '@react-navigation/native';
import { FloatingPillTabBar } from './FloatingPillTabBar';
import { MainTabPager } from './MainTabPager';
import { ClipUploadSwipeContext } from './ClipUploadSwipeContext';

type PanEvent = { translationX: number; velocityX: number; x?: number };
type TouchCallback = (event: { allTouches: { absoluteX: number; absoluteY: number }[] }, manager: {
  activate: () => void;
  fail: () => void;
}) => void;
type PanCallbacks = {
  down: TouchCallback;
  move: TouchCallback;
  start: (event: PanEvent) => void;
  update: (event: PanEvent) => void;
  finalize: (event: PanEvent, success: boolean) => void;
};
const mockPlayFeedback = jest.fn();
const mockPrepareFeedback = jest.fn();
const mockTiming = jest.fn();
let mockReduceMotion = false;
jest.mock('@/shared/theme/GlassAccessibility', () => ({
  useGlassAccessibility: () => ({ reduceMotion: mockReduceMotion, reduceTransparency: false }),
}));
jest.mock('@/shared/services/tabFeedback', () => ({
  playTabFeedback: () => mockPlayFeedback(),
  prepareTabFeedback: () => mockPrepareFeedback(),
}));
let mockPan: PanCallbacks;
let mockBarPan: PanCallbacks;
let mockFinishTiming: (finished: boolean) => void;
let mockPosition: {value: number};
let mockTrackPointerEvents: () => string | undefined;
let mockSceneRadius: () => number | undefined;
let mockCommentsOpen = false;
let mockPagerEnabled = false;

jest.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Pan: () => {
      const callbacks = {} as PanCallbacks;
      return {
        callbacks,
        enabled(value: boolean) { mockPagerEnabled = value; return this; },
        maxPointers() { return this; },
        manualActivation() { return this; },
        onTouchesDown(fn: TouchCallback) { callbacks.down = fn; return this; },
        onTouchesMove(fn: TouchCallback) { callbacks.move = fn; return this; },
        onStart(fn: PanCallbacks['start']) { callbacks.start = fn; return this; },
        onUpdate(fn: PanCallbacks['update']) { callbacks.update = fn; return this; },
        onFinalize(fn: PanCallbacks['finalize']) { callbacks.finalize = fn; return this; },
      };
    },
  },
  GestureDetector: ({ children, gesture }: React.PropsWithChildren<{ gesture: { callbacks: PanCallbacks } }>) => {
    mockPan = gesture.callbacks;
    return children;
  },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: require('react-native').View },
  cancelAnimation: jest.fn(),
  Easing: { out: jest.fn(), cubic: jest.fn() },
  runOnJS: (fn: Function) => fn,
  useAnimatedStyle: (getStyle: () => { transform?: { translateX: number }[]; borderRadius?: number; pointerEvents?: string }) => {
    const style = getStyle();
    if (style.transform) {
      mockPosition = { get value() { return -getStyle().transform![0].translateX; } };
      mockTrackPointerEvents = () => getStyle().pointerEvents;
    }
    if (style.borderRadius !== undefined) mockSceneRadius = () => getStyle().borderRadius;
    return style;
  },
  useSharedValue: (value: unknown) => require('react').useRef({ value }).current,
  withTiming: (to: number, config: unknown, finish?: (finished: boolean) => void) => {
    mockTiming(to, config);
    if (finish) mockFinishTiming = finish;
    return to;
  },
}));
jest.mock('./MainTabGestureProvider', () => ({ MainTabGestureProvider: ({ children }: React.PropsWithChildren) => children }));
jest.mock('./FloatingPillTabBar', () => ({
  FloatingPillTabBar: ({ state, swipeGesture }: { state: { index: number }; swipeGesture: { callbacks: PanCallbacks } }) => {
    mockBarPan = swipeGesture.callbacks;
    const {Text: Label} = require('react-native');
    return <Label testID="fixed-tab-bar">{state.index}</Label>;
  },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('@/features/assistant/store/assistantStore', () => ({ useAssistantStore: () => false }));
jest.mock('@/shared/store/commentsSheetStore', () => ({ useCommentsSheetStore: () => mockCommentsOpen }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);

function Clips() {
  return <Text testID="clips-focus">{String(useIsFocused())}</Text>;
}

function Upload() {
  const focused = useIsFocused();
  const [blocked, setBlocked] = useState(false);
  const setSwipeBlocked = useContext(ClipUploadSwipeContext);
  useLayoutEffect(() => {
    setSwipeBlocked?.(focused && blocked);
  }, [blocked, focused, setSwipeBlocked]);
  return <Text testID="upload-focus" onPress={() => setBlocked(!blocked)}>{String(focused)}</Text>;
}

function Flash() {
  return <Text testID="flash-focus">{String(useIsFocused())}</Text>;
}

function Needs() {
  return <Text testID="needs-focus">{String(useIsFocused())}</Text>;
}

function App() {
  return (
    <NavigationContainer>
      <MainTabPager.Navigator initialRouteName="PlayFeed" backBehavior="initialRoute">
        <MainTabPager.Screen name="ClipUpload" component={Upload} />
        <MainTabPager.Screen name="PlayFeed" component={Clips} />
        <MainTabPager.Screen name="Flash" component={Flash} />
        <MainTabPager.Screen name="Needs" component={Needs} />
      </MainTabPager.Navigator>
    </NavigationContainer>
  );
}

let renderer: Renderer.ReactTestRenderer;
beforeEach(() => {
  jest.clearAllMocks();
  mockReduceMotion = false;
  mockCommentsOpen = false;
  Renderer.act(() => { renderer = Renderer.create(<App />); });
});
afterEach(() => Renderer.act(() => renderer.unmount()));

function byID(id: string) {
  return renderer.root.findAllByProps({ testID: id })[0];
}

test('claims a horizontal diagonal before native scrolling and yields vertical drags', () => {
  const manager = { activate: jest.fn(), fail: jest.fn() };
  const touch = (absoluteX: number, absoluteY: number) => ({ allTouches: [{ absoluteX, absoluteY }] });
  mockPan.down(touch(100, 100), manager);
  mockPan.move(touch(103, 101), manager);
  expect(manager.activate).not.toHaveBeenCalled();
  mockPan.move(touch(109, 105), manager);
  expect(manager.activate).toHaveBeenCalledTimes(1);
  mockPan.down(touch(100, 100), manager);
  mockPan.move(touch(104, 110), manager);
  expect(manager.fail).toHaveBeenCalledTimes(1);
});

test('moves the pager during a drag and transfers focus only after the settle animation', () => {
  expect(mockPlayFeedback).not.toHaveBeenCalled();
  expect(byID('clips-focus').props.children).toBe('true');
  expect(byID('flash-focus').props.children).toBe('false');
  expect(byID('needs-focus')).toBeUndefined();
  expect(byID('main-tab-pager').findAllByProps({ testID: 'fixed-tab-bar' })).toHaveLength(0);
  const restingPosition = Dimensions.get('window').width + 12;
  expect(mockPosition.value).toBe(restingPosition);
  expect(mockSceneRadius()).toBe(0);
  const touch = { translationX: -240, velocityX: 0 };
  Renderer.act(() => {
    mockPan.start({ ...touch, translationX: -15 });
    mockPan.update(touch);
  });
  expect(mockPosition.value).toBeCloseTo(restingPosition + 240);
  expect(mockSceneRadius()).toBe(44);
  expect(byID('fixed-tab-bar').props.children).toBe(1);
  Renderer.act(() => mockPan.finalize(touch, true));
  expect(mockTrackPointerEvents()).toBe('none');
  expect(mockPlayFeedback).not.toHaveBeenCalled();
  expect(byID('flash-focus').props.children).toBe('false');
  Renderer.act(() => mockFinishTiming(true));
  expect(mockTrackPointerEvents()).toBe('auto');
  expect(mockSceneRadius()).toBe(0);
  expect(mockPlayFeedback).toHaveBeenCalledTimes(1);
  expect(byID('fixed-tab-bar').props.children).toBe(2);
  expect(byID('clips-focus').props.children).toBe('false');
  expect(byID('flash-focus').props.children).toBe('true');
  expect(byID('needs-focus').props.children).toBe('false');
});

test('returns to the current tab when a drag is cancelled', () => {
  const touch = { translationX: -240, velocityX: 0 };
  Renderer.act(() => {
    mockPan.start(touch);
    mockPan.finalize(touch, false);
    mockFinishTiming(true);
  });
  expect(mockPlayFeedback).not.toHaveBeenCalled();
  expect(mockPosition.value).toBe(Dimensions.get('window').width + 12);
  expect(mockTrackPointerEvents()).toBe('auto');
  expect(byID('fixed-tab-bar').props.children).toBe(1);
});

test('reveals the uploader with a rightward drag and focuses it only after settling', () => {
  const touch = { translationX: 250, velocityX: 0 };
  expect(byID('upload-focus').props.children).toBe('false');
  Renderer.act(() => {
    mockPan.start(touch);
    mockPan.finalize(touch, true);
  });
  expect(byID('clips-focus').props.children).toBe('true');
  Renderer.act(() => mockFinishTiming(true));
  expect(byID('upload-focus').props.children).toBe('true');
  expect(byID('clips-focus').props.children).toBe('false');
  expect(mockPosition.value).toBe(0);
  Renderer.act(() => byID('upload-focus').props.onPress());
  expect(mockPagerEnabled).toBe(false);
  Renderer.act(() => byID('upload-focus').props.onPress());
  expect(mockPagerEnabled).toBe(true);

  const backSwipe = { translationX: -250, velocityX: 0 };
  Renderer.act(() => {
    mockPan.start(backSwipe);
    mockPan.finalize(backSwipe, true);
    mockFinishTiming(true);
  });
  expect(byID('clips-focus').props.children).toBe('true');
});

test('disables the pager while the comments overlay is open', () => {
  expect(mockPagerEnabled).toBe(true);
  mockCommentsOpen = true;
  Renderer.act(() => renderer.update(<App />));
  expect(mockPagerEnabled).toBe(false);
});


test.each([
  ['short swipe', { translationX: -20, velocityX: 0 }, true],
  ['cancelled swipe', { translationX: -240, velocityX: 0 }, false],
] as const)('keeps feedback silent for a %s', (_name, touch, success) => {
  Renderer.act(() => {
    mockPan.start(touch);
    mockPan.finalize(touch, success);
    mockFinishTiming(true);
  });
  expect(byID('fixed-tab-bar').props.children).toBe(1);
  expect(mockPlayFeedback).not.toHaveBeenCalled();
});

test('skips feedback when the settle animation is interrupted', () => {
  const touch = { translationX: -240, velocityX: 0 };
  Renderer.act(() => {
    mockPan.start(touch);
    mockPan.finalize(touch, true);
    mockFinishTiming(false);
  });
  expect(byID('fixed-tab-bar').props.children).toBe(1);
  expect(mockPlayFeedback).not.toHaveBeenCalled();
});

test('rejects a pending swipe completion when an overlay takes over', () => {
  const touch = { translationX: -240, velocityX: 0 };
  Renderer.act(() => {
    mockPan.start(touch);
    mockPan.finalize(touch, true);
  });
  const finish = mockFinishTiming;
  mockCommentsOpen = true;
  Renderer.act(() => renderer.update(<App />));
  Renderer.act(() => finish(true));
  expect(byID('fixed-tab-bar').props.children).toBe(1);
  expect(mockPlayFeedback).not.toHaveBeenCalled();
});


test('coalesces tap and swipe intent for the same change into one feedback pair', () => {
  const { props } = renderer.root.findByType(FloatingPillTabBar);
  props.onTabChangeRequested(props.state.routes[1].key, props.state.routes[2].key);
  const touch = { translationX: -240, velocityX: 0 };
  Renderer.act(() => {
    mockPan.start(touch);
    mockPan.finalize(touch, true);
    mockFinishTiming(true);
  });
  expect(byID('fixed-tab-bar').props.children).toBe(2);
  expect(mockPlayFeedback).toHaveBeenCalledTimes(1);
});

test('keeps automatic navigation quiet', () => {
  const { navigation, state } = renderer.root.findByType(FloatingPillTabBar).props;
  Renderer.act(() => navigation.dispatch({ type: 'JUMP_TO', payload: { name: 'Flash' }, target: state.key }));
  expect(byID('fixed-tab-bar').props.children).toBe(2);
  expect(mockPlayFeedback).not.toHaveBeenCalled();
});

test('scrubs the selection across visible tabs and only focuses the destination on release', () => {
  const { tabPosition, onBarWidthChange } = renderer.root.findByType(FloatingPillTabBar).props;
  onBarWidthChange(308);
  const start = mockPosition.value;
  const previous = { translationX: -180, velocityX: 0, x: -5 };
  Renderer.act(() => {
    mockBarPan.start(previous);
    expect(mockPosition.value).toBe(start);
    mockBarPan.finalize(previous, true);
  });
  expect(byID('clips-focus').props.children).toBe('true');
  expect(byID('upload-focus').props.children).toBe('false');
  expect(mockPlayFeedback).not.toHaveBeenCalled();

  const next = { translationX: 175, velocityX: 0, x: 229 };
  Renderer.act(() => {
    mockBarPan.start({ ...next, x: 54 });
    mockBarPan.update(next);
    expect(tabPosition.value).toBeCloseTo(1.75);
    expect(mockPosition.value).toBe(start);
    expect(byID('clips-focus').props.children).toBe('true');
    mockBarPan.finalize(next, true);
  });
  expect(byID('needs-focus').props.children).toBe('true');
  expect(byID('flash-focus').props.children).toBe('false');
  expect(mockPlayFeedback).toHaveBeenCalledTimes(1);
});

test('returns the indicator to the current tab after a cancelled bar drag', () => {
  const { tabPosition, onBarWidthChange } = renderer.root.findByType(FloatingPillTabBar).props;
  onBarWidthChange(308);
  const touch = { translationX: 185, velocityX: 0, x: 239 };
  Renderer.act(() => {
    mockBarPan.start(touch);
    expect(tabPosition.value).toBeGreaterThan(1);
    mockBarPan.finalize(touch, false);
  });
  expect(tabPosition.value).toBe(0);
  expect(byID('clips-focus').props.children).toBe('true');
  expect(mockPlayFeedback).not.toHaveBeenCalled();
});

test('removes selection and settle animations when Reduce Motion is enabled', () => {
  mockReduceMotion = true;
  mockTiming.mockClear();
  Renderer.act(() => renderer.update(<App />));
  expect(mockTiming).toHaveBeenCalled();
  expect(mockTiming.mock.calls.every(([, config]) => config.duration === 0)).toBe(true);

  const { onBarWidthChange } = renderer.root.findByType(FloatingPillTabBar).props;
  onBarWidthChange(308);
  const cancelledBarDrag = { translationX: 185, velocityX: 0, x: 239 };
  Renderer.act(() => {
    mockBarPan.start(cancelledBarDrag);
    mockBarPan.finalize(cancelledBarDrag, false);
  });
  expect(byID('clips-focus').props.children).toBe('true');

  const sceneSwipe = { translationX: -240, velocityX: 0 };
  Renderer.act(() => {
    mockPan.start(sceneSwipe);
    mockPan.finalize(sceneSwipe, true);
    mockFinishTiming(true);
  });
  expect(byID('flash-focus').props.children).toBe('true');
  expect(mockPlayFeedback).toHaveBeenCalledTimes(1);
  expect(mockTiming.mock.calls.every(([, config]) => config.duration === 0)).toBe(true);
});
