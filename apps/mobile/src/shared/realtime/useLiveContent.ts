import { reconcileRelationshipChange } from '@/shared/api/relationshipCache';
import { evictSavedClipFromCaches } from '@/shared/api/clipCacheEviction';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { GroupInbox } from '@anticlock/contracts';
import { groupChatKeys } from '@/features/messages/groupInbox';
import { reconcileSocialState, revalidateSocialState } from '@/shared/api/profileFollows';
import { apiRequest } from '@/shared/api/client';
import {
  isPublishedContentClipFeedItem,
  mapApiContentClipToItem,
} from '@/shared/api/hooks';
import { contentQueryKeys } from '@/shared/publishing/contentQueryKeys';
import type { PublisherProfileType } from '@/shared/publishing/publisherSelection';
import type { ReelItem } from '@/shared/types';
import {
  setLiveViewerProfile,
  startLiveContent,
  subscribeLiveContent,
  type LiveContentEvent,
} from './contentStream';
import {
  insertClipsAtTop,
  newestPublishedAt,
  queuePendingClips,
  removeClipFromPages,
  withoutPending,
  type ClipFeedData,
} from './liveClipMerge';

const CLIP_FEED_KEY = ['reels', 'feed'] as const;

function profileTypeOf(value: string): PublisherProfileType | null {
  return value === 'personal' || value === 'business' ? value : null;
}

/** Live item from the stream as a feed clip, or null if not playable. */
export function liveClipItem(raw: unknown): ReelItem | null {
  return isPublishedContentClipFeedItem(raw) ? mapApiContentClipToItem(raw) : null;
}

async function dropRemovedClip(queryClient: QueryClient, id: string) {
  void evictSavedClipFromCaches(queryClient, id).catch(() => undefined);
  queryClient.setQueriesData<ClipFeedData>({ queryKey: CLIP_FEED_KEY }, data =>
    data && Array.isArray(data.pages) ? removeClipFromPages(data, id) : data,
  );
  queryClient.setQueriesData<ReelItem[]>({ queryKey: ['reels', 'profile'] }, data =>
    Array.isArray(data) ? data.filter(item => item.id !== id) : data,
  );
  const discovery = {
    queryKey: ['content', 'posts'],
    predicate: (query: { queryKey: readonly unknown[] }) => query.queryKey[3] === 'discovery',
  };
  // Abort an older search response before evicting its deleted thumbnail.
  await queryClient.cancelQueries(discovery);
  queryClient.setQueriesData<{ pages: Array<{ items: Array<{ id: string }> }> }>(discovery, data => {
    if (!data) return data;
    let changed = false;
    const pages = data.pages.map(page => {
      const items = page.items.filter(item => item.id !== id);
      if (items.length === page.items.length) return page;
      changed = true;
      return { ...page, items };
    });
    return changed ? { ...data, pages } : data;
  });
}

/**
 * App-wide live sync, mounted once for a signed-in session: keeps the
 * stream open and refreshes profile grids, counts and the author's own
 * lists whenever content is published or removed. Feed insertion is left
 * to the Clips screen so the playing video is never replaced.
 */
export function useLiveContentSync(
  enabled: boolean,
  viewerProfile?: { id: string; type: PublisherProfileType },
) {
  const queryClient = useQueryClient();
  const viewerType = viewerProfile?.type;
  const viewerId = viewerProfile?.id;

  useEffect(() => {
    setLiveViewerProfile(
      viewerType && viewerId ? { type: viewerType, id: viewerId } : undefined,
    );
  }, [viewerId, viewerType]);

  useEffect(() => {
    if (!enabled) return;
    const stop = startLiveContent();
    const unsubscribe = subscribeLiveContent(event => {
      if (event.type === 'social-inbox.changed') {
        void queryClient.invalidateQueries({ queryKey: ['social-inbox'] }, { cancelRefetch: false }).catch(() => undefined);
        return;
      }
      if (event.type === 'group.changed') {
        const { groupProfile, revokedGroupId } = event;
        if (revokedGroupId) {
          const queryKey = groupChatKeys.inbox(groupProfile);
          void queryClient.cancelQueries({ queryKey, exact: true }, { revert: false }).catch(() => undefined);
          queryClient.setQueryData<GroupInbox>(queryKey, inbox => inbox && {
            ...inbox,
            groups: inbox.groups.filter(group => group.id !== revokedGroupId),
            requests: inbox.requests.filter(request => request.groupId !== revokedGroupId),
          });
        }
        void queryClient.invalidateQueries({ queryKey: groupChatKeys.profile(groupProfile) }).catch(() => undefined);
        return;
      }
      if (event.type === 'social.changed' && event.relationshipChange) {
        const change = event.relationshipChange;
        void reconcileRelationshipChange(queryClient, change).catch(() => undefined);
        return;
      }
      if (event.type === 'resync') {
        void revalidateSocialState(queryClient).catch(() => undefined);
        void queryClient.invalidateQueries({ queryKey: ['group-chat'] }, { cancelRefetch: false }).catch(() => undefined);
        void queryClient.invalidateQueries({ queryKey: ['social-inbox'] }, { cancelRefetch: false }).catch(() => undefined);
        return;
      }
      if (event.type === 'social.changed') {
        void reconcileSocialState(queryClient).catch(() => undefined);
        return;
      }
      if (event.type === 'post.removed') {
        // Removal events carry no publisher; refresh profile surfaces broadly.
        dropRemovedClip(queryClient, event.id)
          .then(() => queryClient.invalidateQueries({ queryKey: contentQueryKeys.all }))
          .catch(() => undefined);
      }
      if (event.type === 'post.published') {
        void queryClient.invalidateQueries({
          queryKey: ['content', 'posts'],
          predicate: query => query.queryKey[3] === 'discovery',
        }).catch(() => undefined);
      }
      const type = profileTypeOf(event.publisherProfileType);
      if (type && event.publisherProfileId) {
        queryClient
          .invalidateQueries({
            queryKey: contentQueryKeys.profile(type, event.publisherProfileId),
          })
          .catch(() => undefined);
      }
      queryClient
        .invalidateQueries({ queryKey: contentQueryKeys.mine })
        .catch(() => undefined);
      queryClient
        .invalidateQueries({ queryKey: ['reels', 'profile'] })
        .catch(() => undefined);
    });
    return () => {
      unsubscribe();
      stop();
    };
  }, [enabled, queryClient, viewerId, viewerType]);
}

