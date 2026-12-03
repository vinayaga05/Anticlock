import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import type { GroupProfileRef } from '@anticlock/contracts';
import { ApiError } from '@/shared/api/client';
import { contentQueryKeys } from '@/shared/publishing/contentQueryKeys';
import { beginContentLikeRead } from '@/shared/services/contentLikeCoordinator';
import { loadSharedKnockPost } from './chatRichModel';

export function isSharedPostUnavailable(error: unknown) {
  return (
    error instanceof ApiError && [401, 403, 404, 410].includes(error.status)
  );
}

export function useSharedKnockPost(
  kind: 'clip' | 'flash',
  id: string,
  viewer: GroupProfileRef,
  purpose: 'preview' | 'playback',
) {
  const focused = useIsFocused();

  return useQuery({
    queryKey: [
      ...contentQueryKeys.all,
      'knock-share',
      purpose,
      kind,
      id,
      viewer.type,
      viewer.id,
    ],
    enabled: focused,
    queryFn: async ({ signal }) => {
      const receiveLikes =
        purpose === 'playback' ? beginContentLikeRead() : undefined;
      const result = await loadSharedKnockPost(kind, id, viewer, signal);
      if (!signal.aborted) receiveLikes?.([result]);
      return result;
    },
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchInterval: query =>
      purpose === 'preview' && focused && query.state.data && !query.state.error
        ? 30_000
        : false,
    retry: false,
  });
}
