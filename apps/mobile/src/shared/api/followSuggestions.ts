import { FollowSuggestionsPageSchema, type FollowSuggestionsSurface } from '@anticlock/contracts';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect } from 'react';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { ApiError, apiRequest } from './client';
import {
  followSuggestionKey,
  followSuggestionsFor,
  followSuggestionsQueryKey,
  mergeSuggestionPages,
  reconcileFollowSuggestion,
  type FollowSuggestionQueryPage,
} from './followSuggestionCache';
import { followProfile, reconcileProfileFollowResult, type ProfileRef } from './profileFollows';

const dismissalLifespan = 30 * 24 * 60 * 60 * 1000;
const feedbackLifespan = 8_000;

function viewerParams(viewer: ProfileRef) {
  return new URLSearchParams({ viewerProfileId: viewer.id, viewerProfileType: viewer.type });
}

export function useFollowSuggestionViewer(): ProfileRef | null {
  const { active } = useActiveProfile();
  return active ? { id: active.id, type: identityProfileType(active) } : null;
}

export function useFollowSuggestions(
  viewer: ProfileRef | null,
  surface: FollowSuggestionsSurface,
  limit: number,
  anchor?: ProfileRef,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: [...followSuggestionsQueryKey, surface, anchor?.type ?? '', anchor?.id ?? '', limit, viewer?.type, viewer?.id],
    initialPageParam: null as string | null,
    enabled: enabled && Boolean(viewer) && (surface !== 'similar' || Boolean(anchor)),
    staleTime: 30_000,
    queryFn: async ({ pageParam, signal }): Promise<FollowSuggestionQueryPage> => {
      if (!viewer) throw new Error('Profile identity unavailable');
      const params = viewerParams(viewer);
      params.set('surface', surface);
      params.set('limit', String(limit));
      if (surface === 'similar' && anchor) {
        params.set('seedProfileId', anchor.id);
        params.set('seedProfileType', anchor.type);
      }
      if (pageParam) params.set('cursor', pageParam);
      const result = await apiRequest<unknown>(`/v1/profiles/follow-suggestions?${params}`, { signal });
      const parsed = FollowSuggestionsPageSchema.safeParse(result);
      if (!parsed.success) throw new Error('Suggestions are temporarily unavailable');
      return parsed.data;
    },
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
}

type Dismissal = {
  until: number;
  phase: 'hiding' | 'hidden' | 'undoing';
};

type Notice = {
  target: ProfileRef;
  kind: 'hidden' | 'hide-failed' | 'undo-failed';
  expiresAt: number;
};

type FollowSuggestionActions = {
  dismissals: Partial<Record<string, Dismissal>>;
  follows: Partial<Record<string, 'pending' | 'failed'>>;
  notice?: Notice;
};

const initialActions: FollowSuggestionActions = { dismissals: {}, follows: {} };

function makeNotice(target: ProfileRef, kind: Notice['kind']): Notice {
  return { target, kind, expiresAt: Date.now() + feedbackLifespan };
}

function setDismissal(viewer: ProfileRef, target: ProfileRef, hidden: boolean) {
  const path = `/v1/profiles/follow-suggestions/${target.type}/${encodeURIComponent(target.id)}/dismissal`;
  return apiRequest<{ ok: true }>(`${path}?${viewerParams(viewer)}`, {
    method: hidden ? 'PUT' : 'DELETE',
  });
}

