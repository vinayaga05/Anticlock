import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import type {
  GroupMessageReactionSummary,
  GroupMessageReactionType,
  GroupProfileRef,
} from '@anticlock/contracts';
import { subscribeLiveContent } from '@/shared/realtime/contentStream';
import { groupChatClient } from './groupChatClient';

const POLL_MS = 15_000;
const MAX_MESSAGES_PER_READ = 100;
const EMPTY: GroupMessageReactionSummary = { counts: {}, viewerReaction: null };
const NO_REACTIONS: Record<string, GroupMessageReactionSummary> = {};
type Choice = GroupMessageReactionSummary['viewerReaction'];

type MessageState = {
  confirmed: GroupMessageReactionSummary;
  pending?: { desired: Choice };
  change: number;
};
type Session = {
  groupId: string;
  viewer: GroupProfileRef | null;
  joinedSequence?: number;
  alive: boolean;
  messages: Map<string, MessageState>;
  change: number;
  error: unknown;
};

function previewReaction(
  confirmed: GroupMessageReactionSummary,
  desired: Choice,
): GroupMessageReactionSummary {
  if (confirmed.viewerReaction === desired) return confirmed;
  const counts = { ...confirmed.counts };
  const previous = confirmed.viewerReaction;
  if (previous) {
    const count = (counts[previous] ?? 0) - 1;
    if (count > 0) counts[previous] = count;
    else delete counts[previous];
  }
  if (desired) counts[desired] = (counts[desired] ?? 0) + 1;
  return { counts, viewerReaction: desired };
}

/** Reaction polling is separate from incremental history, which only fetches new messages. */
export function useGroupMessageReactions(
  groupId: string,
  viewer: GroupProfileRef | null,
  visibleMessageIds: readonly string[],
  enabled = true,
  joinedSequence?: number,
) {
  const viewerId = viewer?.id;
  const viewerType = viewer?.type;
  const scope = useMemo<Session>(
    () => ({
      groupId,
      joinedSequence,
      viewer:
        viewerId && viewerType ? { id: viewerId, type: viewerType } : null,
      alive: false,
      messages: new Map(),
      change: 0,
      error: null,
    }),
    [groupId, joinedSequence, viewerId, viewerType],
  );
  const [snapshot, setSnapshot] = useState<{
    scope: Session;
    reactions: Record<string, GroupMessageReactionSummary>;
    error: unknown;
  }>();
  const idsKey = [...new Set(visibleMessageIds)]
    .slice(0, MAX_MESSAGES_PER_READ)
    .sort()
    .join(',');
  const publish = useCallback(() => {
    if (!scope.alive) return;
    setSnapshot({
      scope,
      error: scope.error,
      reactions: Object.fromEntries(
        [...scope.messages].map(([id, state]) => [
          id,
          state.pending
            ? previewReaction(state.confirmed, state.pending.desired)
            : state.confirmed,
        ]),
      ),
    });
  }, [scope]);

  useLayoutEffect(() => {
    scope.alive = true;
    return () => {
      scope.alive = false;
    };
  }, [scope]);

  useEffect(() => {
    const identity = scope.viewer;
    if (!enabled || !identity || !idsKey) return;
    const ids = idsKey.split(',');
    const visible = new Set(ids);
    let disposed = false;
    let request: AbortController | undefined;
    let refreshAgain = false;
    for (const [id, state] of scope.messages) {
      if (!visible.has(id) && !state.pending) scope.messages.delete(id);
    }
    publish();

    const refresh = async () => {
      if (disposed || !scope.alive) return;
      if (request) {
        refreshAgain = true;
        return;
      }
      request = new AbortController();
      const change = scope.change;
      const pending = new Set(
        ids.filter(id => scope.messages.get(id)?.pending),
      );
      try {
        const { reactions } = await groupChatClient.reactionsForMessages(
          scope.groupId,
          identity,
          ids,
          request.signal,
        );
        if (disposed || !scope.alive) return;
        for (const id of ids) {
          const state = scope.messages.get(id);
          // A GET that overlaps a local write must not replace its response.
          if (
            pending.has(id) ||
            state?.pending ||
            (state && state.change > change)
          )
            continue;
          if (reactions[id])
            scope.messages.set(id, { confirmed: reactions[id], change });
          else scope.messages.delete(id);
        }
        publish();
      } catch {
        // The thread reports access and connection errors. Keep last known
        // reactions during transient failures and retry at the next refresh.
      } finally {
        request = undefined;
        if (refreshAgain) {
          refreshAgain = false;
          refresh();
        }
      }
    };

    refresh();
    const timer = setInterval(refresh, POLL_MS);
    const unsubscribe = subscribeLiveContent(event => {
      if (
        event.type === 'resync' ||
        (event.type === 'group.changed' &&
          event.groupProfile.id === identity.id &&
          event.groupProfile.type === identity.type)
      )
        refresh();
    });
    return () => {
      disposed = true;
      clearInterval(timer);
      request?.abort();
      unsubscribe();
    };
  }, [enabled, idsKey, publish, scope]);

  const toggleReaction = useCallback(
    async (
      messageId: string,
      type: GroupMessageReactionType,
      initial?: GroupMessageReactionSummary,
    ) => {
      const identity = scope.viewer;
      if (!enabled || !identity || !scope.alive) return;
      scope.error = null;
      const message: MessageState = scope.messages.get(messageId) ?? {
        confirmed: initial ?? EMPTY,
        change: 0,
      };
      const current = message.pending
        ? message.pending.desired
        : message.confirmed.viewerReaction;
      const desired = current === type ? null : type;
      message.change = ++scope.change;
      scope.messages.set(messageId, message);

      if (message.pending) {
        message.pending.desired = desired;
        publish();
        return;
      }
      const pending = { desired };
      message.pending = pending;
      publish();
      while (scope.alive) {
        const sent = pending.desired;
        try {
          const { reaction } = await groupChatClient.setReaction(
            scope.groupId,
            messageId,
            identity,
            sent,
          );
          if (!scope.alive) return;
          message.confirmed = reaction;
        } catch (cause) {
          if (!scope.alive) return;
          if (pending.desired !== sent) continue;
          scope.error = cause;
        }
        if (pending.desired === sent) break;
      }
      delete message.pending;
      publish();
    },
    [enabled, publish, scope],
  );

  const clearError = useCallback(() => {
    scope.error = null;
    publish();
  }, [publish, scope]);

  const current = enabled && snapshot?.scope === scope ? snapshot : undefined;
  return {
    reactionsById: current?.reactions ?? NO_REACTIONS,
    error: current?.error ?? null,
    toggleReaction,
    clearError,
  };
}
