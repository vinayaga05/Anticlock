import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, View, useWindowDimensions } from 'react-native';
import {
  BottomTabBarHeightContext,
  type BottomTabBarProps,
  type BottomTabNavigationEventMap,
  type BottomTabNavigationOptions,
  type BottomTabNavigatorProps,
  type BottomTabTypeBag,
} from '@react-navigation/bottom-tabs';
import {
  createNavigatorFactory,
  TabActions,
  TabRouter,
  useIsFocused,
  useNavigationBuilder,
  type ParamListBase,
  type TabActionHelpers,
  type TabNavigationState,
  type TabRouterOptions,
  type TypedNavigator,
} from '@react-navigation/native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAssistantStore } from '@/features/assistant/store/assistantStore';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
import { playTabFeedback, prepareTabFeedback } from '@/shared/services/tabFeedback';
import { useTheme } from '@/shared/hooks/useTheme';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import { FloatingPillTabBar } from './FloatingPillTabBar';
import { ClipUploadSwipeContext } from './ClipUploadSwipeContext';
import { MainTabGestureProvider } from './MainTabGestureProvider';
import { mainTabDragPosition, resolveMainTabSwipe, tabPositionAtTouch, TAB_SELECTION_DURATION } from './mainTabPaging';
import type { MainTabParamList } from './types';

const swipeEasing = Easing.out(Easing.cubic);
const PAGE_GAP = 12;
const DIRECTION_THRESHOLD = 5;

function SwipeScene({ page, stride, cornerRadius, style, ...props }: React.ComponentProps<typeof View> & {
  page: SharedValue<number>;
  stride: number;
  cornerRadius: number;
}) {
  const corners = useAnimatedStyle(() => {
    // Round the separated pages, restoring the full screen surface over
    // the final 30 points of the swipe (including a cancelled swipe).
    const distanceToRest = Math.abs(page.value - Math.round(page.value)) * stride;
    return { borderRadius: Math.min(1, distanceToRest / 30) * cornerRadius };
  });
  return <Animated.View {...props} style={[style, corners]} />;
}

