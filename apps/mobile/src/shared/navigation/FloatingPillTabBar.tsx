import React from 'react';
import { PanResponder, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import {
  BottomTabBarHeightCallbackContext,
  BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import type { NavigationProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import { useCartStore } from '@/shared/store/cartStore';
import { AppIcon, IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { CommentsBottomSheetHost } from '@/shared/navigation/CommentsBottomSheetHost';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
import { useClipPlaybackStore } from '@/shared/store/clipPlaybackStore';
import { elevatedSurface } from '@/shared/theme/elevatedSurface';
import { useKnockUnreadCounts } from '@/shared/hooks/useKnockUnreadCounts';
import { useAuth } from '@/shared/context/AuthProvider';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { identityAvatarUrl } from '@/shared/publishing/ProfileSwitcherSheet';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import type { RootStackParamList } from '@/shared/navigation/types';

/** Visible control height for the floating pill (icons + labels). */
export const TAB_BAR_VISIBLE_HEIGHT = 66;
const BAR_PADDING = 4;

const TAB_ICONS: Record<string, IconName> = {
  PlayFeed: 'reels',
  Flash: 'zap',
  Needs: 'clipboard',
  Community: 'community',
  Knock: 'messages',
  Shop: 'shop',
};

function ClipProgressBar({
  progress,
  onSeekToRatio,
}: {
  progress: number;
  onSeekToRatio: (ratio: number) => void;
}) {
  const trackWidth = React.useRef(1);
  const startRatio = React.useRef(0);
  const latestProgress = React.useRef(progress);
  const longPressTimer = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const scrubbing = React.useRef(false);
  latestProgress.current = progress;

  const stopLongPressTimer = React.useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  React.useEffect(() => stopLongPressTimer, [stopLongPressTimer]);

  const seekFromDrag = React.useCallback(
    (deltaX: number) => {
      const next = Math.min(
        1,
        Math.max(0, startRatio.current + deltaX / trackWidth.current),
      );
      onSeekToRatio(next);
    },
    [onSeekToRatio],
  );

  const responder = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          startRatio.current = latestProgress.current;
          scrubbing.current = false;
          stopLongPressTimer();
          longPressTimer.current = setTimeout(() => {
            scrubbing.current = true;
          }, 260);
        },
        onPanResponderMove: (_event, gesture) => {
          if (scrubbing.current) seekFromDrag(gesture.dx);
        },
        onPanResponderRelease: (_event, gesture) => {
          stopLongPressTimer();
          if (scrubbing.current) seekFromDrag(gesture.dx);
          scrubbing.current = false;
        },
        onPanResponderTerminate: () => {
          stopLongPressTimer();
          scrubbing.current = false;
        },
      }),
    [seekFromDrag, stopLongPressTimer],
  );

  return (
    <View
      {...responder.panHandlers}
      style={styles.clipProgressHitArea}
      onLayout={event => {
        trackWidth.current = Math.max(1, event.nativeEvent.layout.width);
      }}
      accessibilityRole="adjustable"
      accessibilityLabel="Video progress. Long press and drag left or right to seek."
    >
      <View style={styles.clipProgressTrack} pointerEvents="none">
        <View
          style={[styles.clipProgressFill, { width: `${progress * 100}%` }]}
        />
      </View>
    </View>
  );
}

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
  const onPlayFeed = focusedRoute === 'PlayFeed';
  const activeClipId = useClipPlaybackStore(s => s.activeClipId);
  const currentClipTime = useClipPlaybackStore(s => s.currentTime);
  const currentClipDuration = useClipPlaybackStore(s => s.duration);
  const seekToClipRatio = useClipPlaybackStore(s => s.seekToRatio);
  const clipProgress =
    currentClipDuration > 0
      ? Math.min(1, Math.max(0, currentClipTime / currentClipDuration))
      : 0;
  const bottomPad = Math.max(insets.bottom, 8) + 8;
  const layoutHeight = TAB_BAR_VISIBLE_HEIGHT + bottomPad;
  const minItemWidth = Platform.OS === 'android' ? 48 : 44;
  const availableWidth = width - insets.left - insets.right;
  const gutter = Math.min(12, Math.max(0, (availableWidth - minItemWidth * (state.routes.length + 1)) / 2 - BAR_PADDING));

  const afterCommentsClose = (action: () => void) => {
    if (commentsOpen) requestClose(action);
    else action();
  };

  // Overlay tab bar — report 0 so scene content stays full-bleed (screens pad themselves).
  React.useEffect(() => {
    onHeightChange?.(0);
  }, [onHeightChange]);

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
                ? 'rgba(12,11,10,0.94)'
                : theme.colors.tabBar,
              borderColor: onPlayFeed
                ? 'rgba(255,255,255,0.12)'
                : theme.colors.borderSoft,
              ...theme.shadows.float,
            },
          ]), theme.colors.surface)}
        >
          {state.routes.map((route, index) => {
            const focused = state.index === index;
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
              if (!focused && !event.defaultPrevented) {
                navigation.navigate(route.name, route.params);
              }
            });

            const inactiveColor = onPlayFeed
              ? 'rgba(255,255,255,0.55)'
              : theme.colors.tabIcon;
            const activeColor = onPlayFeed
              ? '#FFFFFF'
              : theme.colors.tabIconActive;

            return (
              <PressableScale
                key={route.key}
                onPress={onPress}
                accessibilityLabel={badgeCount > 0 ? route.name === 'Shop' ? `${label}, ${badgeCount} items in cart` : `${label}, ${badgeCount} unread` : label}
                accessibilityState={{ selected: focused }}
                scaleTo={0.96}
                style={
                  focused && !onPlayFeed
                    ? [
                        styles.item,
                        {
                          backgroundColor: theme.colors.primarySoft,
                          borderRadius: 18,
                        },
                      ]
                    : styles.item
                }
              >
                <View style={styles.iconHit}>
                  <AppIcon
                    name={icon}
                    size={23}
                    color={focused ? activeColor : inactiveColor}
                    strokeWidth={1.75}
                  />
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
          <PressableScale
            accessibilityLabel="Settings"
            onPress={() => afterCommentsClose(() => {
              navigation.getParent<NavigationProp<RootStackParamList>>()?.navigate('AccountSettings');
            })}
            scaleTo={0.96}
            style={styles.item}
          >
            <ProfileAvatar
              name={active?.name ?? user?.displayName ?? ''}
              uri={active ? identityAvatarUrl(active) : user?.avatarUrl}
              business={active ? identityProfileType(active) === 'business' : false}
              size={30}
              active
              ringColor={onPlayFeed ? '#FFFFFF' : theme.colors.tabIconActive}
            />
          </PressableScale>
        </View>
      </View>

      <View
        pointerEvents="box-none"
        style={[styles.sheetLayer, { zIndex: 50, elevation: 50 }]}
      >
        <CommentsBottomSheetHost />
      </View>
      {onPlayFeed && activeClipId && currentClipDuration > 0 ? (
        <ClipProgressBar
          progress={clipProgress}
          onSeekToRatio={seekToClipRatio}
        />
      ) : null}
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
  clipProgressHitArea: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 18,
    justifyContent: 'center',
    zIndex: 120,
    elevation: 120,
  },
  clipProgressTrack: {
    height: 3,
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
  clipProgressFill: {
    height: '100%',
    backgroundColor: '#fff',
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
