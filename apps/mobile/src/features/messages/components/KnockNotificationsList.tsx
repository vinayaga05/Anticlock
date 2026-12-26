import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, SectionList, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications, type Notification } from '@/shared/api/notificationHooks';
import { isApiEnabled } from '@/shared/api/config';
import { useFollowRequestAction } from '@/shared/api/profileFollows';
import { createOrGetChannel } from '@/shared/api/messagesClient';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import { routeForNotification } from '@/shared/navigation/rootNavigation';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { readStoredSession } from '@/shared/services/auth/authService';
import { openNotificationSettings } from '@/shared/services/notificationService';
import { notificationSections, notificationTime } from './notificationInboxModel';

function notificationIcon(type: string) {
  switch (type) {
    case 'follow_request':
    case 'new_follower':
      return 'user-plus';
    case 'follow_accepted':
      return 'circle-check';
    case 'booking_confirmed':
    case 'booking_reminder':
    case 'booking_created':
    case 'booking_rescheduled':
    case 'booking_completed':
    case 'event_registration':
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
    case 'new_message':
    case 'social_comment':
    case 'community_post_comment':
      return 'message-circle';
    case 'community_post_like':
    case 'content_post_like':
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

function notificationCopy(notification: Notification) {
  const target = (notification.data?.followedProfile as { type?: unknown } | undefined)?.type === 'business'
    ? 'your business'
    : 'you';
  switch (notification.type) {
    case 'follow_request':
      return `requested to follow ${target}.`;
    case 'follow_accepted':
      return 'accepted your follow request.';
    case 'new_follower':
      return `started following ${target}.`;
    case 'content_post_like':
      return notification.data?.format === 'clip' ? 'liked your Clip.' : 'liked your Flash post.';
    default:
      return notification.body;
  }
}

function FollowRequestActions({
  request,
  actor,
  onResolved,
  onStale,
}: {
  request: Extract<NonNullable<Notification['followRequest']>, { status: 'pending' }>;
  actor: NonNullable<Notification['actor']>;
  onResolved: () => void;
  onStale: () => void;
}) {
  const { colors } = useTheme();
  const decision = useFollowRequestAction(request.target);
  const busy = useRef(false);

  async function respond(action: 'accept' | 'reject') {
    if (busy.current) return;
    busy.current = true;
    try {
      await decision.mutateAsync({ action, follower: { id: actor.id, type: actor.type }, requestId: request.id });
      onResolved();
    } catch (error) {
      onStale();
      if ((error as { status?: number }).status === 404) {
        Alert.alert('Request no longer pending', 'This request may have been resolved elsewhere.');
      } else {
        Alert.alert('Could not update the request', 'Try again.');
      }
    } finally {
      busy.current = false;
    }
  }

  const isPending = decision.isPending;
  return (
    <View style={styles.actions}>
      <PressableScale
        accessibilityLabel={`Confirm follow request from ${actor.displayName}`}
        accessibilityState={{ disabled: isPending }}
        disabled={isPending}
        onPress={() => void respond('accept')}
        style={[styles.button, { backgroundColor: colors.primary }]}>
        <Text style={[styles.buttonText, styles.onPrimary]}>Confirm</Text>
      </PressableScale>
      <PressableScale
        accessibilityLabel={`Decline follow request from ${actor.displayName}`}
        accessibilityState={{ disabled: isPending }}
        disabled={isPending}
        onPress={() => void respond('reject')}
        style={[styles.button, { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong }]}>
        <Text style={[styles.buttonText, { color: colors.textSecondary }]}>Decline</Text>
      </PressableScale>
      {isPending ? <ActivityIndicator color={colors.primary} /> : null}
    </View>
  );
}

function NotificationRow({
  item,
  onPress,
  onActorPress,
  onResolved,
  onStale,
  onMessage,
  chatBusy,
  openingChat,
}: {
  item: Notification;
  onPress: () => void;
  onActorPress: () => void;
  onResolved: () => void;
  onStale: () => void;
  onMessage: () => void;
  chatBusy: boolean;
  openingChat: boolean;
}) {
  const { colors } = useTheme();
  const [failedPreview, setFailedPreview] = useState<string | null>(null);
  const unread = !item.readAt;
  const actor = item.actor;
  const icon = notificationIcon(item.type);
  const canNavigate = (item.actor !== null || item.type === 'content_post_like' || item.type === 'social_comment') &&
    Boolean(routeForNotification({ ...item.data, type: item.type }));
  const preview = item.contentPreviewUrl && item.contentPreviewUrl !== failedPreview
    ? item.contentPreviewUrl : null;
  const body = actor ? notificationCopy(item) : item.body;
  const time = notificationTime(item.createdAt);
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: unread ? colors.borderStrong : colors.borderSoft },
      ]}>
      <View style={styles.summary}>
        {actor ? (
          <PressableScale
            onPress={onActorPress}
            style={styles.avatarTouch}
            accessibilityLabel={`Open ${actor.displayName}'s profile`}>
            <ProfileAvatar name={actor.displayName} uri={actor.avatarUrl} size={44} business={actor.type === 'business'} plain />
            <View style={[styles.avatarBadge, {
              backgroundColor: icon === 'heart' ? colors.like : colors.primary,
              borderColor: colors.surface,
            }]}>
              <AppIcon name={icon} size={11} color="#fff" fill={icon === 'heart' ? '#fff' : undefined} strokeWidth={2} />
            </View>
          </PressableScale>
        ) : (
          <View style={[styles.fallback, { backgroundColor: colors.surfaceMuted }]}>
            <AppIcon name={icon} size={22} color={colors.textSecondary} />
          </View>
        )}
        <PressableScale
          onPress={onPress}
          accessibilityRole={canNavigate || unread ? 'button' : 'text'}
          accessibilityLabel={`${unread ? 'Unread. ' : ''}${actor?.displayName ?? item.title} ${body} ${time}`}
          style={styles.summaryBody}>
          <View style={styles.copy}>
            {actor ? (
              <Text style={[styles.bodyText, { color: colors.textPrimary }]}>
                <Text style={styles.bold}>{actor.displayName}</Text>{' '}{body}
              </Text>
            ) : (
              <>
                <Text style={[styles.bodyText, styles.bold, { color: colors.textPrimary }]}>{item.title}</Text>
                <Text style={[styles.bodyText, { color: colors.textSecondary }]}>{body}</Text>
              </>
            )}
            <Text style={[styles.timestamp, { color: colors.textSecondary }]}>
              {time}{item.followRequest?.status === 'accepted' ? '  ·  Confirmed' : ''}
            </Text>
          </View>
          {unread ? <View style={[styles.unreadDot, { backgroundColor: colors.primary }]} /> : null}
          {canNavigate && preview ? (
            <Image
              source={{ uri: preview }}
              style={[styles.contentPreview, { backgroundColor: colors.surfaceMuted }]}
              resizeMode="cover"
              accessible={false}
              onError={() => setFailedPreview(preview)}
            />
          ) : canNavigate ? <AppIcon name="chevron-right" size={16} color={colors.textTertiary} /> : null}
        </PressableScale>
      </View>
      {actor && item.followRequest?.status === 'pending' ? (
        <FollowRequestActions actor={actor} request={item.followRequest} onResolved={onResolved} onStale={onStale} />
      ) : null}
      {actor && item.messagingViewer ? (
        <View style={styles.actions}>
          <PressableScale
            disabled={chatBusy}
            accessibilityState={{ disabled: chatBusy }}
            accessibilityLabel={`Message ${actor.displayName}`}
            onPress={onMessage}
            style={[styles.button, styles.messageButton, { backgroundColor: colors.surfaceMuted }]}>
            {openingChat ? <ActivityIndicator color={colors.primary} /> : (
              <>
                <AppIcon name="message-circle" size={16} color={colors.textPrimary} />
                <Text style={[styles.buttonText, { color: colors.textPrimary }]}>Message</Text>
              </>
            )}
          </PressableScale>
        </View>
      ) : null}
    </View>
  );
}

