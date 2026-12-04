import React from 'react';
import { I18nManager, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import {
  BottomTabBarHeightCallbackContext,
  BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { StackActions, TabActions } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { playTabFeedback, prepareTabFeedback } from '@/shared/services/tabFeedback';
import { useTheme } from '@/shared/hooks/useTheme';
import { useCartStore } from '@/shared/store/cartStore';
import { AppIcon, IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { CommentsBottomSheetHost } from '@/shared/navigation/CommentsBottomSheetHost';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
import { GlassBackdrop, GlassSurface } from '@/shared/components/GlassSurface';
import { glassTokens } from '@/shared/theme/glassTokens';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import { useKnockUnreadCounts } from '@/shared/hooks/useKnockUnreadCounts';
import { useAuth } from '@/shared/context/AuthProvider';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { identityAvatarUrl } from '@/shared/publishing/ProfileSwitcherSheet';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { getTabBarBottomPadding, TAB_BAR_VISIBLE_HEIGHT } from './tabBarInset';
import { flashFeedAccent } from '@/features/flash/flashFeedColors';

export { TAB_BAR_VISIBLE_HEIGHT } from './tabBarInset';
const BAR_PADDING = 4;
const BAR_MAX_WIDTH = 440;
const PILL_INSET = 2;

const TAB_ICONS: Record<string, IconName> = {
  PlayFeed: 'reels',
  Flash: 'zap',
  Needs: 'clipboard',
  Community: 'community',
  Knock: 'messages',
  Shop: 'shop',
};

const FLASH_TAB_ICONS: Partial<Record<string, IconName>> = {
  PlayFeed: 'square-play',
  Needs: 'grid',
};

function TabSelection({ index, itemWidth, dark }: { index: number; itemWidth: number; dark: boolean }) {
  const { reduceMotion } = useGlassAccessibility();
  const position = useSharedValue(index);
  const stretch = useSharedValue(1);
  const previous = React.useRef(index);
  const { glideMs, stretchOutMs, stretchInMs, stretchScale } = glassTokens.motion;

  React.useLayoutEffect(() => {
    if (reduceMotion || previous.current === index) {
      position.value = index;
      stretch.value = 1;
    } else {
      position.value = withTiming(index, { duration: glideMs });
      stretch.value = withSequence(
        withTiming(stretchScale, { duration: stretchOutMs }),
        withTiming(1, { duration: stretchInMs }),
      );
    }
    previous.current = index;
  }, [index, reduceMotion, position, stretch, glideMs, stretchOutMs, stretchInMs, stretchScale]);

  const direction = I18nManager.isRTL ? -1 : 1;
  const movement = useAnimatedStyle(() => ({
    transform: [{ translateX: direction * position.value * itemWidth }, { scaleX: stretch.value }],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      testID="tab-selection-pill"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.selection, { width: itemWidth - PILL_INSET * 2 }, movement]}>
      <GlassBackdrop variant="tabSelection" radius={glassTokens.radius.selection} dark={dark} />
    </Animated.View>
  );
}

export function FloatingPillTabBar({
  state,
  descriptors,
  navigation,
  onTabChangeRequested,
}: BottomTabBarProps & {
  onTabChangeRequested?: (from: string, to: string) => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { user } = useAuth();
  const { active } = useActiveProfile();
  const cartCount = useCartStore(s => s.count);
  const unread = useKnockUnreadCounts();
  const commentsOpen = useCommentsSheetStore(s => s.open || s.closing);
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
  const visibleRoutes = state.routes.filter(route =>
    route.name !== 'ClipUpload' && !(onFlash && route.name === 'Settings'),
  );
  const bottomPad = getTabBarBottomPadding(insets.bottom);
  const layoutHeight = TAB_BAR_VISIBLE_HEIGHT + bottomPad;
  const minItemWidth = Platform.OS === 'android' ? 48 : 44;
  const availableWidth = width - insets.left - insets.right;
  const outerGutter = 12;
  const roomForGutter = (availableWidth - minItemWidth * visibleRoutes.length) / 2 - BAR_PADDING;
  const gutter = Math.min(outerGutter, Math.max(0, roomForGutter));
  const barWidth = Math.min(BAR_MAX_WIDTH, availableWidth - gutter * 2);
  const itemWidth = (barWidth - BAR_PADDING * 2) / visibleRoutes.length;
  const selectedIndex = visibleRoutes.findIndex(route => route.key === selectedKey);
  const dark = onPlayFeed || theme.mode === 'dark';
  const inactiveColor = onFlash
    ? theme.colors.textPrimary
    : dark ? glassTokens.ink.dark : glassTokens.ink.light;
  const activeColor = onFlash
    ? flashFeedAccent(theme.mode)
    : dark ? glassTokens.ink.selected : glassTokens.ink.tabSelectedLight;

  const afterCommentsClose = (action: () => void) => {
    if (commentsOpen) requestClose(action);
    else action();
  };

  // Overlay tab bar — report 0 so scene content stays full-bleed (screens pad themselves).
  React.useEffect(() => {
    onHeightChange?.(0);
  }, [onHeightChange]);

  if (focusedRoute === 'ClipUpload') return null;

  const BarSurface = onFlash ? View : GlassSurface;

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
      <View
        pointerEvents={onFlash ? 'auto' : 'box-none'}
        testID={onFlash ? 'flash-tab-dock' : undefined}
        style={[
          styles.wrap,
          { paddingBottom: bottomPad },
          onFlash
            ? {
              left: 0,
              right: 0,
              paddingLeft: insets.left,
              paddingRight: insets.right,
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              borderTopWidth: StyleSheet.hairlineWidth,
            }
            : { left: insets.left + gutter, right: insets.right + gutter },
        ]}
      >
        <BarSurface
          pointerEvents="box-none"
          {...(onFlash ? {} : {
            variant: onPlayFeed ? 'media' as const : 'floating' as const,
            radius: glassTokens.radius.tabBar,
            optics: true,
          })}
          style={[styles.bar, onFlash ? styles.dockBar : [styles.glassBar, { width: barWidth }]]}>
          {!onFlash && selectedIndex >= 0 && <TabSelection index={selectedIndex} itemWidth={itemWidth} dark={dark} />}
          {visibleRoutes.map(route => {
            const focused = route.key === selectedKey;
            const isSettings = route.name === 'Settings';
            const { options } = descriptors[route.key];
            const icon = (onFlash ? FLASH_TAB_ICONS[route.name] : undefined) ?? TAB_ICONS[route.name] ?? 'home';
            const badgeCount = route.name === 'Shop' ? cartCount : route.name === 'Knock' ? unread.messages : 0;
            const unreadDot = onFlash && route.name === 'Knock' && badgeCount > 0;
            const label = onFlash && route.name === 'Community' ? 'Community' : String(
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
                style={[styles.item, onFlash && styles.dockItem]}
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
                    <View style={styles.iconHit}>
                      <AppIcon
                        name={icon}
                        size={onFlash ? 22 : 23}
                        color={focused ? activeColor : inactiveColor}
                        fill={onFlash && focused ? activeColor : undefined}
                        strokeWidth={1.75}
                      />
                      {unreadDot ? (
                        <View
                          testID="flash-tab-unread-dot"
                          accessibilityElementsHidden
                          importantForAccessibility="no-hide-descendants"
                          style={[styles.unreadDot, { backgroundColor: theme.colors.like, borderColor: theme.colors.surface }]}
                        />
                      ) : badgeCount > 0 ? (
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
        </BarSurface>
      </View>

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
    paddingHorizontal: BAR_PADDING,
    boxShadow: glassTokens.tabShadow,
  },
  dockBar: {
    width: '100%',
  },
  selection: {
    position: 'absolute',
    start: BAR_PADDING + PILL_INSET,
    top: 4,
    bottom: 4,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: TAB_BAR_VISIBLE_HEIGHT - 8,
    gap: 3,
    paddingHorizontal: 2,
  },
  dockItem: {
    height: TAB_BAR_VISIBLE_HEIGHT,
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
  unreadDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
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
