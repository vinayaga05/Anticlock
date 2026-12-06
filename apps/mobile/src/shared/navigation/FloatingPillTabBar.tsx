import React from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import {
  BottomTabBarHeightCallbackContext,
  BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { StackActions, TabActions } from '@react-navigation/native';
import { GestureDetector, type Gesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { playTabFeedback, prepareTabFeedback } from '@/shared/services/tabFeedback';
import { useTheme } from '@/shared/hooks/useTheme';
import { useCartStore } from '@/shared/store/cartStore';
import { AppIcon, IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { CommentsBottomSheetHost } from '@/shared/navigation/CommentsBottomSheetHost';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
import { GlassSurface } from '@/shared/components/GlassSurface';
import { getGlassMaterial, glassTokens } from '@/shared/theme/glassTokens';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import { useKnockUnreadCounts } from '@/shared/hooks/useKnockUnreadCounts';
import { useAuth } from '@/shared/context/AuthProvider';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { identityAvatarUrl } from '@/shared/publishing/ProfileSwitcherSheet';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { getTabBarBottomPadding, TAB_BAR_VISIBLE_HEIGHT } from './tabBarInset';
import { TAB_BAR_INNER_PADDING, TAB_SELECTION_DURATION } from './mainTabPaging';

export { TAB_BAR_VISIBLE_HEIGHT } from './tabBarInset';
const BAR_MAX_WIDTH = 440;

const TAB_ICONS: Record<string, IconName> = {
  PlayFeed: 'reels',
  Flash: 'zap',
  Needs: 'clipboard',
  Community: 'community',
  Knock: 'messages',
  Shop: 'shop',
};

export function FloatingPillTabBar({
  state,
  descriptors,
  navigation,
  onTabChangeRequested,
  swipeGesture,
  tabPosition,
  onBarWidthChange,
}: BottomTabBarProps & {
  swipeGesture?: ReturnType<typeof Gesture.Pan>;
  tabPosition?: SharedValue<number>;
  onBarWidthChange?: (width: number) => void;
  onTabChangeRequested?: (from: string, to: string) => void;
}) {
  const theme = useTheme();
  const { reduceMotion, reduceTransparency } = useGlassAccessibility();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { user } = useAuth();
  const { active } = useActiveProfile();
  const cartCount = useCartStore(s => s.count);
  const unread = useKnockUnreadCounts();
  const commentsOpen = useCommentsSheetStore(s => s.open || s.closing);
  const clipPreviewProgress = useCommentsSheetStore(s => s.clipPreviewProgress);
  const hideTabsForPreview = commentsOpen && Boolean(clipPreviewProgress);
  const previewTabStyle = useAnimatedStyle(() => ({
    opacity: 1 - Math.min(1, (clipPreviewProgress?.value ?? 0) * 2),
  }));
  const requestClose = useCommentsSheetStore(s => s.requestClose);
  const onHeightChange = React.useContext(BottomTabBarHeightCallbackContext);

  const selectedKey = state.routes[state.index]?.key;
  const previousKey = React.useRef(selectedKey);
  const pendingFeedback = React.useRef<{ from: string; to: string } | null>(null);
  React.useEffect(() => {
    if (!onTabChangeRequested) prepareTabFeedback();
  }, [onTabChangeRequested]);
  React.useLayoutEffect(() => {
    if (previousKey.current === selectedKey) return;
    const tap = pendingFeedback.current;
    pendingFeedback.current = null;
    if (tap?.from === previousKey.current && tap.to === selectedKey) playTabFeedback();
    previousKey.current = selectedKey;
  }, [selectedKey]);

  const focusedRoute = state.routes[state.index]?.name;
  const onPlayFeed = focusedRoute === 'PlayFeed';
  const onFlash = focusedRoute === 'Flash';
  const visibleRoutes = state.routes.filter(route => route.name !== 'ClipUpload');
  const bottomPad = getTabBarBottomPadding(insets.bottom);
  const layoutHeight = TAB_BAR_VISIBLE_HEIGHT + bottomPad;
  const minItemWidth = Platform.OS === 'android' ? 48 : 44;
  const availableWidth = width - insets.left - insets.right;
  const outerGutter = 12;
  const roomForGutter = (availableWidth - minItemWidth * visibleRoutes.length) / 2 - TAB_BAR_INNER_PADDING;
  const gutter = Math.min(outerGutter, Math.max(0, roomForGutter));
  const barWidth = Math.min(BAR_MAX_WIDTH, availableWidth - gutter * 2);
  const slotWidth = Math.max(0, (barWidth - TAB_BAR_INNER_PADDING * 2) / Math.max(1, visibleRoutes.length));
  const selectedTab = Math.max(0, visibleRoutes.findIndex(route => route.key === selectedKey));
  const localPosition = useSharedValue(selectedTab);
  React.useLayoutEffect(() => {
    if (!tabPosition) localPosition.value = withTiming(selectedTab, { duration: reduceMotion ? 0 : TAB_SELECTION_DURATION });
  }, [localPosition, reduceMotion, selectedTab, tabPosition]);
  const selection = tabPosition ?? localPosition;
  const selectionStyle = useAnimatedStyle(() => {
    const position = selection.value;
    const stretch = reduceMotion ? 1 : 1 + Math.abs(position - Math.round(position)) * 0.2;
    return { transform: [{ translateX: position * slotWidth }, { scaleX: stretch }] };
  });
  const dark = onPlayFeed || theme.mode === 'dark';
  const inactiveColor = dark ? glassTokens.ink.dark : glassTokens.ink.light;
  const activeColor = dark ? glassTokens.ink.selected : glassTokens.ink.tabSelectedLight;
  const selectionMaterial = getGlassMaterial('tabSelection', dark, reduceTransparency);

  const afterCommentsClose = (action: () => void) => {
    if (commentsOpen) requestClose(action);
    else action();
  };

  // Overlay tab bar — report 0 so scene content stays full-bleed (screens pad themselves).
  React.useEffect(() => {
    onHeightChange?.(0);
  }, [onHeightChange]);

  if (focusedRoute === 'ClipUpload') return null;

  const pill = (
    <GlassSurface
      testID="main-tab-bar"
      pointerEvents="box-none"
      variant={onPlayFeed ? 'media' : 'floating'}
      radius={glassTokens.radius.tabBar}
      optics={!onFlash}
      style={[
        styles.bar,
        styles.glassBar,
        { width: barWidth },
        // Keep the pill's surface stable as photos and videos scroll beneath it.
        onFlash && { backgroundColor: theme.colors.surface },
      ]}>
      <Animated.View
        testID="tab-selection-pill"
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.selection, {
          width: Math.max(0, slotWidth - 6),
          backgroundColor: selectionMaterial.tint,
          borderColor: selectionMaterial.border,
        }, selectionStyle]}
      />
      {visibleRoutes.map(route => {
        const focused = route.key === selectedKey;
        const isSettings = route.name === 'Settings';
        const { options } = descriptors[route.key];
        const icon = TAB_ICONS[route.name] ?? 'home';
        const badgeCount = route.name === 'Shop' ? cartCount : route.name === 'Knock' ? unread.messages : 0;
        const label = String(
          typeof options.tabBarAccessibilityLabel === 'string'
            ? options.tabBarAccessibilityLabel
            : route.name,
        );

        const onPress = () => afterCommentsClose(() => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (event.defaultPrevented) return;
          if (previousKey.current === route.key && isSettings &&
            route.state?.key && (route.state.index ?? 0) > 0) {
            navigation.dispatch({ ...StackActions.popToTop(), target: route.state.key });
          }
          if (previousKey.current !== route.key) {
            if (onTabChangeRequested) onTabChangeRequested(previousKey.current, route.key);
            else pendingFeedback.current = { from: previousKey.current, to: route.key };
            const params = isSettings ? undefined : route.params;
            navigation.dispatch({ ...TabActions.jumpTo(route.name, params), target: state.key });
          }
        });

        return (
          <PressableScale
            key={route.key}
            onPress={onPress}
            android_disableSound
            accessibilityLabel={badgeCount > 0 ? route.name === 'Shop' ? `${label}, ${badgeCount} items in cart` : `${label}, ${badgeCount} unread` : label}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            scaleTo={0.96}
            style={styles.item}
          >
            {isSettings ? (
              <ProfileAvatar
                name={active?.name ?? user?.displayName ?? ''}
                uri={active ? identityAvatarUrl(active) : user?.avatarUrl}
                business={active ? identityProfileType(active) === 'business' : false}
                circular
                size={32}
                active={focused}
                ringColor={activeColor}
                inactiveRingColor={inactiveColor}
              />
            ) : (
              <>
                <View style={styles.iconHit} testID="tab-glyph">
                  <AppIcon name={icon} size={23} color={focused ? activeColor : inactiveColor} strokeWidth={focused ? 2.15 : 1.75} />
                  {badgeCount > 0 ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{badgeCount > 99 ? '99+' : badgeCount}</Text>
                    </View>
                  ) : null}
                </View>
                <Text
                  style={[
                    styles.tabLabel,
                    {
                      color: focused ? activeColor : inactiveColor,
                      fontWeight: focused ? '700' : '500',
                    },
                  ]}
                  maxFontSizeMultiplier={1.25}
                  numberOfLines={1}
                >
                  {label}
                </Text>
              </>
            )}
          </PressableScale>
        );
      })}
    </GlassSurface>
  );

  return (
    <View
      pointerEvents="box-none"
      style={[styles.root, { zIndex: 100, elevation: 100 }]}
    >
      {/* Invisible layout spacer so React Navigation still measures tab bar height */}
      <View
        pointerEvents="none"
        style={{ height: layoutHeight }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <Animated.View
        pointerEvents={hideTabsForPreview ? 'none' : 'box-none'}
        accessibilityElementsHidden={hideTabsForPreview}
        importantForAccessibility={hideTabsForPreview ? 'no-hide-descendants' : 'auto'}
        style={[
          styles.wrap,
          { paddingBottom: bottomPad, left: insets.left + gutter, right: insets.right + gutter },
          previewTabStyle,
        ]}
      >
        {swipeGesture ? (
          <GestureDetector gesture={swipeGesture}>
            <View collapsable={false} style={{ width: barWidth }} onLayout={event => onBarWidthChange?.(event.nativeEvent.layout.width)}>
              {pill}
            </View>
          </GestureDetector>
        ) : pill}
      </Animated.View>

      <View
        pointerEvents="box-none"
        style={[styles.sheetLayer, { zIndex: 50, elevation: 50 }]}
      >
        <CommentsBottomSheetHost />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    // Full-bleed overlay host so Genie/comments sheets are not clipped by the
    // short tab-bar layout height.
    top: 0,
    overflow: 'visible',
  },
  sheetLayer: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    overflow: 'visible',
  },
  wrap: {
    position: 'absolute',
    bottom: 0,
    alignItems: 'center',
    zIndex: 30,
    elevation: 30,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: TAB_BAR_VISIBLE_HEIGHT,
  },
  glassBar: {
    borderRadius: glassTokens.radius.tabBar,
    paddingHorizontal: TAB_BAR_INNER_PADDING,
    boxShadow: glassTokens.tabShadow,
  },
  selection: {
    position: 'absolute',
    left: TAB_BAR_INNER_PADDING + 3,
    top: 5,
    bottom: 5,
    borderRadius: glassTokens.radius.selection,
    borderWidth: StyleSheet.hairlineWidth,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: TAB_BAR_VISIBLE_HEIGHT - 8,
    gap: 3,
    paddingHorizontal: 2,
  },
  iconHit: {
    width: 28,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontSize: 10,
    letterSpacing: 0.1,
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: -4,
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    backgroundColor: glassTokens.ink.badge,
    borderColor: glassTokens.ink.selected,
    borderWidth: StyleSheet.hairlineWidth,
  },
  badgeText: {
    color: '#fff',
    fontSize: 8,
    fontWeight: '700',
  },
});
