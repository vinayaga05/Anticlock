import React, { useContext, useMemo, useState } from 'react';
import { I18nManager, ScrollView } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { MediaGestureBoundary } from '@/shared/components/MediaGestureBoundary';
import { useSharedValue } from 'react-native-reanimated';
import {
  MainTabScrollViewContext,
  MainTabSwipeContext,
  MainTabVerticalScrollContext,
  type MainTabScrollViewProps,
} from './MainTabGestures';

function PriorityHorizontalScrollView({ onLayout, onContentSizeChange, onScroll, ...props }: MainTabScrollViewProps) {
  const tabSwipe = useContext(MainTabSwipeContext);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState<number>();
  const offsetX = useSharedValue(props.contentOffset?.x ?? 0);
  const touchX = useSharedValue(0);
  const touchY = useSharedValue(0);
  const edge = useSharedValue(0);
  const maxOffset = Math.max(0, (contentWidth ?? 0) - viewportWidth);
  const measured = viewportWidth > 0 && contentWidth !== undefined;
  // A scroll view that fits its row should leave horizontal drags to the pager.
  const hasOverflow = measured && maxOffset > 1;
  const canScroll = props.scrollEnabled !== false && (!measured || hasOverflow);
  const takesPriority = props.horizontal === true && canScroll && measured;
  const nativeScrollGesture = useMemo(() => {
    if (!tabSwipe) return null;
    const gesture = Gesture.Native().shouldCancelWhenOutside(false).enabled(takesPriority);
    if (takesPriority) {
      gesture.blocksExternalGesture(tabSwipe);
      if (!I18nManager.isRTL) {
        gesture.onTouchesDown(event => {
          'worklet';
          const touch = event.allTouches[0];
          if (!touch) return;
          touchX.value = touch.absoluteX;
          touchY.value = touch.absoluteY;
          edge.value = offsetX.value <= 1 ? -1 : offsetX.value >= maxOffset - 1 ? 1 : 0;
        }).onTouchesMove((event, manager) => {
          'worklet';
          const touch = event.allTouches[0];
          if (!touch || !edge.value) return;
          const dx = touch.absoluteX - touchX.value;
          const dy = touch.absoluteY - touchY.value;
          // An outward drag at a collection boundary can only move the pager.
          if (-dx * edge.value >= 4 && Math.abs(dx) > Math.abs(dy)) manager.fail();
        });
      }
    }
    return gesture;
  }, [edge, maxOffset, offsetX, tabSwipe, takesPriority, touchX, touchY]);
  const scrollView = (
    <ScrollView
      {...props}
      scrollEnabled={props.horizontal ? canScroll : props.scrollEnabled}
      onLayout={event => {
        setViewportWidth(event.nativeEvent.layout.width);
        onLayout?.(event);
      }}
      onContentSizeChange={(width, height) => {
        setContentWidth(width);
        onContentSizeChange?.(width, height);
      }}
      onScroll={event => {
        offsetX.value = event.nativeEvent.contentOffset.x;
        onScroll?.(event);
      }}
      scrollEventThrottle={props.scrollEventThrottle ?? 16}
      nestedScrollEnabled={props.nestedScrollEnabled ?? (nativeScrollGesture ? true : undefined)}
    />
  );
  return nativeScrollGesture ? (
    <MediaGestureBoundary gesture={nativeScrollGesture}>
      <GestureDetector gesture={nativeScrollGesture}>{scrollView}</GestureDetector>
    </MediaGestureBoundary>
  ) : scrollView;
}

export function useMainTabVerticalGesture() {
  const tabSwipe = useContext(MainTabSwipeContext);
  return useMemo(() => {
    const gesture = Gesture.Native().shouldCancelWhenOutside(false);
    if (tabSwipe) gesture.requireExternalGestureToFail(tabSwipe);
    return gesture;
  }, [tabSwipe]);
}

function PriorityVerticalScroll({ children }: { children: React.ReactElement }) {
  const gesture = useMainTabVerticalGesture();
  return (
    <MediaGestureBoundary gesture={gesture}>
      <GestureDetector gesture={gesture}>{children}</GestureDetector>
    </MediaGestureBoundary>
  );
}

export function MainTabGestureProvider({
  gesture,
  children,
}: React.PropsWithChildren<{ gesture: ReturnType<typeof Gesture.Pan> }>) {
  return (
    <MainTabSwipeContext.Provider value={gesture}>
      <MainTabScrollViewContext.Provider value={PriorityHorizontalScrollView}>
        <MainTabVerticalScrollContext.Provider value={PriorityVerticalScroll}>
          {children}
        </MainTabVerticalScrollContext.Provider>
      </MainTabScrollViewContext.Provider>
    </MainTabSwipeContext.Provider>
  );
}