function MainTabPagerView({ state, descriptors, navigation, insets, enabled, onUploadSwipeBlocked }: BottomTabBarProps & {
  enabled: boolean;
  onUploadSwipeBlocked: (blocked: boolean) => void;
}) {
  const { width } = useWindowDimensions();
  const visibleTabIndices = useMemo(() => state.routes.flatMap((route, index) => route.name === 'ClipUpload' ? [] : [index]), [state.routes]);
  const firstVisibleIndex = visibleTabIndices[0] ?? 0;
  const selectedTab = Math.max(0, visibleTabIndices.indexOf(state.index));
  const stride = width + PAGE_GAP;
  const theme = useTheme();
  const { reduceMotion } = useGlassAccessibility();
  const tabSelectionDuration = reduceMotion ? 0 : TAB_SELECTION_DURATION;
  // The safe area gives an approximate display curve on notched phones.
  const swipeCornerRadius = Math.min(56, Math.max(44, Math.max(insets.top, insets.left, insets.right) - 6));
  const page = useSharedValue(state.index);
  const tabPosition = useSharedValue(selectedTab);
  const barWidth = useSharedValue(0);
  const onBarWidthChange = React.useCallback((value: number) => { barWidth.value = value; }, [barWidth]);
  const currentIndex = useSharedValue(state.index);
  const gestureStartIndex = useSharedValue(state.index);
  const dragSurface = useSharedValue(0);
  const settling = useSharedValue(false);
  const gestureOrigin = useSharedValue({ x: 0, y: 0 });
  const navigationState = useRef({ state, enabled });
  const [visited, setVisited] = useState(() => [state.routes[state.index].key]);
  const selectedKey = state.routes[state.index].key;
  const lastIndex = state.routes.length - 1;
  const previousKey = useRef(selectedKey);
  const pendingFeedback = useRef<{ from: string; to: string } | null>(null);
  const requestTabFeedback = React.useCallback((from: string, to: string) => {
    pendingFeedback.current = { from, to };
  }, []);
  React.useEffect(prepareTabFeedback, []);
  useLayoutEffect(() => {
    if (previousKey.current === selectedKey) return;
    const pending = pendingFeedback.current;
    pendingFeedback.current = null;
    if (pending?.from === previousKey.current && pending.to === selectedKey) playTabFeedback();
    previousKey.current = selectedKey;
  }, [selectedKey]);

  useLayoutEffect(() => {
    navigationState.current = { state, enabled };
  }, [state, enabled]);

  useLayoutEffect(() => {
    setVisited(keys => keys.includes(selectedKey) ? keys : [...keys, selectedKey]);
  }, [selectedKey]);

  useLayoutEffect(() => {
    // A tap, deep link, back action, or overlay may take over during a drag.
    cancelAnimation(page);
    dragSurface.value = 0;
    settling.value = false;
    currentIndex.value = state.index;
    page.value = state.index;
    tabPosition.value = withTiming(selectedTab, { duration: tabSelectionDuration, easing: swipeEasing });
  }, [currentIndex, dragSurface, enabled, page, selectedTab, settling, state.index, tabPosition, tabSelectionDuration, width]);

  const [swipe, tabBarSwipe] = useMemo(() => {
    const commit = (from: number, to: number) => {
      const latest = navigationState.current;
      const target = latest.state.routes[to];
      if (!latest.enabled || !navigation.isFocused() || latest.state.index !== from || !target) {
        settling.value = false;
        page.value = latest.state.index;
        tabPosition.value = withTiming(Math.max(0, visibleTabIndices.indexOf(latest.state.index)), { duration: tabSelectionDuration, easing: swipeEasing });
        return;
      }
      requestTabFeedback(latest.state.routes[from].key, target.key);
      navigation.dispatch({ ...TabActions.jumpTo(target.name, target.params), target: latest.state.key });
    };

    // The scene drag reveals its neighbor. The bar drag only moves the
    // selection until release so it can skip tabs without mounting them.
    const makeSwipe = (fromBar: boolean) => {
      const surface = fromBar ? 2 : 1;
      const updateDrag = (translationX: number, x: number) => {
        'worklet';
        if (fromBar) {
          const startTab = Math.max(0, visibleTabIndices.indexOf(gestureStartIndex.value));
          tabPosition.value = tabPositionAtTouch(x, barWidth.value, visibleTabIndices.length, startTab);
        } else {
          const nextPage = mainTabDragPosition(gestureStartIndex.value, lastIndex, translationX, stride);
          page.value = nextPage;
          tabPosition.value = Math.max(0, nextPage - firstVisibleIndex);
        }
      };
      return Gesture.Pan()
        .enabled(enabled && width > 0 && lastIndex > 0)
        .maxPointers(1)
        .manualActivation(true)
        .onTouchesDown((event, manager) => {
          'worklet';
          if (settling.value || dragSurface.value !== 0 || event.allTouches.length !== 1) {
            if (dragSurface.value !== surface) manager.fail();
            return;
          }
          const touch = event.allTouches[0];
          gestureOrigin.value = { x: touch.absoluteX, y: touch.absoluteY };
        })
        .onTouchesMove((event, manager) => {
          'worklet';
          if (dragSurface.value !== 0 || event.allTouches.length !== 1) return;
          const touch = event.allTouches[0];
          const x = Math.abs(touch.absoluteX - gestureOrigin.value.x);
          const y = Math.abs(touch.absoluteY - gestureOrigin.value.y);
          if (Math.max(x, y) < DIRECTION_THRESHOLD) return;
          // Resolve the axis before the native scroll view reaches its drag slop.
          if (x > y * 1.2) manager.activate();
          else manager.fail();
        })
        .onStart(event => {
          'worklet';
          cancelAnimation(tabPosition);
          gestureStartIndex.value = currentIndex.value;
          dragSurface.value = surface;
          updateDrag(event.translationX, event.x);
        })
        .onUpdate(event => {
          'worklet';
          if (dragSurface.value !== surface) return;
          updateDrag(event.translationX, event.x);
        })
        .onFinalize((event, success) => {
          'worklet';
          if (dragSurface.value !== surface) return;
          dragSurface.value = 0;
          const from = gestureStartIndex.value;
          const startTab = Math.max(0, visibleTabIndices.indexOf(from));
          if (fromBar) {
            const toTab = success ? Math.round(tabPositionAtTouch(event.x, barWidth.value, visibleTabIndices.length, startTab)) : startTab;
            const to = visibleTabIndices[toTab] ?? from;
            tabPosition.value = withTiming(toTab, { duration: tabSelectionDuration, easing: swipeEasing });
            if (to !== from) {
              settling.value = true;
              runOnJS(commit)(from, to);
            }
            return;
          }
          settling.value = true;
          const to = success ? resolveMainTabSwipe(from, lastIndex, event.translationX, event.velocityX, width) : from;
          const duration = reduceMotion ? 0 : Math.min(240, 110 + Math.round(Math.abs(to - page.value) * 150));
          tabPosition.value = withTiming(Math.max(0, visibleTabIndices.indexOf(to)), { duration, easing: swipeEasing });
          page.value = withTiming(to, { duration, easing: swipeEasing }, finished => {
            if (finished && to !== from) {
              runOnJS(commit)(from, to);
            } else {
              settling.value = false;
            }
          });
        });
    };
    return [makeSwipe(false), makeSwipe(true)];
  }, [barWidth, currentIndex, dragSurface, enabled, firstVisibleIndex, gestureOrigin, gestureStartIndex, lastIndex, navigation, page, reduceMotion, requestTabFeedback, settling, stride, tabPosition, tabSelectionDuration, visibleTabIndices, width]);

  const movement = useAnimatedStyle(() => ({
    transform: [{ translateX: -page.value * stride }],
    // A fresh touch cannot start a scroll until the destination tab owns the screen.
    pointerEvents: settling.value ? 'none' as const : 'auto' as const,
  }));

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <GestureDetector gesture={swipe}>
        <View collapsable={false} style={styles.viewport} testID="main-tab-pager">
          <MainTabGestureProvider gesture={swipe}>
            <BottomTabBarHeightContext.Provider value={0}>
              <Animated.View style={[styles.track, { width: stride * state.routes.length - PAGE_GAP }, movement]}>
                {state.routes.map((route, index) => {
                  const active = state.index === index;
                  const adjacent = Math.abs(state.index - index) <= 1;
                  if (!adjacent && !visited.includes(route.key) && !state.preloadedRouteKeys.includes(route.key)) return null;
                  const descriptor = descriptors[route.key];
                  return (
                    <SwipeScene
                      key={route.key}
                      page={page}
                      stride={stride}
                      cornerRadius={swipeCornerRadius}
                      pointerEvents={active ? 'box-none' : 'none'}
                      accessibilityElementsHidden={!active}
                      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
                      style={[
                        styles.scene,
                        { left: index * stride, width, backgroundColor: theme.colors.background },
                        descriptor.options.sceneStyle,
                        !adjacent && styles.hiddenScene,
                      ]}
                    >
                      {route.name === 'ClipUpload' ? (
                        <ClipUploadSwipeContext.Provider value={onUploadSwipeBlocked}>
                          {descriptor.render()}
                        </ClipUploadSwipeContext.Provider>
                      ) : descriptor.render()}
                    </SwipeScene>
                  );
                })}
              </Animated.View>
            </BottomTabBarHeightContext.Provider>
          </MainTabGestureProvider>
        </View>
      </GestureDetector>
      <FloatingPillTabBar state={state} descriptors={descriptors} navigation={navigation} insets={insets} onTabChangeRequested={requestTabFeedback} swipeGesture={tabBarSwipe} tabPosition={tabPosition} onBarWidthChange={onBarWidthChange} />
    </View>
  );
}

