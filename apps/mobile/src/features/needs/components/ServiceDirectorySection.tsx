import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { LiveDirectoryCard, type DirectoryDisplay } from '@/features/services/components/ProviderGoogle';
import { GoogleRating } from '@/shared/components/GoogleRating';
import {
  useServiceDirectory,
  type ServiceDirectoryFilters,
} from '@/shared/api/serviceDirectory';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useTheme } from '@/shared/hooks/useTheme';
import { Button } from '@/shared/components/Button';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';
import { PaginationLoader } from '@/shared/components/PaginationLoader';
import { useSeenOnScreen } from '@/shared/components/ScrollVisibility';
import { SectionHeader } from '@/shared/components/SectionHeader';
import { ProviderCardLayout } from '@/features/services/components/ProviderCard';
import {
  ProviderCardMedia,
  providerThumbnailStyle,
} from '@/features/services/components/ProviderCardMedia';
import { AppIcon } from '@/shared/components/AppIcon';
import { businessDistance } from '@/features/business-profile/businessProfileModel';
import { serviceDirectoryCategoryLabel } from '../directoryPresentation';
import { areaTitle, useServiceArea, type ServiceArea } from '../useServiceArea';
import { DoctorAreaFilter } from './DoctorAreaFilter';
import { MapToggle, ProviderMap, type MapListing } from './ProviderMap';
import { LiveServiceSearch } from './LiveServiceSearch';
import { getAllCategories } from '@/shared/data/services';
import { FilterPills } from '@/shared/components/FilterPills';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '@/shared/navigation/types';

/** Directory contacts are separate from marketplace offers and bookable inventory. */
type Props = { categoryId?: string; treeId?: string; q?: string };
export function ServiceDirectorySection(props: Props) {
  const { area, choose, locating, error } = useServiceArea();
  const [editing, setEditing] = useState(false);
  const [map, setMap] = useState(false);
  const [type, setType] = useState('');
  const { colors, typography } = useTheme();
  const types = props.treeId
    ? getAllCategories().filter(c => c.treeId === props.treeId && !c.parentId)
    : [];
  return (
    <View style={{ gap: 8 }}>
      <SectionHeader title="Directory providers" />
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Button
          title="Location"
          variant="secondary"
          onPress={() => setEditing(!editing)}
        />
        <MapToggle map={map} onChange={setMap} />
      </View>
      <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
        {locating ? 'Locating…' : areaTitle(area) || 'All locations'}
      </Text>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: colors.error }}>
          {error}
        </Text>
      )}
      {editing && (
        <DoctorAreaFilter
          current={area}
          onClose={() => setEditing(false)}
          onApply={choice => {
            choose(choice);
            setEditing(false);
          }}
        />
      )}
      {types.length > 1 && (
        <FilterPills
          activeId={type}
          onChange={setType}
          pills={[
            { id: '', label: 'All categories' },
            ...types.map(c => ({ id: c.id, label: c.name })),
          ]}
        />
      )}
      <DirectoryResults
        {...props}
        categoryId={type || props.categoryId}
        area={area}
        map={map}
      />
    </View>
  );
}

