import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import type { ServiceDirectoryRecord, ShopGoogleDetails } from '@anticlock/contracts';
import { apiRequest } from '@/shared/api/client';
import { useProviderGoogleReviews } from '@/shared/api/marketplaceHooks';
import { GoogleRating } from '@/shared/components/GoogleRating';
import { useSeenOnScreen } from '@/shared/components/ScrollVisibility';
import { ProviderRatingAndPhotoCredit, type ProviderPhotoCredit } from './ProviderPhotoAttribution';

export function MarketplaceRating({
  id,
  detail = false,
  color,
  photoCredit,
}: {
  id: string;
  detail?: boolean;
  color?: string;
  photoCredit?: ProviderPhotoCredit;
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
  const content = photoCredit ? (
    <ProviderRatingAndPhotoCredit rating={rating} googleRatingShown={Boolean(rating)} photo={photoCredit} />
  ) : rating;
  // A measurable anchor is needed even before the rating is known.
  return (
    <View ref={ref} collapsable={false} style={{ minHeight: 1 }}>
      {content}
    </View>
  );
}

type DirectorySnapshot = Pick<ServiceDirectoryRecord, 'googleDetails' | 'googleLookupNeeded'>;
export type DirectoryDisplay = ShopGoogleDetails & { onPhotoError?: () => void };

export function useDirectoryGoogle(
  id: string, enabled: boolean, listing?: DirectorySnapshot,
): DirectoryDisplay | null | undefined {
  const saved = listing?.googleDetails;
  const [failure, setFailure] = useState<{ id: string; revision: string }>();
  const failedPhoto = failure?.id === id ? failure.revision : undefined;
  const lookup = !!failedPhoto || listing?.googleLookupNeeded !== false;
  const { data } = useQuery({
    queryKey: ['service-directory-google', id, failedPhoto],
    enabled: enabled && lookup,
    queryFn: ({ signal }) =>
      apiRequest<ShopGoogleDetails | null>(
        '/v1/service-directory/' + encodeURIComponent(id) + '/google' +
          (failedPhoto ? '?failedPhoto=' + encodeURIComponent(failedPhoto) : ''),
        { signal },
      ),
    placeholderData: (previous, query) =>
      failedPhoto && query?.queryKey[1] === id ? previous : undefined,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { persist: false },
  });
  // A partial response can be displayed while the API fills the missing fields.
  const result = lookup && data !== undefined ? data : saved;
  const revision = result?.photo?.revision;
  if (!result || !revision || failedPhoto) return result;
  return { ...result, onPhotoError: () => setFailure({ id, revision }) };
}

export function LiveDirectoryCard({
  id,
  listing,
  children,
  onGoogleRating,
}: {
  id: string;
  listing?: DirectorySnapshot;
  children: (google?: DirectoryDisplay | null) => React.ReactNode;
  onGoogleRating?: (id: string, rating: number) => void;
}) {
  const focused = useIsFocused();
  const { ref, seen } = useSeenOnScreen(id, focused);
  const google = useDirectoryGoogle(id, focused && seen, listing);
  const rating = google?.rating;
  useEffect(() => {
    if (rating != null && Number.isFinite(rating)) onGoogleRating?.(id, rating);
  }, [id, onGoogleRating, rating]);
  return (
    <View ref={ref} collapsable={false}>
      {children(google)}
    </View>
  );
}