function MainTabPagerNavigator({ children, ...options }: BottomTabNavigatorProps) {
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const commentsOpen = useCommentsSheetStore(s => s.open || s.closing);
  const assistantOpen = useAssistantStore(s => s.open);
  const [uploadSwipeBlocked, setUploadSwipeBlocked] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(() => Keyboard.isVisible());
  React.useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const { state, descriptors, navigation, render } = useNavigationBuilder<
    TabNavigationState<ParamListBase>,
    TabRouterOptions,
    TabActionHelpers<ParamListBase>,
    BottomTabNavigationOptions,
    BottomTabNavigationEventMap
  >(TabRouter, { ...options, children });
  const active = state.routes[state.index];
  const insideSettings = active.name === 'Settings' && (active.state?.index ?? 0) > 0;
  const uploadActive = active.name === 'ClipUpload';

  return render(
    <MainTabPagerView
      enabled={focused && !commentsOpen && !assistantOpen && !keyboardVisible && !insideSettings &&
        !(uploadActive && uploadSwipeBlocked)}
      onUploadSwipeBlocked={setUploadSwipeBlocked}
      state={state}
      descriptors={descriptors}
      navigation={navigation}
      insets={insets}
    />,
  );
}

export const MainTabPager: TypedNavigator<BottomTabTypeBag<MainTabParamList>> =
  createNavigatorFactory(MainTabPagerNavigator)();

const styles = StyleSheet.create({
  root: { flex: 1 },
  viewport: { flex: 1, overflow: 'hidden', backgroundColor: '#101014' },
  track: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  scene: { position: 'absolute', top: 0, bottom: 0, overflow: 'hidden', borderCurve: 'continuous' },
  hiddenScene: { display: 'none' },
});