/** Feedback stays in a per-viewer cache so all open surfaces agree immediately. */
export function useFollowSuggestionActions(viewer: ProfileRef | null) {
  const client = useQueryClient();
  const key = ['follow-suggestion-actions', viewer?.type, viewer?.id] as const;
  const { data = initialActions } = useQuery<FollowSuggestionActions>({
    queryKey: key,
    queryFn: () => initialActions,
    initialData: initialActions,
    enabled: false,
    gcTime: 60 * 60 * 1000,
    staleTime: Infinity,
  });
  const read = () => client.getQueryData<FollowSuggestionActions>(key) ?? initialActions;
  const write = (update: (value: FollowSuggestionActions) => FollowSuggestionActions) =>
    client.setQueryData<FollowSuggestionActions>(key, current => update(current ?? initialActions));

  const notice = data.notice && data.notice.expiresAt > Date.now() ? data.notice : undefined;
  useEffect(() => {
    if (!notice) return;
    const queryKey = ['follow-suggestion-actions', viewer?.type, viewer?.id];
    const timer = setTimeout(() => {
      client.setQueryData<FollowSuggestionActions>(queryKey, current =>
        current?.notice === notice ? { ...current, notice: undefined } : current,
      );
    }, Math.max(0, notice.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [client, notice, viewer?.type, viewer?.id]);

  const follow = async (target: ProfileRef) => {
    if (!viewer) return;
    const targetKey = followSuggestionKey(target);
    const current = read();
    if (current.follows[targetKey] === 'pending' || (current.dismissals[targetKey]?.until ?? 0) > Date.now()) return;
    write(state => ({ ...state, follows: { ...state.follows, [targetKey]: 'pending' } }));
    let failure = false;
    try {
      const response = await followProfile(viewer, target, { source: 'suggestion' });
      if (read().follows[targetKey] !== 'pending') return;
      await reconcileProfileFollowResult(client, viewer, target, response.data);
    } catch (error) {
      if (read().follows[targetKey] !== 'pending') return;
      if (error instanceof ApiError && error.code === 'follow_suggestion_unavailable') {
        await reconcileFollowSuggestion(client, viewer, target, 'unavailable');
      } else failure = true;
    } finally {
      if (read().follows[targetKey] === 'pending') {
        write(state => ({ ...state, follows: { ...state.follows, [targetKey]: failure ? 'failed' : undefined } }));
      }
    }
  };

  async function finishUndo(owner: ProfileRef, target: ProfileRef, dismissal: Dismissal) {
    const targetKey = followSuggestionKey(target);
    try {
      await setDismissal(owner, target, false);
      if (read().dismissals[targetKey]?.phase !== 'undoing') return;
      write(state => ({ ...state, dismissals: { ...state.dismissals, [targetKey]: undefined } }));
      // An active or new surface may have fetched while the server hid the profile.
      const filters = followSuggestionsFor(owner);
      await client.invalidateQueries({
        ...filters,
        predicate: query => filters.predicate(query) && !client.getQueryData<InfiniteData<FollowSuggestionQueryPage>>(query.queryKey)
          ?.pages.some(page => page.items.some(item => followSuggestionKey(item.profile) === targetKey)),
      });
    } catch {
      if (read().dismissals[targetKey]?.phase !== 'undoing') return;
      write(state => ({
        ...state,
        dismissals: { ...state.dismissals, [targetKey]: { ...dismissal, phase: 'hidden' } },
        notice: makeNotice(target, 'undo-failed'),
      }));
    }
  }

  const dismiss = async (target: ProfileRef) => {
    if (!viewer) return;
    const targetKey = followSuggestionKey(target);
    const existing = read().dismissals[targetKey];
    if ((existing && existing.until > Date.now()) || read().follows[targetKey] === 'pending') return;
    const dismissal: Dismissal = { phase: 'hiding', until: Date.now() + dismissalLifespan };
    write(state => ({
      ...state,
      dismissals: { ...state.dismissals, [targetKey]: dismissal },
      notice: makeNotice(target, 'hidden'),
    }));
    try {
      await setDismissal(viewer, target, true);
      const current = read().dismissals[targetKey];
      if (!current) return;
      if (current.phase === 'undoing') await finishUndo(viewer, target, current);
      else write(state => ({ ...state, dismissals: { ...state.dismissals, [targetKey]: { ...current, phase: 'hidden' } } }));
    } catch {
      if (!read().dismissals[targetKey]) return;
      write(state => ({
        ...state,
        dismissals: { ...state.dismissals, [targetKey]: undefined },
        notice: state.notice && followSuggestionKey(state.notice.target) === targetKey
          ? makeNotice(target, 'hide-failed') : state.notice,
      }));
    }
  };

  const undo = async (target: ProfileRef) => {
    if (!viewer) return;
    const targetKey = followSuggestionKey(target);
    const dismissal = read().dismissals[targetKey];
    if (!dismissal || dismissal.phase === 'undoing') return;
    write(state => ({
      ...state,
      dismissals: { ...state.dismissals, [targetKey]: { ...dismissal, phase: 'undoing' } },
      notice: undefined,
    }));
    // An Undo tap during the PUT queues the DELETE after the PUT completes.
    if (dismissal.phase === 'hidden') await finishUndo(viewer, target, dismissal);
  };

  return {
    notice,
    follow,
    dismiss,
    undo,
    visibleItems: (pages?: FollowSuggestionQueryPage[]) => mergeSuggestionPages(pages).filter(({ profile }) => {
      const entry = data.dismissals[followSuggestionKey(profile)];
      return !entry || entry.phase === 'undoing' || entry.until <= Date.now();
    }),
    isPending: (profile: ProfileRef) => data.follows[followSuggestionKey(profile)] === 'pending',
    isUndoing: (profile: ProfileRef) => data.dismissals[followSuggestionKey(profile)]?.phase === 'undoing',
    didFollowFail: (profile: ProfileRef) => data.follows[followSuggestionKey(profile)] === 'failed',
  };
}