export function KnockNotificationsList() {
  const { colors } = useTheme();
  const {
    data, isLoading, error, refetch, isRefetching, hasNextPage, fetchNextPage,
    isFetchingNextPage, isFetchNextPageError,
  } = useNotifications();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const navigation = useNavigation<any>();
  const chatPending = useRef(false);
  const [openingChatId, setOpeningChatId] = useState<string | null>(null);
  const canFetch = isApiEnabled && Boolean(readStoredSession()?.token);
  const unreadCount = data?.pages[0]?.unreadCount ?? 0;

  useFocusEffect(useCallback(() => {
    if (canFetch) void refetch();
  }, [canFetch, refetch]));

  const markItemRead = (item: Notification) => {
    // Chat reads are acknowledged by the thread for the exact messages it displays.
    if (!item.readAt && item.type !== 'new_message' && item.type !== 'social_comment') markRead.mutate(item.id);
  };
  const handleRowPress = (item: Notification) => {
    markItemRead(item);
    if (item.actor === null && item.type !== 'content_post_like' && item.type !== 'social_comment') return;
    if (item.actor && (item.type === 'new_follower' || item.type === 'follow_accepted')) {
      navigateToProfile(navigation, item.actor);
      return;
    }
    const route = routeForNotification({ ...item.data, type: item.type });
    if (route) navigation.navigate(route.screen, route.params);
  };
  const handleActorPress = (item: Notification) => {
    if (!item.actor) return;
    markItemRead(item);
    navigateToProfile(navigation, item.actor);
  };
  const handleMessage = async (item: Notification) => {
    if (!item.actor || !item.messagingViewer || chatPending.current) return;
    chatPending.current = true;
    setOpeningChatId(item.id);
    try {
      const { channelId, profile } = await createOrGetChannel({ id: item.actor.id, type: item.actor.type }, item.messagingViewer);
      if (navigation.isFocused()) {
        markItemRead(item);
        navigation.navigate('Thread', { conversationId: channelId, channelId, profile });
      }
    } catch (error) {
      void refetch();
      if (navigation.isFocused()) Alert.alert('Could not open chat', error instanceof Error ? error.message : 'Try again.');
    } finally {
      chatPending.current = false;
      setOpeningChatId(null);
    }
  };
  const openPreferences = () => {
    void openNotificationSettings().catch(() => Alert.alert('Could not open notification settings'));
  };

  if (!canFetch || isLoading) {
    return (
      <View style={styles.center}>
        {isLoading && canFetch ? <ActivityIndicator size="large" color={colors.primary} /> : (
          <>
            <AppIcon name="bell-off" size={36} color={colors.textSecondary} />
            <Text style={[styles.statusText, { color: colors.textSecondary }]}>
              {isApiEnabled ? 'Sign in to view notifications' : 'Connect to the Knock API to view notifications'}
            </Text>
          </>
        )}
      </View>
    );
  }

  return (
    <SectionList
      testID="notification-inbox"
      style={styles.list}
      contentContainerStyle={styles.listContent}
      stickySectionHeadersEnabled={false}
      sections={notificationSections(data?.pages ?? [])}
      keyExtractor={item => item.id}
      refreshing={isRefetching}
      onRefresh={() => void refetch()}
      ListHeaderComponent={
        <>
          <View style={[styles.toolbar, { borderColor: colors.borderSoft, backgroundColor: colors.surface }]}>
            <Text style={[styles.unreadLabel, { color: colors.textSecondary }]}>
              {unreadCount ? `${unreadCount} unread` : data ? 'You’re all caught up' : 'Activity'}
            </Text>
            {unreadCount > 0 ? (
              <PressableScale
                disabled={markAll.isPending}
                accessibilityState={{ disabled: markAll.isPending }}
                accessibilityLabel="Mark all notifications as read"
                onPress={() => markAll.mutate()}
                style={styles.markAll}>
                <Text style={[styles.buttonText, { color: colors.textPrimary }]}>{markAll.isPending ? 'Marking as read…' : 'Mark all as read'}</Text>
              </PressableScale>
            ) : null}
            <PressableScale
              accessibilityLabel="Notification settings"
              onPress={openPreferences}
              style={[styles.preferences, { backgroundColor: colors.surfaceMuted }]}>
              <AppIcon name="settings" size={20} color={colors.textPrimary} />
            </PressableScale>
          </View>
          {markAll.isError ? (
            <Text accessibilityLiveRegion="polite" style={[styles.statusText, { color: colors.textSecondary }]}>
              Could not mark notifications as read. Try again.
            </Text>
          ) : null}
        </>
      }
      ListEmptyComponent={
        <View style={styles.center}>
          <AppIcon name={error ? 'bell-off' : 'bell'} size={36} color={colors.textSecondary} />
          <Text style={[styles.statusText, { color: colors.textSecondary }]}>
            {error ? 'Failed to load notifications' : 'No notifications yet'}
          </Text>
          {error ? (
            <PressableScale style={styles.button} onPress={() => void refetch()}>
              <Text style={[styles.buttonText, { color: colors.textPrimary }]}>Retry</Text>
            </PressableScale>
          ) : null}
        </View>
      }
      renderSectionHeader={({ section }) => (
        <Text accessibilityRole="header" style={[styles.sectionHeading, { color: colors.textPrimary }]}>
          {section.title}
        </Text>
      )}
      renderItem={({ item }) => (
        <NotificationRow
          item={item}
          onPress={() => handleRowPress(item)}
          onActorPress={() => handleActorPress(item)}
          onResolved={() => markItemRead(item)}
          onStale={() => void refetch()}
          onMessage={() => void handleMessage(item)}
          openingChat={openingChatId === item.id}
          chatBusy={openingChatId !== null}
        />
      )}
      ListFooterComponent={hasNextPage ? (
        <PressableScale
          testID="load-older-notifications"
          disabled={isFetchingNextPage || isRefetching}
          onPress={() => void fetchNextPage({ cancelRefetch: false })}
          style={[styles.footerButton, { borderColor: colors.borderStrong }]}>
          {isFetchingNextPage ? <ActivityIndicator color={colors.primary} /> : (
            <>
              <Text style={[styles.buttonText, { color: colors.textPrimary }]}>
                {isFetchNextPageError ? 'Retry loading older activity' : 'Show older activity'}
              </Text>
              <AppIcon name="chevron-down" size={18} color={colors.textSecondary} />
            </>
          )}
        </PressableScale>
      ) : null}
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  listContent: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24 },
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    paddingVertical: 6,
    paddingLeft: 14,
    paddingRight: 6,
  },
  unreadLabel: { fontSize: 14, fontWeight: '600', flex: 1, minWidth: 74 },
  markAll: { justifyContent: 'center', alignItems: 'center', minHeight: 48, paddingHorizontal: 4 },
  preferences: { width: 48, height: 48, borderRadius: 16, justifyContent: 'center', alignItems: 'center' },
  sectionHeading: { marginTop: 24, marginBottom: 10, paddingLeft: 2, fontSize: 18, fontWeight: '800' },
  card: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  summary: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  avatarTouch: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: 0,
    borderRadius: 9,
    borderWidth: 1,
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallback: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  summaryBody: { flex: 1, minHeight: 48, flexDirection: 'row', gap: 7, alignItems: 'center' },
  copy: { flex: 1, gap: 3 },
  bodyText: { fontSize: 15, lineHeight: 20 },
  bold: { fontWeight: '700' },
  timestamp: { fontSize: 12, lineHeight: 17 },
  contentPreview: { width: 42, height: 48, borderRadius: 10 },
  unreadDot: { width: 7, height: 7, borderRadius: 4 },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    marginLeft: 58,
  },
  button: { minHeight: 48, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: 13 },
  messageButton: { flexDirection: 'row', gap: 8, minWidth: 108 },
  buttonText: { fontSize: 14, fontWeight: '700', textAlign: 'center' },
  onPrimary: { color: '#fff' },
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 48, paddingHorizontal: 12 },
  statusText: { fontSize: 15, textAlign: 'center' },
  footerButton: {
    minHeight: 48,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 12,
  },
});
