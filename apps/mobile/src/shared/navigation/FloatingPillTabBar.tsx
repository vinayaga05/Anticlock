import React from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import {
  BottomTabBarHeightCallbackContext,
  BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { StackActions, TabActions } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import { useCartStore } from '@/shared/store/cartStore';
import { AppIcon, IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { CommentsBottomSheetHost } from '@/shared/navigation/CommentsBottomSheetHost';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
import { elevatedSurface } from '@/shared/theme/elevatedSurface';
import { useKnockUnreadCounts } from '@/shared/hooks/useKnockUnreadCounts';
import { useAuth } from '@/shared/context/AuthProvider';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { identityAvatarUrl } from '@/shared/publishing/ProfileSwitcherSheet';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { getTabBarBottomPadding, TAB_BAR_VISIBLE_HEIGHT } from './tabBarInset';

export { TAB_BAR_VISIBLE_HEIGHT } from './tabBarInset';
const BAR_PADDING = 4;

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
}: BottomTabBarProps) {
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

  const focusedRoute = state.routes[state.index]?.name;
  const visibleRoutes = state.routes.filter(route => route.name !== 'ClipUpload');
  const onPlayFeed = focusedRoute === 'PlayFeed';
  const bottomPad = getTabBarBottomPadding(insets.bottom);
  const layoutHeight = TAB_BAR_VISIBLE_HEIGHT + bottomPad;
  const minItemWidth = Platform.OS === 'android' ? 48 : 44;
  const availableWidth = width - insets.left - insets.right;
  const outerGutter = 12;
  const roomForGutter = (availableWidth - minItemWidth * visibleRoutes.length) / 2 - BAR_PADDING;
  const gutter = Math.min(outerGutter, Math.max(0, roomForGutter));

  const afterCommentsClose = (action: () => void) => {
    if (commentsOpen) requestClose(action);
    else action();
  };

  // Overlay tab bar — report 0 so scene content stays full-bleed (screens pad themselves).
  React.useEffect(() => {
    onHeightChange?.(0);
  }, [onHeightChange]);

  if (focusedRoute === 'ClipUpload') return null;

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
        pointerEvents="box-none"
        style={[
          styles.wrap,
          { left: insets.left + gutter, right: insets.right + gutter, paddingBottom: bottomPad },
        ]}
      >
        <View
          style={elevatedSurface(StyleSheet.flatten([
            styles.bar,
            {
              backgroundColor: onPlayFeed
                ? '#141B27'
                : theme.colors.tabBar,
              borderColor: onPlayFeed
                ? 'rgba(216,231,255,0.20)'
                : theme.colors.borderSoft,
              ...theme.shadows.float,
            },
          ]), theme.colors.surface)}
        >
          {visibleRoutes.map(route => {
            const focused = route.key === state.routes[state.index]?.key;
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
              if (route.name === 'Settings' && route.state?.key && (route.state.index ?? 0) > 0) {
                navigation.dispatch({ ...StackActions.popToTop(), target: route.state.key });
              }
              if (!focused) {
                const params = route.name === 'Settings' ? undefined : route.params;
                navigation.dispatch({ ...TabActions.jumpTo(route.name, params), target: state.key });
              }
            });

            const inactiveColor = onPlayFeed
              ? 'rgba(232,240,255,0.72)'
              : theme.colors.tabIcon;
            const activeColor = onPlayFeed
              ? '#FFFFFF'
              : theme.colors.tabIconActive;

            return (
              <PressableScale
                key={route.key}
                onPress={onPress}
                accessibilityLabel={badgeCount > 0 ? route.name === 'Shop' ? `${label}, ${badgeCount} items in cart` : `${label}, ${badgeCount} unread` : label}
                accessibilityRole="tab"
                accessibilityState={{ selected: focused }}
                scaleTo={0.96}
                style={
                  focused
                    ? [
                        styles.item,
                        {
                          backgroundColor: onPlayFeed ? '#263F66' : theme.colors.primarySoft,
                          borderRadius: 18,
                        },
                      ]
                    : styles.item
                }
              >
                <View style={styles.iconHit}>
                  {route.name === 'Settings' ? (
                    <ProfileAvatar
                      name={active?.name ?? user?.displayName ?? ''}
                      uri={active ? identityAvatarUrl(active) : user?.avatarUrl}
                      business={active ? identityProfileType(active) === 'business' : false}
                      size={24}
                      active={focused}
                      ringColor={activeColor}
                    />
                  ) : <AppIcon
                    name={icon}
                    size={23}
                    color={focused ? activeColor : inactiveColor}
                    strokeWidth={1.75}
                  />}
                  {badgeCount > 0 ? (
                    <View
                      style={[
                        styles.badge,
                        { backgroundColor: theme.colors.like },
                      ]}
                    >
                      <Text style={styles.badgeText}>
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </Text>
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
                  numberOfLines={1}
                >
                  {label}
                </Text>
              </PressableScale>
            );
          })}
        </View>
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
    width: '100%',
    maxWidth: 440,
    height: TAB_BAR_VISIBLE_HEIGHT,
    borderRadius: 30,
    paddingHorizontal: BAR_PADDING,
    borderWidth: StyleSheet.hairlineWidth,
    ...Platform.select({
      android: { elevation: 40 },
      default: {},
    }),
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
  },
  badgeText: {
    color: '#fff',
    fontSize: 8,
    fontWeight: '700',
  },
});
