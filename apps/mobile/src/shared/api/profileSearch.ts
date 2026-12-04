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

type ProfileSearchOptions = {
  enabled?: boolean;
  purpose?: 'direct' | 'group';
  profiles?: ProfileRef[];
  profileType?: ProfileSearchItem['type'];
};

export function useProfileSearch(
  query: string,
  viewer: ProfileRef | null,
  options: boolean | ProfileSearchOptions = true,
) {
  const {
    enabled = true,
    purpose,
    profiles,
    profileType,
  } = typeof options === 'boolean' ? { enabled: options } : options;
  const term = query.trim().replace(/^@+/, '').toLowerCase().slice(0, 80);
  const debounced = useDebouncedValue(term, 250);
  const refs = profiles?.map(profile => `${profile.type}:${profile.id}`);
  const ready =
    enabled &&
    (purpose ? Boolean(viewer) && refs?.length !== 0 : Boolean(term || profileType));
  const changing = term !== debounced;
  const result = useQuery({
    queryKey: [
      'people',
      'search',
      viewer?.type ?? '',
      viewer?.id ?? '',
      debounced,
      purpose ?? '',
      refs ?? [],
      profileType ?? '',
    ],
    enabled: ready && !changing,
    staleTime: 15_000,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ q: debounced });
      if (viewer) {
        params.set('viewerProfileId', viewer.id);
        params.set('viewerProfileType', viewer.type);
      }
      if (purpose) params.set('purpose', purpose);
      if (profileType) params.set('profileType', profileType);
      for (const ref of refs ?? []) params.append('profile', ref);
      return apiRequest<{ items: ProfileSearchItem[] }>(
        `/v1/profiles/search?${params}`,
        { signal },
      );
    },
  });
  // Hide cached/late results immediately during debounce; a previous query must
  // never offer a tappable suggestion for the text now in the search field.
  return {
    ...result,
    data: changing || !ready ? undefined : result.data,
    isLoading: ready && (changing || result.isLoading),
    isError: ready && !changing && result.isError,
    error: changing || !ready ? null : result.error,
  };
}
