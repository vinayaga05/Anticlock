import { useSyncExternalStore } from 'react';
import { storage } from '@/shared/services/storage';

export const conversationAccents = {
  Cobalt: '#0047AB',
  Violet: '#6941C6',
  Teal: '#08766C',
} as const;

export type ConversationPreferences = {
  alias?: string;
  favorite?: boolean;
  list?: string;
  theme?: keyof typeof conversationAccents;
};

type PreferencesByChat = Record<string, ConversationPreferences>;
const empty: PreferencesByChat = {};
const listeners = new Set<() => void>();
const snapshots = new Map<string, { raw?: string; value: PreferencesByChat }>();
const storageKey = (userId: string) => `knock:conversation-preferences:v1:${userId}`;

function readPreferences(userId?: string): PreferencesByChat {
  if (!userId) return empty;
  const raw = storage.getString(storageKey(userId));
  const previous = snapshots.get(userId);
  if (previous && raw === previous.raw) return previous.value;
  let value = empty;
  try {
    if (raw) value = JSON.parse(raw) ?? empty;
  } catch {
    // Start with defaults if the stored preferences cannot be read.
  }
  snapshots.set(userId, { raw, value });
  return value;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useConversationPreferences(userId?: string) {
  return useSyncExternalStore(subscribe, () => readPreferences(userId));
}

export function updateConversationPreferences(
  userId: string,
  channelId: string,
  update: Partial<ConversationPreferences>,
) {
  const previous = readPreferences(userId);
  storage.set(storageKey(userId), JSON.stringify({
    ...previous,
    [channelId]: { ...previous[channelId], ...update },
  }));
  listeners.forEach(listener => listener());
}
