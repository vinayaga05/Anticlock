import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import type { ProfileRef } from './profileFollows';
import { apiRequest } from './client';

export type ProfileSearchItem = {
  id: string;
  type: 'personal' | 'business';
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  verified: boolean;
};
export function useProfileSearch(
  query: string,
  viewer: ProfileRef | null,
  enabled = true,
) {
  const term = query.trim().replace(/^@+/, '').toLowerCase().slice(0, 80);
  const debounced = useDebouncedValue(term, 250);
  const result = useQuery({
    queryKey: [
      'people',
      'search',
      viewer?.type ?? '',
      viewer?.id ?? '',
      debounced,
    ],
    enabled: enabled && Boolean(debounced) && term === debounced,
    staleTime: 15_000,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ q: debounced });
      if (viewer) {
        params.set('viewerProfileId', viewer.id);
        params.set('viewerProfileType', viewer.type);
      }
      return apiRequest<{ items: ProfileSearchItem[] }>(
        `/v1/profiles/search?${params}`,
        { signal },
      );
    },
  });
  // Hide cached/late results immediately during debounce; a previous query must
  // never offer a tappable suggestion for the text now in the search field.
  const changing = term !== debounced;
  return {
    ...result,
    data: changing || !term ? undefined : result.data,
    isLoading: Boolean(term) && (changing || result.isLoading),
    error: changing || !term ? null : result.error,
  };
}
