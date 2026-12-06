import React, { createContext, useContext, useId, useLayoutEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { measure, ReduceMotion, runOnJS, useAnimatedRef, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Portal } from 'react-native-teleport';
import { NavigationContext } from '@react-navigation/native';
import { MainTabSwipeContext } from '@/shared/navigation/MainTabGestures';
import { MediaPinchGesture, MediaScrollGestures } from './MediaGestureBoundary';
import { PinchZoomOverlayContext } from './PinchZoomOverlay';

const MediaNavigationContext = NavigationContext ?? createContext(undefined);
const returnMotion = { duration: 180, reduceMotion: ReduceMotion.System };
const singleFingerSlop = 6;

type Point = { x: number; y: number };
type Pinch = {
  first: number;
  second: number;
  start: Point;
  distance: number;
};

export function PinchZoomMedia({ children, overlay, mediaKey, enabled: zoomEnabled = true, focusedOverride, liftOnPinch = false }: React.PropsWithChildren<{
  overlay?: React.ReactNode;
  mediaKey: string | number;
  enabled?: boolean;
  focusedOverride?: boolean;
  liftOnPinch?: boolean;
}>) {
  const screenOverlay = useContext(PinchZoomOverlayContext);
  const liftOverlay = liftOnPinch ? screenOverlay : null;
  const owner = useId();
  const viewport = useAnimatedRef<View>();
  const [lifted, setLifted] = useState(false);
  const frame = useSharedValue({ x: 0, y: 0, width: 0, height: 0 });
  const generation = useSharedValue(0);
  const navigation = useContext(MediaNavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  useLayoutEffect(() => {
    if (!navigation) return;
    const onFocus = navigation.addListener('focus', () => setFocused(true));
    const onBlur = navigation.addListener('blur', () => setFocused(false));
    setFocused(navigation.isFocused());
    return () => {
      onFocus();
      onBlur();
    };
  }, [navigation]);
  const enabled = zoomEnabled && (focusedOverride ?? focused);
  const scrollGestures = useContext(MediaScrollGestures);
  const tabSwipe = useContext(MainTabSwipeContext);
  const bounds = useSharedValue({ width: 0, height: 0 });
  const initialTouch = useSharedValue<Point | null>(null);
  const pinch = useSharedValue<Pinch | null>(null);
  const captured = useSharedValue(false);
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);

  useLayoutEffect(() => {
    generation.value += 1;
    setLifted(false);
    if (liftOverlay?.owner.value === owner) {
      liftOverlay.owner.value = null;
      liftOverlay.progress.value = 0;
    }
    pinch.value = null;
    scale.value = 1;
    x.value = 0;
    y.value = 0;
    return () => {
      generation.value += 1;
      if (liftOverlay?.owner.value === owner) {
        liftOverlay.owner.value = null;
        liftOverlay.progress.value = 0;
      }
    };
  }, [enabled, generation, liftOverlay, mediaKey, owner, pinch, scale, x, y]);

  const motion = useAnimatedStyle(() => ({
    left: lifted ? frame.value.x : 0,
    top: lifted ? frame.value.y : 0,
    width: lifted ? frame.value.width : '100%',
    height: lifted ? frame.value.height : '100%',
    right: undefined,
    bottom: undefined,
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  const gesture = useMemo(() => {
    const restore = () => {
      'worklet';
      pinch.value = null;
      const returning = generation.value;
      if (liftOverlay?.owner.value === owner) liftOverlay.progress.value = withTiming(0, returnMotion);
      scale.value = withTiming(1, returnMotion, finished => {
        if (finished && returning === generation.value && liftOverlay?.owner.value === owner) {
          liftOverlay.owner.value = null;
          runOnJS(setLifted)(false);
        }
      });
      x.value = withTiming(0, returnMotion);
      y.value = withTiming(0, returnMotion);
    };
    const pinchGesture = Gesture.Manual()
      .enabled(enabled)
      .shouldCancelWhenOutside(false)
      .onTouchesDown((event, manager) => {
        'worklet';
        if (captured.value) return;
        const [first, second] = event.allTouches;
        if (!first) return;
        if (!second) {
          initialTouch.value = { x: first.x, y: first.y };
          manager.begin();
          return;
        }
        const { width, height } = bounds.value;
        if (second.x < 0 || second.y < 0 || second.x > width || second.y > height) {
          manager.fail();
          return;
        }
        captured.value = true;
        generation.value += 1;
        if (liftOverlay) {
          const source = measure(viewport);
          const host = measure(liftOverlay.host);
          if (source && host && source.width > 0 && source.height > 0) {
            frame.value = { x: source.pageX - host.pageX, y: source.pageY - host.pageY, width: source.width, height: source.height };
            liftOverlay.owner.value = owner;
            liftOverlay.progress.value = withTiming(1, { duration: 100, reduceMotion: ReduceMotion.System });
            runOnJS(setLifted)(true);
          }
        }
        pinch.value = {
          first: first.id,
          second: second.id,
          start: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
          distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
        };
        scale.value = 1;
        x.value = 0;
        y.value = 0;
        manager.activate();
      })
      .onTouchesMove((event, manager) => {
        'worklet';
        const current = pinch.value;
        if (!current) {
          const touch = event.allTouches[0];
          const start = initialTouch.value;
          if (!captured.value && touch && start &&
              Math.hypot(touch.x - start.x, touch.y - start.y) >= singleFingerSlop) {
            manager.fail();
          }
          return;
        }
        const first = event.allTouches.find(touch => touch.id === current.first);
        const second = event.allTouches.find(touch => touch.id === current.second);
        if (!first || !second) return;
        const nextScale = Math.max(1, Math.min(3,
          Math.hypot(first.x - second.x, first.y - second.y) / current.distance,
        ));
        const { width, height } = bounds.value;
        scale.value = nextScale;
        // React Native scales around the center of the view. Offset that
        // origin so the original point between the fingers follows them.
        x.value =
          (first.x + second.x) / 2 - width / 2 - (current.start.x - width / 2) * nextScale;
        y.value =
          (first.y + second.y) / 2 - height / 2 - (current.start.y - height / 2) * nextScale;
      })
      .onTouchesUp((event, manager) => {
        'worklet';
        if (!captured.value) {
          manager.fail();
          return;
        }
        const current = pinch.value;
        if (current && event.changedTouches.some(touch => touch.id === current.first || touch.id === current.second)) {
          restore();
        }
        // Keep ownership until the entire touch stream ends. The remaining
        // finger must not become a fresh tap or a page drag.
        if (event.allTouches.every(touch => event.changedTouches.some(lifted => lifted.id === touch.id))) {
          manager.end();
        }
      })
      .onTouchesCancelled((_event, manager) => {
        'worklet';
        if (captured.value) manager.end();
        else manager.fail();
      })
      .onFinalize(() => {
        'worklet';
        if (pinch.value) restore();
        captured.value = false;
        initialTouch.value = null;
      });

    if (tabSwipe) pinchGesture.blocksExternalGesture(tabSwipe);
    if (scrollGestures.length) pinchGesture.blocksExternalGesture(...scrollGestures);
    return pinchGesture;
  }, [bounds, captured, enabled, frame, generation, initialTouch, liftOverlay, owner, pinch, scale, scrollGestures, tabSwipe, viewport, x, y]);

  return (
    <GestureDetector gesture={gesture}>
      <View
        ref={viewport}
        collapsable={false}
        style={styles.viewport}
        onLayout={({ nativeEvent: { layout: { width, height } } }) => {
          bounds.value = { width, height };
        }}
      >
        <Portal hostName={lifted ? liftOverlay?.hostName : undefined} style={StyleSheet.absoluteFill}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.surface, motion]}>
          {children}
        </Animated.View>
        </Portal>
        <MediaPinchGesture.Provider value={enabled ? gesture : null}>
          {overlay}
        </MediaPinchGesture.Provider>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  viewport: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  surface: { overflow: 'hidden' },
});
