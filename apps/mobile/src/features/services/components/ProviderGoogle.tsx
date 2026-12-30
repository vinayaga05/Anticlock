import React from 'react';
import { View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import type { ShopGoogleDetails } from '@anticlock/contracts';
import { apiRequest } from '@/shared/api/client';
import { useProviderGoogleReviews } from '@/shared/api/marketplaceHooks';
import { GoogleRating } from '@/shared/components/GoogleRating';
import { useSeenOnScreen } from '@/shared/components/ScrollVisibility';

export function MarketplaceRating({
  id,
  detail = false,
  color,
}: {
  id: string;
  detail?: boolean;
  color?: string;
}) {
  const focused = useIsFocused();
  const { ref, seen } = useSeenOnScreen(id, focused && !detail);
  const { data } = useProviderGoogleReviews(
    focused && (detail || seen) ? id : undefined,
  );
  const rating =
    data?.enabled && (data.rating != null || data.userRatingCount > 0) ? (
      <GoogleRating google={data} color={color} />
    ) : null;
  if (detail) return rating;
  // A measurable anchor is needed even before the rating is known.
  return (
    <View ref={ref} collapsable={false} style={{ minHeight: 1 }}>
      {rating}
    </View>
  );
}

export function useDirectoryGoogle(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['service-directory-google', id],
    enabled,
    queryFn: ({ signal }) =>
      apiRequest<ShopGoogleDetails | null>(
        '/v1/service-directory/' + encodeURIComponent(id) + '/google',
        { signal },
      ),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { persist: false },
  }).data;
}

export function LiveDirectoryCard({
  id,
  children,
}: {
  id: string;
  children: (google?: ShopGoogleDetails | null) => React.ReactNode;
}) {
  const focused = useIsFocused();
  const { ref, seen } = useSeenOnScreen(id, focused);
  const google = useDirectoryGoogle(id, seen);
  return (
    <View ref={ref} collapsable={false}>
      {children(google)}
    </View>
  );
}
