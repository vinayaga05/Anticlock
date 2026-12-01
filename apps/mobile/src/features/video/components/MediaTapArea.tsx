import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { AppIcon } from '@/shared/components/AppIcon';

const TAP_INTERVAL_MS = 250;
const HEART_DURATION_MS = 550;

type Props = {
  onDoubleTap: () => void;
  onSingleTap?: () => void;
  accessibilityLabel?: string;
};

export function MediaTapArea({ onDoubleTap, onSingleTap, accessibilityLabel }: Props) {
  const [showHeart, setShowHeart] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actions = useRef({ onDoubleTap, onSingleTap });
  actions.current = { onDoubleTap, onSingleTap };
  const scale = useSharedValue(1);
  const heartStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const hasSingleTap = Boolean(onSingleTap);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const gesture = useMemo(() => {
    const doubleTap = Gesture.Tap().numberOfTaps(2).maxDelay(TAP_INTERVAL_MS).maxDistance(12).runOnJS(true)
      .onEnd((_event, success) => {
        if (!success) return;
        actions.current.onDoubleTap();
        setShowHeart(true);
        scale.value = withSequence(
          ReduceMotion.System,
          withTiming(1.15, { duration: 90 }),
          withTiming(1, { duration: 130 }),
        );
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setShowHeart(false), HEART_DURATION_MS);
      });
    if (!hasSingleTap) return doubleTap;
    const singleTap = Gesture.Tap().maxDistance(12).runOnJS(true)
      .onEnd((_event, success) => {
        if (success) actions.current.onSingleTap?.();
      });
    // The play/pause action waits for the second tap to either land or expire.
    return Gesture.Exclusive(doubleTap, singleTap);
  }, [hasSingleTap, scale]);

  return (
    <>
      <GestureDetector gesture={gesture}>
        <View
          collapsable={false}
          testID={hasSingleTap ? 'video-playback-toggle' : undefined}
          style={StyleSheet.absoluteFill}
          accessible={hasSingleTap}
          accessibilityRole={hasSingleTap ? 'button' : undefined}
          accessibilityLabel={accessibilityLabel}
          accessibilityActions={hasSingleTap ? [{ name: 'activate' }] : undefined}
          onAccessibilityTap={onSingleTap}
          onAccessibilityAction={event => {
            if (event.nativeEvent.actionName === 'activate') onSingleTap?.();
          }}
        />
      </GestureDetector>
      {showHeart ? (
        <View style={styles.feedback} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Animated.View style={[styles.heart, heartStyle]} testID="media-like-heart">
            <AppIcon name="heart" color="#fff" fill="#fff" size={56} />
          </Animated.View>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  feedback: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  heart: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: 'rgba(0,0,0,0.64)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
