import { useRef, useState } from 'react';
import { Keyboard, useWindowDimensions } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import { glassTokens } from '@/shared/theme/glassTokens';
import { COMMENTS_SHEET_TOP_GAP } from '@/shared/store/commentsSheetStore';

const DEFAULT_VISIBLE = 0.72;
const DEFAULT_SCRIM = 0.45;
const EXPANDED_SCRIM = 0.55;

type Snap = 'default' | 'expanded';

const dismissKeyboard = () => Keyboard.dismiss();

export function useLikesSheetMotion(topInset: number, onExit: () => void) {
  const { reduceMotion } = useGlassAccessibility();
  const { height: windowHeight } = useWindowDimensions();
  const [viewportHeight, setViewportHeight] = useState(0);
  const [snap, setSnap] = useState<Snap>('default');
  const availableHeight = Math.max(
    1,
    (viewportHeight || windowHeight) - topInset - COMMENTS_SHEET_TOP_GAP,
  );
  const progress = useSharedValue(0);
  const scrim = useSharedValue(0);
  const dragStart = useSharedValue(0);
  const snapAtDragStart = useSharedValue(false);
  const dragging = useSharedValue(false);
  const dismissing = useSharedValue(false);
  const dismissingOnJS = useRef(false);
  const scrollOffset = useSharedValue(0);
  const listScroll = Gesture.Native();
  const reduce = reduceMotion ? ReduceMotion.Always : ReduceMotion.System;
  const spring = { ...glassTokens.motion.sheetSpring, reduceMotion: reduce };

  const snapTo = (next: Snap) => {
    if (dismissingOnJS.current) return;
    setSnap(next);
    progress.value = withSpring(
      next === 'expanded' ? 1 : DEFAULT_VISIBLE,
      spring,
    );
    scrim.value = withSpring(
      next === 'expanded' ? EXPANDED_SCRIM : DEFAULT_SCRIM,
      spring,
    );
  };

  const dismiss = (onStart?: () => void) => {
    if (dismissingOnJS.current) return;
    dismissingOnJS.current = true;
    dismissing.value = true;
    onStart?.();
    dismissKeyboard();
    const timing = {
      duration: glassTokens.motion.sheetExitMs,
      reduceMotion: reduce,
    };
    progress.value = withTiming(0, timing, finished => {
      if (finished) runOnJS(onExit)();
    });
    scrim.value = withTiming(0, timing);
  };

  const settle = (
    position: number,
    delta: number,
    velocity: number,
    fromExpanded: boolean,
  ) => {
    const defaultDistance = availableHeight * (1 - DEFAULT_VISIBLE);
    const dismissDistance =
      availableHeight * (fromExpanded ? 1 : DEFAULT_VISIBLE) * 0.28;
    if (velocity < -700) {
      snapTo('expanded');
    } else if (velocity > 1200) {
      if (fromExpanded) snapTo('default');
      else dismiss();
    } else if (!fromExpanded && delta > dismissDistance) {
      dismiss();
    } else if (fromExpanded && delta > defaultDistance * 0.35) {
      if (delta > defaultDistance + dismissDistance * 0.5) dismiss();
      else snapTo('default');
    } else if (position <= DEFAULT_VISIBLE * 0.75) {
      dismiss();
    } else {
      snapTo(position > (1 + DEFAULT_VISIBLE) / 2 ? 'expanded' : 'default');
    }
  };

  // Drag from the header so the list keeps its native scroll and pull-to-refresh gestures.
  const makePan = (fromList: boolean) => Gesture.Pan()
    .activeOffsetY([-10, 10])
    .failOffsetX([-15, 15])
    .onStart(() => {
      if (dismissing.value || (fromList && scrollOffset.value > 1)) return;
      cancelAnimation(progress);
      cancelAnimation(scrim);
      dragStart.value = progress.value;
      snapAtDragStart.value = dragStart.value > (1 + DEFAULT_VISIBLE) / 2;
      dragging.value = true;
      runOnJS(dismissKeyboard)();
    })
    .onUpdate(event => {
      if (!dragging.value || dismissing.value) return;
      if (fromList && event.translationY < 0) {
        dragging.value = false;
        return;
      }
      const next = Math.max(
        0,
        Math.min(1, dragStart.value - event.translationY / availableHeight),
      );
      progress.value = next;
      scrim.value = next * EXPANDED_SCRIM;
    })
    .onEnd(event => {
      if (!dragging.value || dismissing.value) return;
      runOnJS(settle)(
        progress.value,
        (dragStart.value - progress.value) * availableHeight,
        event.velocityY,
        snapAtDragStart.value,
      );
    })
    .onFinalize((_event, success) => {
      if (dragging.value && !success && !dismissing.value)
        runOnJS(snapTo)(snap);
      dragging.value = false;
    });
  const pan = makePan(false);
  const listPan = makePan(true).simultaneousWithExternalGesture(listScroll);
  listScroll.simultaneousWithExternalGesture(listPan);

  const sheetStyle = useAnimatedStyle(() => ({
    height: availableHeight * Math.max(0, progress.value),
  }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: scrim.value }));

  return {
    backdropStyle,
    dismiss,
    pan,
    listPan,
    listScroll,
    scrollOffset,
    setViewportHeight,
    sheetStyle,
    snap,
    snapTo,
  };
}
