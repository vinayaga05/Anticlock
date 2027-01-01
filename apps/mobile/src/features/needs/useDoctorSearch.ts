import { useEffect, useMemo, useState } from 'react';
import {
  useLocalDirectory,
  useMappedDoctorPractices,
} from '@/shared/api/localDirectory';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';

import { searchPlace } from '@/features/provider-onboarding/utils/placeSearch';
import type { SearchFilters } from '@/features/assistant/search/searchState';
import {
  districtName,
  doctorQuery,
  matchingDoctors,
  type Point,
} from './doctorSearch';

export function usePlaceOrigin(area?: string) {
  const [result, setResult] = useState<{ area: string; point?: Point }>();
  useEffect(() => {
    if (!area) return;
    let active = true;
    void searchPlace(`${area}, India`)
      .then(point => {
        if (active) setResult({ area, point: point ?? undefined });
      })
      .catch(() => {
        if (active) setResult({ area });
      });
    return () => {
      active = false;
    };
  }, [area]);
  return area && result?.area === area ? result.point : undefined;
}

export function useDoctorSearch(
  enabled: boolean,
  query: string,
  filters: SearchFilters,
  origin?: Point,
) {
  const text = doctorQuery(query);
  const q = useDebouncedValue(text, 250);
  const waiting = enabled && text !== q;
  const district = districtName(filters.district ?? filters.areaLabel);
  const mapped = useMappedDoctorPractices(enabled);
  // A registration's postal district cannot answer a radius, neighbourhood or PIN query.
  const paged =
    enabled &&
    !filters.locality &&
    !filters.nearby &&
    (!filters.areaLabel || Boolean(district));
  const directory = useLocalDirectory(
    { kind: 'practice', q, district, ward: filters.ward },
    paged && !waiting,
  );
  const rows = useMemo(() => {
    if (!enabled || waiting) return [];
    const pages = paged
      ? directory.data?.pages.flatMap(page => page.data) ?? []
      : [];
    return matchingDoctors(mapped.data ?? [], pages, q, filters, origin);
  }, [
    enabled,
    waiting,
    paged,
    directory.data,
    mapped.data,
    q,
    filters,
    origin,
  ]);
  return {
    rows,
    mapped: enabled ? mapped.data ?? [] : [],
    loadingMapped: enabled && mapped.isPending,
    hasMapped: Boolean(mapped.data?.length),
    isPending:
      enabled &&
      (waiting || mapped.isPending || (paged && directory.isPending)),
    isFetching: paged && !waiting && directory.isFetching,
    isRefetching:
      enabled && (mapped.isRefetching || (paged && directory.isRefetching)),
    isError:
      enabled &&
      !waiting &&
      (mapped.isError || (paged && directory.isError && !directory.data)),
    hasNextPage: paged && !waiting && directory.hasNextPage,
    isFetchingNextPage: directory.isFetchingNextPage,
    isFetchNextPageError: directory.isFetchNextPageError,
    fetchNextPage: directory.fetchNextPage,
    refetch: () => {
      if (enabled) void mapped.refetch();
      if (paged && !waiting) void directory.refetch();
    },
  };
}
