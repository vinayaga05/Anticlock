import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import type { GroupProfile, GroupProfileRef } from '@anticlock/contracts';
import type { Channel, LocalMessage, UserResponse } from 'stream-chat';
import { ApiError } from '@/shared/api/client';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { palette } from '@/shared/theme/colors';
import { groupChatClient } from '../groupChatClient';
import { ChatDetailsSheet } from './ChatDetailsSheet';

type Profile = Pick<GroupProfile, 'id' | 'type' | 'displayName' | 'avatarUrl'>;
type Receipt = { profile: Profile; at?: string };
type ReceiptPreview = { text: string; sentAt?: string | Date | null };
type DirectPeer = { userId: string; profile: Profile };
type ReceiptKind = 'read' | 'delivered';

function accessLost(error: unknown) {
  return error instanceof ApiError && [401, 403, 404, 410].includes(error.status);
}

function receiptLabel(value?: string | Date | null) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;
}

function MessagePreview({ preview }: { preview?: ReceiptPreview }) {
  const theme = useTheme();
  if (!preview?.text.trim()) return null;
  const sentAt = receiptLabel(preview.sentAt);
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;

  return (
    <View
      style={[
        styles.preview,
        {
          backgroundColor: theme.colors.primarySoft,
          borderStartColor: accent,
        },
      ]}
    >
      <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]} numberOfLines={4}>
        {preview.text}
      </Text>
      {sentAt && <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>{sentAt}</Text>}
    </View>
  );
}

function ReceiptSection({ kind, receipts }: { kind: ReceiptKind; receipts: Receipt[] }) {
  const theme = useTheme();
  const read = kind === 'read';
  const title = read ? 'Read by' : 'Delivered to';
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;
  const indicatorColor = read ? accent : theme.colors.textSecondary;
  const primary = { color: theme.colors.textPrimary };
  const secondary = { color: theme.colors.textSecondary };

  return (
    <View
      style={[styles.section, { borderColor: theme.colors.border, backgroundColor: theme.colors.surface }]}
    >
      <View style={styles.sectionHeading}>
        <View style={[styles.indicator, { backgroundColor: read ? theme.colors.primarySoft : theme.colors.surfaceMuted }]}>
          <AppIcon name={read ? 'eye' : 'check'} size={16} color={indicatorColor} />
        </View>
        <Text accessibilityRole="header" style={[theme.typography.bodyBold, styles.name, primary]}>
          {title}
        </Text>
      </View>
      {receipts.map(({ profile, at }) => {
        const time = receiptLabel(at);
        return (
          <View key={`${profile.type}:${profile.id}`} style={[styles.row, { borderTopColor: theme.colors.borderSoft }]}>
            <ProfileAvatar
              plain
              name={profile.displayName}
              uri={profile.avatarUrl}
              size={36}
              business={profile.type === 'business'}
            />
            <View style={styles.name}>
              <Text style={[theme.typography.body, primary]}>{profile.displayName}</Text>
              {time && <Text style={[theme.typography.caption, secondary]}>{time}</Text>}
            </View>
          </View>
        );
      })}
      {!receipts.length && (
        <Text style={[theme.typography.bodySmall, styles.empty, secondary]}>
          No read receipts yet
        </Text>
      )}
    </View>
  );
}

export function getDirectMessageReceipts(
  channel: Channel,
  message: LocalMessage,
  peer?: DirectPeer,
): { readers: Receipt[]; delivered: Receipt[] } {
  const ownUserId = channel.getClient().userID;
  const timestampMs = message.created_at ? new Date(message.created_at).getTime() : NaN;
  if (!ownUserId || message.user?.id !== ownUserId || !Number.isFinite(timestampMs) || message.deleted_at) {
    return { readers: [], delivered: [] };
  }

  const cursorCoversMessage = (cursor?: string) => {
    if (!cursor || cursor === message.id) return true;
    // An explicit cursor can lag behind its event's timestamp.
    const lastMessage = channel.state.findMessage(cursor);
    return Boolean(lastMessage?.created_at && new Date(lastMessage.created_at).getTime() >= timestampMs);
  };
  const toReceipt = (user: UserResponse, kind: ReceiptKind): Receipt | null => {
    if (user.id === ownUserId || (peer && user.id !== peer.userId)) return null;
    const state = channel.state.read[user.id];
    const privacy = state?.user.privacy_settings ?? user.privacy_settings;
    const read = kind === 'read';
    const settings = read ? privacy?.read_receipts : privacy?.delivery_receipts;
    const cursor = read ? state?.last_read_message_id : state?.last_delivered_message_id;
    if (settings?.enabled === false || !cursorCoversMessage(cursor)) return null;

    const profile = peer?.profile ?? {
      id: user.id,
      type: 'personal',
      displayName: user.name || 'Chat member',
      avatarUrl: user.image ?? null,
    };
    const time = read ? state?.last_read : state?.last_delivered_at;
    if (cursor === message.id && time && time.getTime() >= timestampMs) {
      return { profile, at: time.toISOString() };
    }
    return { profile };
  };

  const reference = { timestampMs, msgId: message.id };
  const tracker = channel.messageReceiptsTracker;
  const readers = tracker.readersForMessage(reference);
  const deliveryOnly = tracker.deliveredNotReadForMessage(reference);
  const toReceipts = (users: UserResponse[], kind: ReceiptKind) =>
    users.flatMap(user => {
      const receipt = toReceipt(user, kind);
      return receipt ? [receipt] : [];
    });

  // For a reader, the tracker can infer delivery from reading. Only show a
  // second receipt if Stream supplied evidence for this specific delivery.
  const recordedDeliveries = toReceipts(readers, 'delivered').filter(receipt => receipt.at);
  return {
    readers: toReceipts(readers, 'read'),
    delivered: [...toReceipts(deliveryOnly, 'delivered'), ...recordedDeliveries],
  };
}