/**
 * Clips feed: live arrivals wait behind a pill instead of shifting the
 * feed; `showPending` puts them at the top. Removals disappear at once.
 * On reconnect / foreground it catches up with `?since=` the newest clip.
 */
export function useLivePendingClips(options: {
  enabled: boolean;
  loadedReels: readonly ReelItem[];
  viewerSuffix: string;
}) {
  const { enabled, loadedReels, viewerSuffix } = options;
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<ReelItem[]>([]);
  const loadedRef = useRef(loadedReels);
  loadedRef.current = loadedReels;
  // Fallback cursor when no loaded clip carries a publish time.
  const lastSyncRef = useRef(new Date().toISOString());
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  const queue = useCallback((items: ReelItem[]) => {
    if (!items.length) return;
    const loadedIds = new Set(loadedRef.current.map(item => item.id));
    setPending(previous => queuePendingClips(previous, items, loadedIds));
  }, []);

  const catchUp = useCallback(async () => {
    const since =
      newestPublishedAt([...loadedRef.current, ...pendingRef.current]) ??
      lastSyncRef.current;
    const startedAt = new Date().toISOString();
    try {
      const response = await apiRequest<{ items?: unknown[] }>(
        `/v1/content/feeds/clip?limit=20&since=${encodeURIComponent(since)}${viewerSuffix}`,
      );
      const items = (response.items ?? []).flatMap(raw => {
        const item = liveClipItem(raw);
        return item ? [item] : [];
      });
      queue(items);
      lastSyncRef.current = startedAt;
    } catch {
      // next resync retries
    }
  }, [queue, viewerSuffix]);

  useEffect(() => {
    if (!enabled) return;
    return subscribeLiveContent((event: LiveContentEvent) => {
      if (event.type === 'resync') {
        catchUp().catch(() => undefined);
        return;
      }
      if (event.type === 'social.changed') { if (!event.relationshipChange || event.relationshipChange.revoked) setPending([]); return; }
      if (event.type === 'group.changed' || event.type === 'social-inbox.changed') return;
      if (event.format !== 'clip' && event.format !== 'flash') return;
      if (event.type === 'post.removed') {
        setPending(previous => withoutPending(previous, event.id));
        return;
      }
      const item = liveClipItem(event.clip ?? event.item);
      if (item) queue([item]);
    });
  }, [catchUp, enabled, queue]);

  // Something already in the feed (pull to refresh, own upload) no longer waits.
  useEffect(() => {
    if (!pending.length) return;
    const loadedIds = new Set(loadedReels.map(item => item.id));
    if (pending.some(item => loadedIds.has(item.id))) {
      setPending(previous => previous.filter(item => !loadedIds.has(item.id)));
    }
  }, [loadedReels, pending]);

  const showPending = useCallback(() => {
    const items = pendingRef.current;
    if (!items.length) return [];
    queryClient.setQueriesData<ClipFeedData>({ queryKey: CLIP_FEED_KEY }, data =>
      data && Array.isArray(data.pages) ? insertClipsAtTop(data, items) : data,
    );
    setPending([]);
    return items;
  }, [queryClient]);

  /** Shared links: fetch one clip and put it at the top of the feed. */
  const revealClip = useCallback(
    async (id: string) => {
      const response = await apiRequest<{ post?: unknown; clip?: unknown }>(
        `/v1/content/posts/${encodeURIComponent(id)}${viewerSuffix ? `?${viewerSuffix.slice(1)}` : ''}`,
      );
      const item = liveClipItem(response.clip ?? response.post);
      if (!item) return false;
      queryClient.setQueriesData<ClipFeedData>({ queryKey: CLIP_FEED_KEY }, data =>
        data && Array.isArray(data.pages) ? insertClipsAtTop(data, [item]) : data,
      );
      return true;
    },
    [queryClient, viewerSuffix],
  );

  return { pending, showPending, revealClip };
}