export function DirectoryResults({
  categoryId,
  treeId,
  q,
  area,
  map,
  providers = [],
  empty,
}: Props & {
  area: ServiceArea;
  map: boolean;
  providers?: MapListing[];
  empty?: React.ReactNode;
}) {
  const theme = useTheme(),
    navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { district, ward, locality, point, radiusKm } = area;
  const search = q?.trim().slice(0, 150) ?? '';
  const query = useDebouncedValue(search, 250);
  const filters: ServiceDirectoryFilters = {
    categoryId,
    treeId,
    q: query,
    district,
    ward,
    locality,
    radiusKm,
    ...(point
      ? { sort: 'nearest', lat: point.latitude, lng: point.longitude }
      : {}),
  };
  const directory = useServiceDirectory(filters);
  const { fetchNextPage, hasNextPage, isFetching } = directory;
  const canLoadNextPage = hasNextPage && !isFetching && search === query;
  const loadNextPage = useCallback(() => {
    if (canLoadNextPage) fetchNextPage({ cancelRefetch: false });
  }, [canLoadNextPage, fetchNextPage]);

  const rows = directory.data?.pages.flatMap(page => page.data) ?? [];
  const offer = directory.data?.pages[0]?.googleSearch;
  if (offer && !rows.length && !directory.isError && !q?.trim()) {
    return (
      <LiveServiceSearch
        key={offer.district + '/' + offer.categoryId}
        search={offer}
        map={map}
        providers={providers}
      />
    );
  }
  const ink = { color: theme.colors.textPrimary },
    muted = { color: theme.colors.textSecondary };
  const renderCard = (
    listing: (typeof rows)[number],
    google?: DirectoryDisplay | null,
  ) => (
    <ProviderCardLayout
      health={false}
      key={listing.id}
      name={listing.name}
      nameLines={2}
      media={
        listing.details?.image || google?.photo ? (
          <ProviderCardMedia
            imageUrl={listing.details?.image?.url ?? ''}
            active={false}
            directoryPhoto={google?.photo}
            onDirectoryPhotoError={google?.onPhotoError}
            name={listing.name}
          />
        ) : (
          <View
            style={[
              providerThumbnailStyle,
              styles.initials,
              { backgroundColor: theme.colors.surface },
            ]}
          >
            <AppIcon name="location" size={27} color={theme.colors.primary} />
          </View>
        )
      }
      onPress={() =>
        navigation.navigate('DirectoryServiceProfile', { id: listing.id })
      }
    >
      {listing.rating != null && (
        <Text style={[theme.typography.caption, ink]}>
          {[
            listing.rating.toFixed(1) + ' ★',
            listing.reviewCount != null && listing.reviewCount.toLocaleString('en-IN') +
              (listing.reviewCount === 1 ? ' review' : ' reviews'),
            listing.ratingSourceName,
          ].filter(Boolean).join(' · ')}
        </Text>
      )}
      <GoogleRating google={google} />
      <Text style={[theme.typography.caption, ink]}>
        {serviceDirectoryCategoryLabel(listing)}
      </Text>
      <Text style={[theme.typography.caption, muted]} numberOfLines={2}>
        {[
          ...new Set([
            listing.searchArea || listing.localBody,
            listing.district,
            listing.ward ? 'Ward ' + listing.ward : null,
            businessDistance(listing.distanceKm ?? undefined),
          ]),
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      <Text style={[theme.typography.caption, muted]}>
        Unverified · Availability unknown
      </Text>
      {listing.details?.image && (
        <Text style={[theme.typography.caption, muted]}>
          {listing.details.image.author} · {listing.details.image.license}
        </Text>
      )}
    </ProviderCardLayout>
  );
  const card = (listing: (typeof rows)[number]) =>
    directory.data?.pages[0]?.googleAvailable &&
    listing.latitude != null &&
    listing.longitude != null ? (
      <LiveDirectoryCard key={listing.id} id={listing.id} listing={listing}>
        {google => renderCard(listing, google)}
      </LiveDirectoryCard>
    ) : (
      renderCard(listing)
    );
  const showMap =
    map &&
    (providers.length > 0 ||
      rows.length > 0 ||
      (!directory.isPending && !directory.isError));
  const nextOffset = directory.data?.pages.at(-1)?.nextOffset;

  return (
    <View style={{ gap: 12 }}>
      {directory.isPending ? (
        <ActivityIndicator accessibilityLabel="Loading directory providers" />
      ) : directory.isError && !directory.isFetchNextPageError ? (
        <DirectoryFeedback
          kind="error"
          title={
            directory.data
              ? 'Directory couldn’t be refreshed'
              : 'Services couldn’t be loaded'
          }
          description="Try again to see the providers for your search."
          actionLabel="Try again"
          onAction={() => {
            if (!directory.isFetching) directory.refetch();
          }}
        />
      ) : null}
      {rows.some(row => row.sourceName?.includes('OpenStreetMap')) && (
        <Text style={[theme.typography.caption, muted]}>
          © OpenStreetMap contributors · ODbL
        </Text>
      )}
      {showMap ? (
        <ProviderMap
          entries={[
            ...providers,
            ...rows.map(listing => ({
              id: 'directory-' + listing.id,
              name: listing.name,
              location: listing,
              card: () => card(listing),
            })),
          ]}
        />
      ) : !map ? (
        rows.map(card)
      ) : null}
      {!map &&
        !rows.length &&
        !providers.length &&
        !directory.isPending &&
        !directory.isError &&
        (empty === undefined ? (
          <DirectoryFeedback
            kind="empty"
            title="No services match yet"
            description="Try another category, search term, or location."
          />
        ) : (
          empty
        ))}
      {directory.isFetchingNextPage ? (
        <View style={styles.paginationSlot}>
          <PaginationLoader label="Loading more providers…" />
        </View>
      ) : directory.hasNextPage && directory.isFetchNextPageError ? (
        <DirectoryFeedback
          kind="error"
          title="More providers couldn’t be loaded"
          description="You can keep browsing the results already here."
          actionLabel="Try again"
          onAction={loadNextPage}
          compact
        />
      ) : map && directory.hasNextPage ? (
        <Button
          title="Show more on map"
          disabled={!canLoadNextPage}
          onPress={loadNextPage}
          variant="secondary"
        />
      ) : !map && canLoadNextPage && !directory.isError ? (
        <DirectoryNextPageMarker
          key={JSON.stringify([filters, nextOffset])}
          onVisible={loadNextPage}
        />
      ) : null}
    </View>
  );
}

// Observe the directory footer itself even when more sections follow it.
function DirectoryNextPageMarker({ onVisible }: { onVisible: () => void }) {
  const { ref, seen } = useSeenOnScreen('directory-next-page', true);
  useEffect(() => {
    if (seen) onVisible();
  }, [onVisible, seen]);

  return (
    <View
      ref={ref}
      testID="directory-pagination-marker"
      collapsable={false}
      style={styles.paginationMarker}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },

  initials: { alignItems: 'center', justifyContent: 'center' },
  paginationSlot: { minHeight: 54, justifyContent: 'center' },
  paginationMarker: { height: 1 },
});
