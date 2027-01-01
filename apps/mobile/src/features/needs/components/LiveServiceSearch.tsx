import React from 'react';
import { ActivityIndicator, Alert, Linking, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { ProviderCardMedia } from '@/features/services/components/ProviderCardMedia';
import { useSeenOnScreen } from '@/shared/components/ScrollVisibility';
import type { ShopGoogleDetails } from '@anticlock/contracts';
import { useQuery } from '@tanstack/react-query';
import type { GoogleServiceMatch, ServiceDirectoryPage } from '@anticlock/contracts';
import { apiRequest } from '@/shared/api/client';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';
import { googleScore } from '@/shared/components/GoogleRating';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProviderCardLayout } from '@/features/services/components/ProviderCard';
import { ProviderMap, type MapListing } from './ProviderMap';

function openLink(url: string) {
  if (url.startsWith('https://')) {
    void Linking.openURL(url).catch(() => Alert.alert('Unable to open link'));
  }
}

function Photo({ place }: { place: GoogleServiceMatch }) {
  const focused = useIsFocused();
  const { ref, seen } = useSeenOnScreen(place.placeId, focused);
  const { data } = useQuery({
    queryKey: ['live-service-photo', place.placeId],
    enabled: focused && seen && !!place.hasPhoto,
    queryFn: ({ signal }) => apiRequest<ShopGoogleDetails['photo']>(
      '/v1/service-directory/google-search/photo?placeId=' + encodeURIComponent(place.placeId), { signal }),
    staleTime: Infinity, gcTime: 0, retry: false, retryOnMount: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    meta: { persist: false },
  });
  return <View ref={ref} collapsable={false}>
    <ProviderCardMedia name={place.name} imageUrl="" active={false}
      directoryPhoto={data ? { ...data, googleMapsUri: place.googleMapsUri } : null} />
  </View>;
}

export function LiveServiceSearch({
  search, map, providers,
}: {
  search: NonNullable<ServiceDirectoryPage['googleSearch']>;
  map: boolean;
  providers: MapListing[];
}) {
  const { colors, typography } = useTheme();
  const focused = useIsFocused();
  const results = useQuery({
    queryKey: ['live-google-services', search],
    enabled: focused,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { persist: false },
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      apiRequest<{ data: GoogleServiceMatch[] }>(
        '/v1/service-directory/google-search?' + new URLSearchParams(search),
        { signal },
      ),
  });
  const loading = results.isPending || results.isFetching;
  const matches = results.isError || loading ? [] : results.data?.data ?? [];
  const muted = [typography.bodySmall, { color: colors.textSecondary }];
  const card = (place: GoogleServiceMatch) => (
    <ProviderCardLayout
      key={place.placeId}
      health={false}
      name={place.name}
      nameLines={2}
      accessibilityLabel={`Open ${place.name} in Google Maps`}
      media={<Photo place={place} />}
      onPress={() => openLink(place.googleMapsUri)}
    >
      <Text style={muted}>{place.address}</Text>
      <Text style={[typography.bodySmall, { color: colors.textPrimary }]}>
        {[googleScore(place), 'Google Maps ↗'].filter(Boolean).join(' · ')}
      </Text>
      {place.attributions.map(({ provider, uri }, index) => (
        <Text
          key={index}
          style={muted}
          accessibilityRole={uri ? 'link' : undefined}
          onPress={uri ? event => { event.stopPropagation(); openLink(uri); } : undefined}
        >
          {provider}
        </Text>
      ))}
    </ProviderCardLayout>
  );
  return (
    <View style={{ gap: 12 }}>
      {loading ? (
        <ActivityIndicator accessibilityLabel="Loading Google listings" />
      ) : results.isError ? (
        <DirectoryFeedback
          kind="error"
          title={`Couldn’t search Google Maps in ${search.district}`}
          description="Try again to look up providers in this district."
          actionLabel="Retry Google Maps"
          onAction={() => {
            results.refetch();
          }}
        />
      ) : matches.length ? (
        <Text style={muted}>{`Google Maps · ${search.district}`}</Text>
      ) : results.data ? (
        <DirectoryFeedback
          kind="empty"
          title={`No Google Maps matches in ${search.district}`}
          description="Try another service or a nearby location."
        />
      ) : null}
      {map ? (
        !!(providers.length || matches.length) && (
          <ProviderMap entries={[
            ...providers,
            ...matches.map(place => ({
              id: 'google-' + place.placeId,
              name: place.name,
              location: place,
              card: () => card(place),
            })),
          ]} />
        )
      ) : matches.map(card)}
    </View>
  );
}
