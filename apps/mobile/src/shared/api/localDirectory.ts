import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiRequest } from './client';

export type DirectoryKind = 'business' | 'practice';

export type DirectoryListing = {
  id: string;
  kind: DirectoryKind;
  name: string;
  category: string;
  subcategory: string | null;
  district: string;
  localBody: string | null;
  ward: string | null;
  wardCode: string | null;
  searchArea: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  latitude: number | null;
  longitude: number | null;
  sourceUrl: string;
  sourceName: string;
  sourceLinks: string[];
  license: string;
  rating: number | null;
  reviewCount: number | null;
  ratingSourceUrl: string | null;
  ratingSourceName: string | null;
  ratingLicense: string | null;
};

type DirectoryFilters = {
  q?: string;
  district?: string;
  ward?: string;
  category?: string;
  kind?: DirectoryKind;
};

type DirectoryPage = { data: DirectoryListing[]; nextOffset: number | null };

export function useDirectoryPracticeAvailability() {
  return useQuery({
    queryKey: ['local-directory', 'practice-availability'],
    queryFn: ({ signal }) =>
      apiRequest<DirectoryPage>('/v1/local-directory?kind=practice&limit=1', {
        signal,
      }),
    select: page => page.data.length > 0,
    staleTime: 60_000,
  });
}

export function useLocalDirectory(filters: DirectoryFilters, enabled = true) {
  return useInfiniteQuery({
    enabled,
    queryKey: ['local-directory', filters],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({
        limit: '25',
        offset: String(pageParam),
      });
      for (const [name, value] of Object.entries(filters)) {
        if (value) params.set(name, value);
      }
      return apiRequest<DirectoryPage>(
        `/v1/local-directory?${params.toString()}`,
        { signal },
      );
    },
    getNextPageParam: (page, _pages, offset) =>
      page.nextOffset != null && page.nextOffset > offset
        ? page.nextOffset
        : undefined,
    staleTime: 60_000,
  });
}

// The mapped practices are a separate, small category. Fetch all pages before
// ranking so clinics late in the alphabet can still be the nearest result.
// Registration records stay paginated on the server. GPS stays on the device.
export function useMappedDoctorPractices(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ['local-directory', 'mapped-doctors'],
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const rows: DirectoryListing[] = [];
      let offset = 0;
      while (true) {
        const page = await apiRequest<DirectoryPage>(
          `/v1/local-directory?kind=practice&category=Doctors&limit=50&offset=${offset}`,
          { signal },
        );
        rows.push(...page.data);
        if (page.nextOffset == null) return rows;
        if (page.nextOffset <= offset || !page.data.length) {
          throw new Error('Invalid doctor directory page');
        }
        offset = page.nextOffset;
      }
    },
  });
}
