import React from 'react';
import { StyleSheet, Text, View, ActivityIndicator } from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon } from '@/shared/components/AppIcon';
import {
  useNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
} from '@/shared/api/notificationHooks';
import { isApiEnabled } from '@/shared/api/config';
import type { Notification } from '@/shared/api/notificationHooks';
import { useNavigation } from '@react-navigation/native';
import { routeForNotification } from '@/shared/navigation/rootNavigation';
import { readStoredSession } from '@/shared/services/auth/authService';

function getIconForType(type: string): string {
  switch (type) {
    case 'booking_confirmed':
    case 'booking_reminder':
    case 'booking_created':
    case 'booking_rescheduled':
    case 'booking_completed':
      return 'calendar';
    case 'booking_cancelled':
    case 'booking_rejected':
      return 'calendar-x';
    case 'provider_application_submitted':
    case 'provider_application_approved':
    case 'provider_application_rejected':
    case 'provider_application_changes_requested':
      return 'badge-check';
    case 'provider_assigned':
      return 'home';
    case 'status_update':
      return 'bell';
    case 'explore_submission_received':
    case 'explore_changes_requested':
    case 'explore_approved':
    case 'explore_rejected':
    case 'explore_suspended':
    case 'event_registration':
      return 'calendar';
    case 'new_message':
      return 'message-circle';
    case 'community_post_comment':
    case 'community_post_like':
      return 'heart';
    case 'order_confirmed':
    case 'order_shipped':
    case 'order_delivered':
      return 'shopping-bag';
    case 'system':
      return 'info';
    default:
      return 'bell';
  }
}

function formatTimestamp(timestamp: string): string {
  const date = new Date(timestamp);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString();
}

export function KnockNotificationsList() {
  const theme = useTheme();
  const apiEnabled = isApiEnabled;
  const {
    data,
    isLoading,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useNotifications();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const navigation = useNavigation<any>();

  const handleNotificationPress = (notification: Notification) => {
    if (!notification.readAt && notification.type !== 'new_message') {
      markRead.mutate(notification.id);
    }
    const route = routeForNotification(
      { ...notification.data, type: notification.type },
    );
    if (route) navigation.navigate(route.screen, route.params);
  };

  // This inbox represents persisted API notifications only. Showing fixtures
  // here can make an unsubmitted business or booking look real.
  if (!apiEnabled || !readStoredSession()?.token) {
    return (
      <View style={[styles.wrap, styles.centerContent]}>
        <AppIcon name="bell-off" size={48} color={theme.colors.textTertiary} />
        <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>
          {apiEnabled ? 'Sign in to view notifications' : 'Connect to the Knock API to view notifications'}
        </Text>
      </View>
    );
  }

  if (isLoading) {
    return (
      <View style={[styles.wrap, styles.centerContent]}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    );
  }

  if (error && !data) {
    return (
      <View style={[styles.wrap, styles.centerContent]}>
        <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>
          Failed to load notifications
        </Text>
        <PressableScale
          onPress={() => void refetch()}
          style={[styles.retry, { borderColor: theme.colors.borderSoft }]}>
          <Text style={{ color: theme.colors.primary, fontWeight: '800' }}>Retry</Text>
        </PressableScale>
      </View>
    );
  }

  const notifications = data?.pages.flatMap(page => page.notifications) ?? [];

  if (notifications.length === 0) {
    return (
      <View style={[styles.wrap, styles.centerContent]}>
        <AppIcon
          name="bell-off"
          size={48}
          color={theme.colors.textTertiary}
          strokeWidth={1.5}
        />
        <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>
          No notifications yet
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      {(data?.pages[0]?.unreadCount ?? 0) > 0 ? (
        <PressableScale
          disabled={markAll.isPending}
          onPress={() => markAll.mutate()}
          style={[styles.retry, { borderColor: theme.colors.borderSoft }]}>
          <Text style={{ color: theme.colors.primary, fontWeight: '800' }}>
            {markAll.isPending ? 'Marking as read…' : 'Mark all as read'}
          </Text>
        </PressableScale>
      ) : null}
      {markAll.isError ? (
        <Text style={{ color: theme.colors.textSecondary }}>Could not mark notifications as read. Try again.</Text>
      ) : null}
      {notifications.map(notification => (
        <PressableScale
          key={notification.id}
          style={styles.row}
          onPress={() => handleNotificationPress(notification)}>
          <View
            style={[
              styles.iconWrap,
              { backgroundColor: theme.colors.surfaceMuted },
            ]}>
            <AppIcon
              name={getIconForType(notification.type)}
              size={20}
              color={theme.colors.textPrimary}
              strokeWidth={1.75}
            />
          </View>
          <View style={styles.body}>
            <View style={styles.top}>
              <Text
                style={[
                  styles.title,
                  {
                    color: theme.colors.textPrimary,
                    fontWeight: notification.readAt ? '500' : '700',
                  },
                ]}
                numberOfLines={1}>
                {notification.title}
              </Text>
              <Text style={[styles.time, { color: theme.colors.textTertiary }]}>
                {formatTimestamp(notification.createdAt)}
              </Text>
            </View>
            <Text
              style={[styles.bodyText, { color: theme.colors.textSecondary }]}
              numberOfLines={2}>
              {notification.body}
            </Text>
          </View>
          {!notification.readAt ? (
            <View style={[styles.unreadDot, { backgroundColor: theme.colors.primary }]} />
          ) : null}
        </PressableScale>
      ))}
      {hasNextPage ? (
        <PressableScale
          onPress={() => void fetchNextPage()}
          disabled={isFetchingNextPage}
          style={[styles.retry, { borderColor: theme.colors.borderSoft }]}>
          <Text style={{ color: theme.colors.primary, fontWeight: '800' }}>
            {isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 12,
  },
  centerContent: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
  },
  emptyText: {
    fontSize: 15,
    marginTop: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 4,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    gap: 4,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    flex: 1,
    fontSize: 15,
  },
  time: {
    fontSize: 12,
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 18,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginTop: 6,
  },
  retry: {
    alignSelf: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 20,
    paddingVertical: 10,
    marginTop: 8,
  },
});
