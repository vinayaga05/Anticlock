import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiClient } from '@/shared/api/client';
import { isApiEnabled } from '@/shared/api/config';
import { useAuth } from '@/shared/context/AuthProvider';
import type {
  SocialInboxDetail,
  SocialInboxPage,
  SocialInboxPostsPage,
  SocialInboxProvider,
  SocialInboxSummary,
} from '@anticlock/contracts/social-inbox';

const path = '/v1/social-inbox';

export const socialInboxKeys = {
  root: ['social-inbox'] as const,
  summary: (userId?: string) => [...socialInboxKeys.root, userId, 'summary'] as const,
  posts: (userId: string | undefined, businessId: string) =>
    [...socialInboxKeys.root, userId, 'business', businessId, 'posts'] as const,
  threads: (userId: string | undefined, businessId: string) =>
    [...socialInboxKeys.root, userId, 'business', businessId, 'threads'] as const,
  thread: (userId: string | undefined, businessId: string, threadId: string) =>
    [...socialInboxKeys.root, userId, 'business', businessId, 'thread', threadId] as const,
};

export function socialInboxLostAccess(error: unknown) {
  return error instanceof ApiError && [401, 403, 404, 410].includes(error.status);
}

export function socialInboxRetry(failureCount: number, error: Error) {
  return failureCount < 1 && !socialInboxLostAccess(error);
}

export function useSocialInboxSummary() {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: socialInboxKeys.summary(user?.id),
    queryFn: ({ signal }) => apiClient.get<SocialInboxSummary>(path, { signal }),
    enabled: isApiEnabled && Boolean(user?.id && user.id !== 'temporary-guest'),
    retry: socialInboxRetry,
    staleTime: 10_000,
    refetchInterval: query =>
      socialInboxLostAccess(query.state.error) || query.state.data?.businesses.length === 0 ? false : 30_000,
    refetchOnReconnect: 'always',
  });
  return { ...query, data: socialInboxLostAccess(query.error) ? undefined : query.data };
}

export function useSocialInboxScreenRefresh() {
  const queryClient = useQueryClient();
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(
    AppState.currentState !== 'background' && AppState.currentState !== 'inactive',
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      setForeground(state === 'active');
      if (state === 'active' && focused)
        void queryClient.invalidateQueries({ queryKey: socialInboxKeys.root });
    });
    return () => sub.remove();
  }, [focused, queryClient]);
  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: socialInboxKeys.root });
    }, [queryClient]),
  );
  return focused && foreground;
}

type PostFilters = { provider?: SocialInboxProvider; accountId?: string };
type ThreadFilters = PostFilters & { postId?: string; unread?: boolean };
const business = (businessId: string) => `${path}/businesses/${encodeURIComponent(businessId)}`;
const threads = (businessId: string) => business(businessId) + '/threads';
const thread = (businessId: string, threadId: string) =>
  `${threads(businessId)}/${encodeURIComponent(threadId)}`;

function listParams(filters: PostFilters, before: string | null) {
  const params = new URLSearchParams();
  if (filters.provider) params.set('provider', filters.provider);
  if (filters.accountId) params.set('accountId', filters.accountId);
  if (before) params.set('before', before);
  return params;
}

export function loadSocialPosts(
  businessId: string,
  filters: PostFilters,
  before: string | null,
  signal: AbortSignal,
) {
  const query = listParams(filters, before).toString();
  return apiClient.get<SocialInboxPostsPage>(business(businessId) + '/posts' + (query ? '?' + query : ''), {
    signal,
  });
}

export function loadSocialThreads(
  businessId: string,
  filters: ThreadFilters,
  before: string | null,
  signal: AbortSignal,
) {
  const params = listParams(filters, before);
  if (filters.postId) params.set('postId', filters.postId);
  if (filters.unread) params.set('unread', 'true');
  const query = params.toString();
  return apiClient.get<SocialInboxPage>(threads(businessId) + (query ? '?' + query : ''), { signal });
}

export function loadSocialThread(
  businessId: string,
  threadId: string,
  after: string | null,
  signal: AbortSignal,
) {
  const query = after ? '?repliesAfter=' + encodeURIComponent(after) : '';
  return apiClient.get<SocialInboxDetail>(thread(businessId, threadId) + query, { signal });
}

export function markSocialThreadRead(businessId: string, threadId: string, cursor: string) {
  return apiClient.post(thread(businessId, threadId) + '/read', { cursor });
}

export const socialPlatformName: Record<SocialInboxProvider, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube',
};

export function socialPostLink(provider: SocialInboxProvider, value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const allowed = {
      facebook: ['facebook.com', 'fb.watch'],
      instagram: ['instagram.com'],
      youtube: ['youtube.com', 'youtu.be'],
    }[provider];
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    return allowed.some(host => url.hostname === host || url.hostname.endsWith('.' + host)) ? url.href : null;
  } catch {
    return null;
  }
}
