import React, { useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useStore } from 'zustand';
import { MainTabSwipeContext } from '@/shared/navigation/MainTabGestures';
import { CLIP_SEEK_TOUCH_HEIGHT } from '@/shared/navigation/tabBarInset';
import type { ClipPlaybackStore } from '@/shared/store/clipPlaybackStore';

type Props = {
  clipId: string;
  playbackStore: ClipPlaybackStore;
  active: boolean;
  pagerGesture?: ReturnType<typeof Gesture.Native>;
  onSeekCommitted?: (seconds: number) => void;
  style?: StyleProp<ViewStyle>;
};

const TRACK_INSET = 7;
const TRACK_BOTTOM = 7;
const IDLE_HEIGHT = 2.5;
const SCRUB_HEIGHT = 7;
const HANDLE_SIZE = 13;
const ACCESSIBLE_SEEK_STEP = 5;
const AnimatedTime = Animated.createAnimatedComponent(TextInput);

function formatTime(seconds: number) {
  'worklet';
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  const minuteLabel = hours && minutes < 10 ? `0${minutes}` : `${minutes}`;
  return `${hours ? `${hours}:` : ''}${minuteLabel}:${
    remainder < 10 ? '0' : ''
  }${remainder}`;
}

/** The track's bottom edge stays still as the scrub handle and time appear. */
export function ClipSeekBar({
  clipId,
  playbackStore,
  active,
  pagerGesture,
  onSeekCommitted,
  style,
}: Props) {
  const tabSwipe = useContext(MainTabSwipeContext);
  const enabled = useStore(
    playbackStore,
    state => active && state.activeClipId === clipId && state.canSeek,
  );
  const accessibleDuration = useStore(playbackStore, state =>
    enabled ? Math.floor(state.duration) : 0,
  );
  const accessiblePosition = useStore(playbackStore, state =>
    enabled ? Math.floor(state.currentTime) : 0,
  );
  const progress = useSharedValue(0);
  const duration = useSharedValue(0);
  const preview = useSharedValue(0);
  const expanded = useSharedValue(0);
  const dragging = useSharedValue(false);
  const width = useSharedValue(0);
  const touchX = useSharedValue(0);
  const touchY = useSharedValue(0);
  const onCommit = useRef(onSeekCommitted);
  onCommit.current = onSeekCommitted;

  useEffect(() => {
    if (!active) {
      progress.value = 0;
      duration.value = 0;
      dragging.value = false;
      expanded.value = 0;
      return;
    }
    const sync = () => {
      const state = playbackStore.getState();
      const current = state.activeClipId === clipId;
      duration.value = current ? state.duration : 0;
      progress.value =
        current && state.duration > 0 ? state.currentTime / state.duration : 0;
    };
    sync();
    const unsubscribe = playbackStore.subscribe(sync);
    return () => {
      unsubscribe();
      playbackStore.getState().cancelScrub(clipId);
    };
  }, [active, clipId, dragging, duration, expanded, playbackStore, progress]);

  const start = useCallback(() => {
    playbackStore.getState().beginScrub(clipId);
  }, [clipId, playbackStore]);

  const finish = useCallback(
    (ratio: number | null) => {
      const state = playbackStore.getState();
      if (ratio === null) {
        state.cancelScrub(clipId);
        return;
      }
      const seconds = state.commitScrub(clipId, ratio);
      if (seconds !== undefined) onCommit.current?.(seconds);
      const settled = playbackStore.getState();
      progress.value =
        settled.activeClipId === clipId && settled.duration > 0
          ? settled.currentTime / settled.duration
          : 0;
    },
    [clipId, playbackStore, progress],
  );

  const gesture = useMemo(() => {
    const move = (x: number) => {
      'worklet';
      preview.value = Math.max(
        0,
        Math.min(
          1,
          (x - TRACK_INSET) / Math.max(1, width.value - 2 * TRACK_INSET),
        ),
      );
    };

    const pan = Gesture.Pan()
      .enabled(enabled)
      .maxPointers(1)
      .manualActivation(true)
      .onTouchesDown((event, state) => {
        'worklet';
        const touch = event.allTouches[0];
        if (!touch || event.numberOfTouches !== 1) {
          state.fail();
          return;
        }
        touchX.value = touch.absoluteX;
        touchY.value = touch.absoluteY;
      })
      .onTouchesMove((event, state) => {
        'worklet';
        if (dragging.value) return;
        const touch = event.allTouches[0];
        if (!touch) return;
        const horizontal = Math.abs(touch.absoluteX - touchX.value);
        const vertical = Math.abs(touch.absoluteY - touchY.value);
        if (horizontal >= 4 && horizontal >= vertical * 0.8) {
          state.activate();
        } else if (vertical >= 8) {
          state.fail();
        }
      })
      .onStart(event => {
        'worklet';
        dragging.value = true;
        move(event.x);
        expanded.value = withTiming(1, { duration: 120 });
        runOnJS(start)();
      })
      .onUpdate(event => {
        'worklet';
        move(event.x);
      })
      .onFinalize((event, success) => {
        'worklet';
        if (!dragging.value) return;
        if (success) {
          move(event.x);
          progress.value = preview.value;
        }
        dragging.value = false;
        expanded.value = withTiming(0, { duration: 120 });
        runOnJS(finish)(success ? preview.value : null);
      });

    if (pagerGesture) pan.blocksExternalGesture(pagerGesture);
    if (tabSwipe) pan.blocksExternalGesture(tabSwipe);
    return pan;
  }, [
    dragging,
    enabled,
    expanded,
    finish,
    pagerGesture,
    preview,
    progress,
    start,
    tabSwipe,
    touchX,
    touchY,
    width,
  ]);

  const trackStyle = useAnimatedStyle(() => ({
    height: IDLE_HEIGHT + expanded.value * (SCRUB_HEIGHT - IDLE_HEIGHT),
  }));
  const fillStyle = useAnimatedStyle(() => ({
    width: `${100 * (dragging.value ? preview.value : progress.value)}%`,
  }));
  const handleStyle = useAnimatedStyle(() => ({
    opacity: expanded.value,
    transform: [
      {
        translateX:
          (dragging.value ? preview.value : progress.value) *
          Math.max(0, width.value - 2 * TRACK_INSET),
      },
    ],
  }));
  const timeStyle = useAnimatedStyle(() => ({ opacity: expanded.value }));
  const timeProps = useAnimatedProps<TextInputProps & { text?: string }>(
    () => ({
      text: `${formatTime(preview.value * duration.value)} / ${formatTime(
        duration.value,
      )}`,
    }),
  );

  return (
    <GestureDetector gesture={gesture}>
      <View
        testID="clip-seek-bar"
        collapsable={false}
        pointerEvents={enabled ? 'auto' : 'none'}
        style={[styles.target, style]}
        onLayout={event => {
          width.value = event.nativeEvent.layout.width;
        }}
        accessible={enabled}
        importantForAccessibility={enabled ? 'yes' : 'no'}
        accessibilityRole="adjustable"
        accessibilityLabel="Clip progress"
        accessibilityValue={{
          min: 0,
          max: accessibleDuration,
          now: accessiblePosition,
          text: `${formatTime(accessiblePosition)} of ${formatTime(
            accessibleDuration,
          )}`,
        }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={event => {
          const action = event.nativeEvent.actionName;
          if (!enabled || (action !== 'increment' && action !== 'decrement'))
            return;
          const state = playbackStore.getState();
          if (state.duration <= 0) return;
          const delta =
            action === 'increment'
              ? ACCESSIBLE_SEEK_STEP
              : -ACCESSIBLE_SEEK_STEP;
          const seconds = state.seekToRatio(
            (state.currentTime + delta) / state.duration,
            clipId,
          );
          if (seconds !== undefined) onCommit.current?.(seconds);
        }}
      >
        <View
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Animated.View style={[styles.track, trackStyle]}>
            <Animated.View style={[styles.fill, fillStyle]} />
          </Animated.View>
          <Animated.View style={[styles.handle, handleStyle]} />
          <Animated.View style={[styles.timeBubble, timeStyle]}>
            <AnimatedTime
              animatedProps={timeProps}
              defaultValue="0:00 / 0:00"
              style={styles.time}
              editable={false}
              accessible={false}
              caretHidden
              underlineColorAndroid="transparent"
            />
          </Animated.View>
        </View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  target: { height: CLIP_SEEK_TOUCH_HEIGHT },
  track: {
    position: 'absolute',
    bottom: TRACK_BOTTOM,
    left: TRACK_INSET,
    right: TRACK_INSET,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
  fill: { height: '100%', backgroundColor: '#fff', borderRadius: 6 },
  handle: {
    position: 'absolute',
    bottom: TRACK_BOTTOM + (SCRUB_HEIGHT - HANDLE_SIZE) / 2,
    left: TRACK_INSET - HANDLE_SIZE / 2,
    width: HANDLE_SIZE,
    height: HANDLE_SIZE,
    borderRadius: HANDLE_SIZE / 2,
    backgroundColor: '#fff',
  },
  timeBubble: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 23,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: 8,
  },
  time: {
    color: '#fff',
    paddingVertical: 2,
    paddingHorizontal: 0,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
    minWidth: 86,
  },
});