export function DirectMessageInfoSheet({ channel, message, peer, preview, onClose }: {
  channel: Channel;
  message: LocalMessage;
  peer?: DirectPeer;
  preview?: ReceiptPreview;
  onClose: () => void;
}) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const read = channel.on('message.read', () => refresh(value => value + 1));
    const delivered = channel.on('message.delivered', () => refresh(value => value + 1));
    const deleted = channel.on('message.deleted', event => {
      if (event.message?.id === message.id) onClose();
    });
    // The sheet can mount after a receipt arrives during the menu transition.
    refresh(value => value + 1);
    return () => {
      read.unsubscribe();
      delivered.unsubscribe();
      deleted.unsubscribe();
    };
  }, [channel, message.id, onClose]);
  const { readers, delivered } = getDirectMessageReceipts(channel, message, peer);
  const messagePreview = preview ?? {
    text: message.text?.trim() || (message.attachments?.length ? 'Attachment' : ''),
    sentAt: message.created_at,
  };

  return (
    <ChatDetailsSheet title="Message info" onClose={onClose}>
      <MessagePreview preview={messagePreview} />
      <ReceiptSection kind="read" receipts={readers} />
      {delivered.length > 0 && <ReceiptSection kind="delivered" receipts={delivered} />}
    </ChatDetailsSheet>
  );
}

export function GroupMessageInfoSheet({ conversationId, messageId, viewer, preview, onClose }: {
  conversationId: string;
  messageId: string;
  viewer: GroupProfileRef;
  preview?: ReceiptPreview;
  onClose: () => void;
}) {
  const theme = useTheme();
  const result = useQuery({
    queryKey: ['group-message-readers', conversationId, messageId, viewer.type, viewer.id],
    queryFn: ({ signal }) => groupChatClient.messageReaders(conversationId, messageId, viewer, signal),
    gcTime: 0,
    refetchInterval: query => accessLost(query.state.error) ? false : 5000,
    retry: false,
  });
  return (
    <ChatDetailsSheet title="Message info" onClose={onClose}>
      <MessagePreview preview={accessLost(result.error) ? undefined : preview} />
      {result.isError ? (
        <View style={styles.error}>
          <Text accessibilityRole="alert" style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            Read receipts unavailable
          </Text>
          {!accessLost(result.error) && (
            <PressableScale accessibilityRole="button" onPress={() => result.refetch()} style={styles.retry}>
              <Text style={[theme.typography.bodyBold, { color: theme.mode === 'dark' ? palette.sky : theme.colors.link }]}>Try again</Text>
            </PressableScale>
          )}
        </View>
      ) : result.data ? (
        <ReceiptSection kind="read" receipts={result.data.readers.map(profile => ({ profile, at: profile.readAt ?? undefined }))} />
      ) : (
        <ActivityIndicator accessibilityLabel="Loading read receipts" color={theme.colors.primary} style={styles.loader} />
      )}
    </ChatDetailsSheet>
  );
}

const styles = StyleSheet.create({
  preview: { padding: 14, borderRadius: 12, borderStartWidth: 3, gap: 5 },
  section: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, paddingHorizontal: 14 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 10 },
  indicator: { width: 29, height: 29, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  row: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  name: { flex: 1, minWidth: 0 },
  empty: { paddingStart: 38, paddingBottom: 13 },
  error: { gap: 7 },
  retry: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  loader: { minHeight: 52 },
});
