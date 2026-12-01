import type { QueryClient } from '@tanstack/react-query';
import { withoutHiddenClips } from '@/features/reels/screens/clipOwnership';
import { contentQueryKeys } from '@/shared/publishing/contentQueryKeys';
import type { ReelItem } from '@/shared/types';

type SavedClipPages = { pages: Array<{ items: Array<{ id: string }> }> };

/** Cancel an older response before removing a deleted Clip's saved thumbnail. */
export async function evictSavedClipFromCaches(queryClient: QueryClient, id: string) {
  await queryClient.cancelQueries({ queryKey: ['saved-clips'] });
  queryClient.setQueriesData<SavedClipPages>({ queryKey: ['saved-clips'] }, data => data ? ({
    ...data,
    pages: data.pages.map(page => ({ ...page, items: page.items.filter(item => item.id !== id) })),
  }) : data);
  await queryClient.invalidateQueries({ queryKey: ['saved-clips'] });
}

/**
 * After an owner delete, drop the Clip from every cached Clip list right away
 * (feed and profile players), then refetch the profile / content queries so
 * grids and counts reflect the server. The personalized feed is not refetched
 * so the viewer's position in it is kept.
 */
export function evictDeletedClipFromCaches(queryClient: QueryClient, id: string) {
  const hidden = new Set([id]);
  queryClient.setQueriesData<ReelItem[]>(
    { queryKey: contentQueryKeys.clipsFeed },
    data => (Array.isArray(data) ? withoutHiddenClips(data, hidden) : data),
  );
  queryClient.setQueriesData<ReelItem | null>(
    { queryKey: ['reels', 'provider-intro'] },
    data => data?.id === id ? null : data,
  );
  return Promise.all([
    evictSavedClipFromCaches(queryClient, id),
    queryClient.invalidateQueries({ queryKey: ['reels', 'profile'] }),
    queryClient.invalidateQueries({ queryKey: contentQueryKeys.all }),
  ]);
}
