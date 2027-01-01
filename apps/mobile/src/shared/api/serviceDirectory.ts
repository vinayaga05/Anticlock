import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { ServiceDirectoryPage } from '@anticlock/contracts';
import areaSnapshot from '@/features/needs/directoryAreas.json';
import { districtName } from '@/features/needs/doctorSearch';
import { ApiError, apiRequest } from './client';
export type ServiceDirectoryFilters = {
  q?: string;
  categoryId?: string;
  treeId?: string;
  district?: string;
  ward?: string;
  locality?: string;
  radiusKm?: number;
  sort?: 'name' | 'nearest' | 'rating';
  lat?: number;
  lng?: number;
};
export function useServiceDirectory(filters: ServiceDirectoryFilters, enabled = true) {
  return useInfiniteQuery({
    enabled,
    queryKey: ['service-directory', filters],
    gcTime: 0,
    meta: { persist: false },
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({
        limit: '25',
        offset: String(pageParam),
      });
      for (const [key, value] of Object.entries(filters))
        if (value != null && value !== '') params.set(key, String(value));
      return apiRequest<ServiceDirectoryPage>(
        '/v1/service-directory?' + params,
        { signal },
      );
    },
    getNextPageParam: page => page.nextOffset ?? undefined,
    staleTime: 60_000,
  });
}

export type AreaRecord = Pick<
  ServiceDirectoryPage['data'][number],
  'ward' | 'wardCode' | 'searchArea' | 'localBody' | 'latitude' | 'longitude'
> & { sourceUrl?: string | null };
export function useDirectoryAreas(district?: string) {
  return useQuery({
    enabled: !!district,
    queryKey: ['service-directory', 'areas', district],
    queryFn: async ({ signal }) => {
      try {
        return await apiRequest<AreaRecord[]>(
          '/v1/service-directory/areas?district=' + encodeURIComponent(district!),
          { signal },
        );
      } catch (error) {
        // Older servers pass "areas" to the UUID detail route.
        if (!(error instanceof ApiError) || error.status !== 400 || !/invalid uuid/i.test(error.message)) throw error;
        return Object.entries(areaSnapshot)
          .filter(([name]) => districtName(name) === districtName(district))
          .flatMap(([, rows]) => rows.map(row => ({
            ward: null, wardCode: null, localBody: null, searchArea: null, ...row,
          })));
      }
    },
    staleTime: 300_000,
  });
}
