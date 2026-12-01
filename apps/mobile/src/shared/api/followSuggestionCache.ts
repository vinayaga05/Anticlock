import type { FollowSuggestion, FollowSuggestionsPage } from '@anticlock/contracts';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { ProfileRef, ProfileRelationship } from './profileFollows';

export const followSuggestionsQueryKey = ['follow-suggestions'] as const;

export function followSuggestionsFor(viewer: ProfileRef) {
  return {
    queryKey: followSuggestionsQueryKey,
    predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
      queryKey.at(-2) === viewer.type && queryKey.at(-1) === viewer.id,
  };
}

export type FollowSuggestionItem = Omit<FollowSuggestion, 'followStatus'> & {
  followStatus: ProfileRelationship['followStatus'];
};

export type FollowSuggestionQueryPage = Omit<FollowSuggestionsPage, 'items'> & {
  items: FollowSuggestionItem[];
};

export function followSuggestionKey(profile: ProfileRef) {
  return `${profile.type}:${profile.id}`;
}

export function mergeSuggestionPages(pages: FollowSuggestionQueryPage[] = []) {
  const seen = new Set<string>();
  return pages.flatMap(page => page.items).filter(({ profile }) => {
    const key = followSuggestionKey(profile);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function reconcileFollowSuggestion(
  client: QueryClient,
  viewer: ProfileRef,
  target: ProfileRef,
  status: ProfileRelationship['followStatus'] | 'unavailable',
) {
  const filters = followSuggestionsFor(viewer);
  await client.cancelQueries(filters);
  const targetKey = followSuggestionKey(target);
  client.setQueriesData<InfiniteData<FollowSuggestionQueryPage>>(filters, data => {
    if (!data) return data;
    return {
      ...data,
      pages: data.pages.map(page => ({
        ...page,
        items: page.items.flatMap(item => {
          if (followSuggestionKey(item.profile) !== targetKey) return [item];
          if (status === 'unavailable' || status === 'blocked') return [];
          return [{ ...item, followStatus: status }];
        }),
      })),
    };
  });
  // Keep the confirmed row in place until a recommendation surface refreshes.
  await client.invalidateQueries({ ...filters, refetchType: 'none' });
}
