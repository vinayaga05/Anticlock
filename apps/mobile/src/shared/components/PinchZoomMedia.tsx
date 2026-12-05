import React, { createContext, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { NavigationContext } from '@react-navigation/native';
import { MainTabSwipeContext } from '@/shared/navigation/MainTabGestures';
import { MediaPinchGesture, MediaScrollGestures } from './MediaGestureBoundary';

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

export function PinchZoomMedia({ children, overlay, mediaKey, enabled: zoomEnabled = true, focusedOverride }: React.PropsWithChildren<{
  overlay?: React.ReactNode;
  mediaKey: string | number;
  enabled?: boolean;
  focusedOverride?: boolean;
}>) {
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
    pinch.value = null;
    scale.value = 1;
    x.value = 0;
    y.value = 0;
  }, [enabled, mediaKey, pinch, scale, x, y]);

  const motion = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  const gesture = useMemo(() => {
    const restore = () => {
      'worklet';
      pinch.value = null;
      scale.value = withTiming(1, returnMotion);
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
  }, [bounds, captured, enabled, initialTouch, pinch, scale, scrollGestures, tabSwipe, x, y]);

  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        style={styles.viewport}
        onLayout={({ nativeEvent: { layout: { width, height } } }) => {
          bounds.value = { width, height };
        }}
      >
        <Animated.View style={[StyleSheet.absoluteFill, motion]}>
          {children}
        </Animated.View>
        <MediaPinchGesture.Provider value={enabled ? gesture : null}>
          {overlay}
        </MediaPinchGesture.Provider>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  viewport: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
});
