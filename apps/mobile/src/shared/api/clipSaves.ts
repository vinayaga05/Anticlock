import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, getApiToken } from './client';
import { isApiEnabled } from './config';
import { readStoredSession } from '@/shared/services/auth/authService';
import type { ApiContentPost } from '@/shared/publishing/contentPostMappers';
import type { PublisherProfileType } from '@/shared/publishing/publisherSelection';

type Viewer = { id: string; type: PublisherProfileType } | undefined;
export type SavedClip = ApiContentPost & { savedAt: string };
export type SavedClipsPage = { items: SavedClip[]; nextCursor: string | null };
function viewerQuery(viewer?: Viewer) {
  const params = new URLSearchParams();
  if (viewer) { params.set('viewerProfileType', viewer.type); params.set('viewerProfileId', viewer.id); }
  return params;
}
function sessionId() { return readStoredSession()?.user.id; }
function requireSession(account: string | undefined) {
  const session = readStoredSession();
  if (!account || !session?.token || session.user.id !== account || session.token !== getApiToken()) throw new Error('Sign in to save Clips.');
  return session;
}
function assertSession(id: string, token: string) {
  if (sessionId() !== id || getApiToken() !== token) throw new Error('Your account changed. Please try again.');
}

export function useSavedClipsQuery(viewer?: Viewer) {
  const account = sessionId();
  return useInfiniteQuery({
    queryKey: ['saved-clips', account, viewer?.type, viewer?.id],
    enabled: isApiEnabled && Boolean(account && getApiToken()),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }): Promise<SavedClipsPage> => {
      const session = requireSession(account);
      const params = viewerQuery(viewer); params.set('limit', '20');
      if (pageParam) params.set('cursor', pageParam);
      const result = await apiRequest<SavedClipsPage>(`/v1/content/posts/saved/clips?${params}`, { signal });
      assertSession(session.user.id, session.token!);
      return result;
    },
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

export function useClipSaveStatus(id: string | null, fallback: boolean, viewer?: Viewer) {
  const account = sessionId();
  return useQuery({
    queryKey: ['clip-save-status', account, id, viewer?.type, viewer?.id],
    enabled: isApiEnabled && Boolean(id && getApiToken()),
    queryFn: async ({ signal }) => {
      const session = requireSession(account);
      const result = await apiRequest<{ saved: boolean }>(`/v1/content/posts/${id}/save?${viewerQuery(viewer)}`, { signal });
      assertSession(session.user.id, session.token!);
      return result;
    },
    placeholderData: { saved: fallback },
    staleTime: 0,
  });
}

/** Patch only the bookmark field. Keep player identity, source, and position intact. */
export function patchClipBookmark(data: any, id: string, saved: boolean): any {
  if (!data || typeof data !== 'object') return data;
  if (Array.isArray(data)) {
    const next = data.map(item => patchClipBookmark(item, id, saved));
    return next.some((item, index) => item !== data[index]) ? next : data;
  }
  if (data.id === id) return data.saved === saved && data.viewerHasSaved === saved ? data : { ...data, saved, viewerHasSaved: saved };
  if (Array.isArray(data.pages)) {
    const pages = patchClipBookmark(data.pages, id, saved);
    return pages === data.pages ? data : { ...data, pages };
  }
  if (Array.isArray(data.items)) {
    const items = patchClipBookmark(data.items, id, saved);
    return items === data.items ? data : { ...data, items };
  }
  return data;
}

export function useSetClipSavedMutation(viewer?: Viewer) {
  const client = useQueryClient();
  const account = sessionId();
  const patch = (id: string, saved: boolean) => {
    client.setQueriesData({ queryKey: ['clip-save-status', account, id] }, () => ({ saved }));
    client.setQueriesData({ queryKey: ['reels'] }, data => patchClipBookmark(data, id, saved));
    client.setQueriesData({ queryKey: ['content'] }, data => patchClipBookmark(data, id, saved));
  };
  return useMutation({
    scope: { id: `clip-saves-${account}` },
    mutationFn: async (input: { id: string; saved: boolean; previousSaved: boolean }) => {
      const session = requireSession(account);
      const result = await apiRequest<{ saved: boolean }>(`/v1/content/posts/${input.id}/save?${viewerQuery(viewer)}`, { method: 'PUT', body: JSON.stringify({ saved: input.saved }) });
      assertSession(session.user.id, session.token!);
      return result;
    },
    onMutate: async input => {
      const session = requireSession(account);
      await client.cancelQueries({ queryKey: ['clip-save-status', account, input.id] });
      assertSession(session.user.id, session.token!);
      patch(input.id, input.saved);
    },
    onError: (_error, input) => {
      if (sessionId() === account) patch(input.id, input.previousSaved);
    },
    onSuccess: (result, input) => {
      if (sessionId() !== account) return;
      patch(input.id, result.saved);
      if (!result.saved) client.setQueriesData<{ pages: SavedClipsPage[] }>({ queryKey: ['saved-clips', account] }, data => data ? ({ ...data, pages: data.pages.map(page => ({ ...page, items: page.items.filter(item => item.id !== input.id) })) }) : data);
      void client.invalidateQueries({ queryKey: ['saved-clips', account] });
    },
    retry: false,
  });
}
