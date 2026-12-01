import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import NetInfo from '@react-native-community/netinfo';
import type { GroupMessage, GroupSummary } from '@anticlock/contracts';
import { subscribeLiveContent } from '@/shared/realtime/contentStream';
import {
  groupAccessUnavailable,
  groupChatClient,
  profileKey,
  type GroupViewer,
} from './groupChatClient';

type Snapshot = {
  group: GroupSummary;
  messages: GroupMessage[];
  hasOlder: boolean;
};

export function mergeGroupMessages(
  previous: GroupMessage[],
  next: GroupMessage[],
) {
  const bySequence = new Map(
    previous.map(message => [message.sequence, message]),
  );
  for (const message of next) bySequence.set(message.sequence, message);
  return [...bySequence.values()].sort((a, b) => a.sequence - b.sequence);
}

function useGroupScreenOnline() {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(
    AppState.currentState === 'active',
  );
  const [connected, setConnected] = useState(true);
  useEffect(() => {
    const app = AppState.addEventListener('change', state =>
      setForeground(state === 'active'),
    );
    const network = NetInfo.addEventListener(state =>
      setConnected(
        state.isConnected !== false && state.isInternetReachable !== false,
      ),
    );
    return () => {
      app.remove();
      network();
    };
  }, []);
  return { visible: focused && foreground && connected, connected };
}

/** Each access interval owns its history and pending requests. No chat history lives in the global query cache. */
export function useGroupConversation(
  id: string,
  viewer: GroupViewer,
  withMessages = true,
) {
  const { visible, connected } = useGroupScreenOnline();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const current = useRef<Snapshot | null>(null);
  const controller = useRef<AbortController | null>(null);
  const synchronizing = useRef(false);
  const refreshAgain = useRef(false);
  const paging = useRef<AbortController | null>(null);
  const revoked = useRef(false);
  const isVisible = useRef(visible);
  const [verified, setVerified] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  isVisible.current = visible;

  const update = useCallback((next: Snapshot | null) => {
    current.current = next;
    setSnapshot(next);
  }, []);

  const revoke = useCallback(() => {
    revoked.current = true;
    controller.current?.abort();
    paging.current?.abort();
    update(null);
    setVerified(false);
    setUnavailable(true);
  }, [update]);

  const refresh = useCallback(async () => {
    if (!isVisible.current || revoked.current) return;
    if (synchronizing.current) {
      refreshAgain.current = true;
      return;
    }
    synchronizing.current = true;
    const request = new AbortController();
    controller.current = request;
    const valid = () =>
      !request.signal.aborted && !revoked.current && isVisible.current;
    try {
      const { group } = await groupChatClient.details(
        id,
        viewer,
        request.signal,
      );
      if (!valid()) return;
      const previous = current.current;
      const sameInterval =
        previous?.group.joinedSequence === group.joinedSequence;
      if (previous && !sameInterval) {
        // A user may leave and rejoin while this device is disconnected.
        paging.current?.abort();
        setVerified(false);
        update(null);
      }
      if (withMessages) {
        let page = await groupChatClient.history(id, viewer, {
          after: sameInterval
            ? previous.messages.at(-1)?.sequence ?? group.joinedSequence - 1
            : undefined,
          signal: request.signal,
        });
        if (!valid()) return;
        const hasOlder = sameInterval ? previous.hasOlder : page.hasMore;
        const received: GroupMessage[] = [];
        while (page.joinedSequence === group.joinedSequence) {
          received.push(...page.messages);
          const sequence = page.messages.at(-1)?.sequence;
          if (!sameInterval || !page.hasMore || sequence === undefined) break;
          page = await groupChatClient.history(id, viewer, {
            after: sequence,
            signal: request.signal,
          });
          if (!valid()) return;
        }
        if (page.joinedSequence !== group.joinedSequence) {
          setVerified(false);
          update(null);
          refreshAgain.current = true;
          return;
        }
        const latest = current.current;
        update({
          group,
          messages: mergeGroupMessages(
            sameInterval && latest ? latest.messages : [],
            received,
          ),
          hasOlder: sameInterval && latest ? latest.hasOlder : hasOlder,
        });
      } else {
        update({ group, messages: [], hasOlder: false });
      }
      setError(null);
      setVerified(true);
    } catch (cause) {
      if (!valid()) return;
      if (groupAccessUnavailable(cause)) revoke();
      else setError(cause);
    } finally {
      synchronizing.current = false;
      if (refreshAgain.current) {
        refreshAgain.current = false;
        void refresh();
      }
    }
  }, [id, revoke, update, viewer, withMessages]);

  useEffect(() => {
    if (!visible) {
      setVerified(false);
      return;
    }
    void refresh();
    // Explicit notification viewers can differ from the active profile used by
    // the shared stream. Periodic revalidation also covers delayed events.
    const timer = setInterval(() => void refresh(), 15_000);
    return () => {
      clearInterval(timer);
      controller.current?.abort();
      paging.current?.abort();
    };
  }, [refresh, visible]);

  useEffect(
    () =>
      subscribeLiveContent(event => {
        if (event.type === 'resync') {
          setVerified(false);
          void refresh();
        }
        if (
          event.type !== 'group.changed' ||
          profileKey(event.groupProfile) !== profileKey(viewer)
        )
          return;
        if (event.revokedGroupId === id) {
          controller.current?.abort();
          paging.current?.abort();
          setVerified(false);
          update(null);
        }
        void refresh();
      }),
    [id, refresh, update, viewer],
  );

  const loadOlder = useCallback(async () => {
    const previous = current.current;
    const before = previous?.messages[0]?.sequence;
    if (
      !isVisible.current ||
      revoked.current ||
      paging.current ||
      !previous?.hasOlder ||
      before === undefined
    )
      return;
    const request = new AbortController();
    paging.current = request;
    setLoadingMore(true);
    try {
      const page = await groupChatClient.history(id, viewer, {
        before,
        signal: request.signal,
      });
      const latest = current.current;
      if (
        request.signal.aborted ||
        revoked.current ||
        !isVisible.current ||
        !latest
      )
        return;
      if (page.joinedSequence !== latest.group.joinedSequence) {
        setVerified(false);
        update(null);
        void refresh();
        return;
      }
      update({
        ...latest,
        messages: mergeGroupMessages(latest.messages, page.messages),
        hasOlder: page.hasMore,
      });
      setError(null);
    } catch (cause) {
      if (request.signal.aborted) return;
      if (groupAccessUnavailable(cause)) revoke();
      else setError(cause);
    } finally {
      if (paging.current === request) {
        paging.current = null;
        setLoadingMore(false);
      }
    }
  }, [id, refresh, revoke, update, viewer]);

  // Confirm via the catch-up endpoint so a response for an old interval can
  // never repopulate a thread after membership has changed.
  const handleWriteError = useCallback(
    (cause: unknown) => {
      if (groupAccessUnavailable(cause)) revoke();
    },
    [revoke],
  );

  return {
    snapshot: visible && verified && !unavailable ? snapshot : null,
    retainedGroup: unavailable ? null : snapshot?.group ?? null,
    unavailable,
    connected,
    error,
    refresh,
    loadOlder,
    loadingMore,
    handleWriteError,
  };
}
