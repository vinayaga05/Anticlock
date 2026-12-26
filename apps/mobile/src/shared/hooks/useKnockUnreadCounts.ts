import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useUnreadCount } from '@/shared/api/notificationHooks';
import { useStreamChat } from '@/shared/providers/StreamChatProvider';
import { useAuth } from '@/shared/context/AuthProvider';
import { useGroupUnread } from '@/features/messages/groupInbox';
import { useSocialInboxSummary } from '@/features/messages/socialInbox';

/** Combine direct, group and Social Inbox counts for the Knock badges. */
export function useKnockUnreadCounts() {
  const { client, isReady } = useStreamChat();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data } = useUnreadCount();
  const groupUnread = useGroupUnread();
  const { data: socialInbox } = useSocialInboxSummary();
  const [snapshot, setSnapshot] = useState<{ owner?: string; count: number }>({ count: 0 });
  useEffect(() => {
    if (!client || !isReady || client.userID !== user?.id) return;
    let active = true;
    let revision = 0;
    let fetching = false;
    let fetchAgain = false;
    const owner = client.userID;
    const fetchAuthoritativeCount = async () => {
      if (fetching) { fetchAgain = true; return; }
      fetching = true;
      const startedAtRevision = revision;
      try {
        const result = await client.getUnreadCount();
        if (active && client.userID === owner && revision === startedAtRevision) {
          setSnapshot({ owner, count: Math.max(0, result.total_unread_count) });
        }
      } catch { /* Preserve the last server count while reconnecting. */ }
      finally {
        fetching = false;
        if (active && fetchAgain) { fetchAgain = false; void fetchAuthoritativeCount(); }
      }
    };
    const refresh = (event?: { total_unread_count?: number }) => {
      if (!active || client.userID !== owner) return;
      if (typeof event?.total_unread_count === 'number') {
        revision += 1;
        setSnapshot({ owner, count: Math.max(0, event.total_unread_count) });
      } else {
        // client.user contains the connection-time count and is not updated by
        // every message/read event. Never replace a newer authoritative count.
        setSnapshot(previous => previous.owner === owner ? previous : {
          owner, count: Math.max(0, (client.user as { total_unread_count?: number } | undefined)?.total_unread_count ?? 0),
        });
        void fetchAuthoritativeCount();
      }
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    };
    refresh();
    const events = ['message.new', 'message.read', 'notification.message_new', 'notification.mark_read', 'notification.mark_unread', 'notification.removed_from_channel', 'connection.recovered'] as const;
    const listeners = events.map(type => client.on(type, refresh));
    const appState = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { active = false; listeners.forEach(listener => listener.unsubscribe()); appState.remove(); };
  }, [client, isReady, queryClient, user?.id]);
  const direct = client && isReady && client.userID === user?.id && snapshot.owner === client.userID ? snapshot.count : data?.messageUnreadCount ?? 0;
  const messages = direct + groupUnread + (socialInbox?.unreadCount ?? 0);
  const activity = data?.activityUnreadCount ?? Math.max(0, (data?.unreadCount ?? 0) - (data?.messageUnreadCount ?? 0));
  return { messages, activity, total: messages + activity, notifications: data?.unreadCount ?? 0 };
}
