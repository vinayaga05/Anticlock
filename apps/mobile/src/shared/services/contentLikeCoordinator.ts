import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { ApiError, getApiToken } from '@/shared/api/client';
import {
  fetchContentPostLike,
  setContentPostLike,
  type ContentViewerProfile,
} from '@/shared/api/contentEngagement';
import type { ReactionType } from '@/shared/data/flash/types';

type Reaction = ReactionType | null;
type Baseline = { reaction: Reaction; count: number };
type ReactionState = Baseline & { liked: boolean; pending: boolean; failed: boolean };
type ServerState = { liked: boolean; likeCount?: number };
type Target = { key: string; id: string; viewer?: ContentViewerProfile; remote: boolean; matchesSession: () => boolean };
type Work = {
  target: Target;
  confirmed: Baseline;
  desired: Reaction;
  revision: number;
  confirmedSequence: number;
  pending: boolean;
  needsRefresh: boolean;
  onLiked?: () => void;
};
type ContentLikeSnapshot = { id: string; viewerHasLiked?: boolean; likeCount?: number };

function project(confirmed: Baseline, desired: Reaction, pending: boolean, failed = false): ReactionState {
  return {
    reaction: desired,
    liked: Boolean(desired),
    count: Math.max(0, confirmed.count + Number(Boolean(desired)) - Number(Boolean(confirmed.reaction))),
    pending,
    failed,
  };
}

export function unchangedReaction(baseline: Baseline) {
  return project(baseline, baseline.reaction, false);
}

export function createContentLikeCoordinator({ write, read, uncertain }: {
  write(target: Target, liked: boolean): Promise<ServerState | null>;
  read(target: Target): Promise<ServerState | null>;
  uncertain(error: unknown): boolean;
}) {
  const store = createStore<Record<string, ReactionState | undefined>>(() => ({}));
  const writes = new Map<string, Work>();
  let sequence = 0;
  const publish = (work: Work, failed = false) => {
    if (!work.target.matchesSession()) return;
    store.setState({ [work.target.key]: project(work.confirmed, work.desired, work.pending, failed) });
  };

  const confirm = (work: Work, result: ServerState, preferred: Reaction) => {
    const reaction = result.liked ? preferred ?? work.confirmed.reaction ?? 'like' : null;
    work.confirmed = { reaction, count: result.likeCount ?? project(work.confirmed, reaction, false).count };
  };

  const refresh = async (work: Work) => {
    if (!work.target.matchesSession()) return false;
    try {
      const result = await read(work.target);
      if (!result || !work.target.matchesSession()) return false;
      confirm(work, result, work.confirmed.reaction);
      work.needsRefresh = false;
      return true;
    } catch {
      return false;
    }
  };

  const settle = (work: Work, failed: boolean) => {
    work.desired = work.confirmed.reaction;
    work.pending = false;
    work.confirmedSequence = ++sequence;
    publish(work, failed);
  };

  const flush = async (work: Work) => {
    if (work.needsRefresh && !await refresh(work)) {
      settle(work, true);
      return;
    }
    while (work.target.matchesSession()) {
      const desired = work.desired;
      if (Boolean(desired) === Boolean(work.confirmed.reaction)) {
        // Richer Flash reaction types stay local because the API stores a like bit.
        work.confirmed = { ...work.confirmed, reaction: desired };
        settle(work, false);
        return;
      }

      const revision = work.revision;
      const onLiked = work.onLiked;
      publish(work);
      try {
        const result = await write(work.target, Boolean(desired));
        if (!work.target.matchesSession()) break;
        if (!result) throw new Error('Like is unavailable');
        confirm(work, result, desired);
        if (desired && result.liked) onLiked?.();
        if (revision === work.revision && result.liked !== Boolean(desired)) {
          settle(work, true);
          return;
        }
      } catch (error) {
        if (!work.target.matchesSession()) break;
        if (uncertain(error)) {
          work.needsRefresh = true;
          if (!await refresh(work)) {
            settle(work, true);
            return;
          }
        }
        if (revision === work.revision && Boolean(desired) !== Boolean(work.confirmed.reaction)) {
          settle(work, true);
          return;
        }
      }
    }
    writes.delete(work.target.key);
  };

  const request = (target: Target, baseline: Baseline, desired: Reaction, onLiked?: () => void) => {
    if (!target.matchesSession()) return;
    const work = writes.get(target.key) ?? {
      target, confirmed: baseline, desired: baseline.reaction, revision: 0, confirmedSequence: 0, pending: false, needsRefresh: false,
    };
    if (work.pending && work.desired === desired) return;
    if (!work.pending && !work.needsRefresh && work.confirmed.reaction === desired && !store.getState()[target.key]?.failed) return;
    const running = work.pending;
    writes.set(target.key, work);
    work.target = target;
    work.desired = desired;
    work.onLiked = onLiked;
    work.revision++;
    work.pending = true;
    publish(work);
    if (!running) void flush(work);
  };

  const beginRead = () => {
    const readSequence = ++sequence;
    return (target: Target, result: ServerState) => {
      const work = writes.get(target.key);
      if (!work || !target.matchesSession() || work.pending || readSequence <= work.confirmedSequence) return;
      const previous = work.confirmed;
      confirm(work, result, previous.reaction);
      work.desired = work.confirmed.reaction;
      work.confirmedSequence = readSequence;
      work.needsRefresh = false;
      if (previous.reaction !== work.confirmed.reaction || previous.count !== work.confirmed.count || store.getState()[target.key]?.failed) {
        publish(work);
      }
    };
  };

  return { store, request, beginRead };
}

let currentToken: string | null = null;
let sessionId = 0;

export function contentLikeTarget(id: string, viewer?: ContentViewerProfile, remote = true): Target {
  const token = getApiToken();
  if (currentToken !== token) {
    currentToken = token;
    sessionId++;
  }
  const scope = sessionId;
  return {
    id,
    key: `${scope}:${remote ? 'post' : 'clip'}:${id}`,
    viewer,
    remote,
    matchesSession: () => getApiToken() === token && scope === sessionId,
  };
}

const coordinator = createContentLikeCoordinator({
  write: (target, liked) => target.remote
    ? setContentPostLike(target.id, liked, target.viewer) : Promise.resolve({ liked }),
  read: target => fetchContentPostLike(target.id, target.viewer),
  uncertain: error => error instanceof ApiError && (error.status === 0 || error.status >= 500),
});

export function useContentLikes<T>(selector: (state: Record<string, ReactionState | undefined>) => T): T {
  return useStore(coordinator.store, selector);
}

export const requestContentReaction = coordinator.request;
export const currentContentReaction = (target: Target) => coordinator.store.getState()[target.key];

/** Feed and detail requests may start before an optimistic action settles. */
export function beginContentLikeRead() {
  const token = getApiToken();
  const receive = coordinator.beginRead();
  return (posts: ContentLikeSnapshot[]) => {
    if (getApiToken() !== token) return;
    for (const post of posts) {
      if (typeof post.viewerHasLiked === 'boolean' && typeof post.likeCount === 'number') {
        receive(contentLikeTarget(post.id), { liked: post.viewerHasLiked, likeCount: post.likeCount });
      }
    }
  };
}
