import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import type { Channel, LocalMessage, MarkReadOptions } from 'stream-chat';
import { apiRequest, getApiToken } from '@/shared/api/client';

type UnreadState = { last_read: Date; last_read_message_id?: string; unread_messages: number };

export function useConversationReadReceipt(channel: Channel | null, conversationOpen = true) {
  const focused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const queryClient = useQueryClient();
  const visible = focused && appActive && conversationOpen;
  const current = useRef({ channel, visible });
  current.current = { channel, visible };
  const inFlight = useRef(new Set<string>());
  const queued = useRef(new Map<string, { messages: LocalMessage[]; updateUnread?: (state: UnreadState) => void }>());
  const acknowledged = useRef(new Set<string>());
  useEffect(() => { acknowledged.current.clear(); }, [channel]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  const markRead = useCallback((target: Channel, updateUnread?: (state: UnreadState) => void, snapshot?: LocalMessage[]) => {
    if (!current.current.visible || current.current.channel !== target || !target.id) return;
    const cid = target.cid;
    const sessionToken = getApiToken();
    if (!sessionToken) return;
    const sameSession = () => getApiToken() === sessionToken;
    const messages = snapshot ?? target.state.messages.filter(message => message.id && message.status !== 'sending' && message.status !== 'failed');
    if (inFlight.current.has(cid)) { queued.current.set(cid, { messages, updateUnread }); return; }
    const latest = messages.at(-1);
    if (!latest?.id) return;
    // The installed SDK forwards options unchanged but predates message_id in its
    // types. Stream supports this cursor; newer arrivals must remain unread.
    const cursor = { message_id: latest.id } as MarkReadOptions;
    const ids = messages.filter(message => message.user?.id !== target.getClient().userID && message.type === 'regular')
      .map(message => message.id).filter(id => !acknowledged.current.has(`${cid}:${id}`));
    inFlight.current.add(cid);
    void (async () => {
      try {
        const response = await target.markRead(cursor);
        if (!response || !sameSession()) return;
        for (let offset = 0; offset < ids.length; offset += 100) {
          if (!sameSession()) return;
          const batch = ids.slice(offset, offset + 100);
          await apiRequest('/v1/notifications/messages/read', { method: 'POST', body: JSON.stringify({ channelId: target.id, messageIds: batch }) });
          if (!sameSession()) return;
          batch.forEach(id => acknowledged.current.add(`${cid}:${id}`));
        }
        if (sameSession() && current.current.visible && current.current.channel === target) {
          updateUnread?.({ last_read: new Date(latest.created_at ?? 0), last_read_message_id: latest.id, unread_messages: target.countUnread() });
        }
        if (sameSession()) void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      } catch {
        // Retain unread records. The next SDK read/foreground entry retries.
      } finally {
        inFlight.current.delete(cid);
        const next = queued.current.get(cid);
        queued.current.delete(cid);
        if (next && sameSession() && current.current.visible && current.current.channel === target) markRead(target, next.updateUnread, next.messages);
      }
    })();
  }, [queryClient]);
  // Also retry app notifications after a prior Stream read succeeded but its
  // API acknowledgement failed; Stream then legitimately has no unread mount event.
  useEffect(() => { if (visible && channel) markRead(channel); }, [visible, channel, markRead]);
  return { visible, markRead };
}
