import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { LiveDirectoryCard } from '@/features/services/components/ProviderGoogle';
import { GoogleRating } from '@/shared/components/GoogleRating';
import {
  directoryRecordLabel,
  type ShopGoogleDetails,
} from '@anticlock/contracts';
import { useServiceDirectory } from '@/shared/api/serviceDirectory';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useTheme } from '@/shared/hooks/useTheme';
import { Button } from '@/shared/components/Button';
import { SectionHeader } from '@/shared/components/SectionHeader';
import { ProviderCardLayout } from '@/features/services/components/ProviderCard';
import {
  ProviderCardMedia,
  providerThumbnailStyle,
} from '@/features/services/components/ProviderCardMedia';
import { AppIcon } from '@/shared/components/AppIcon';
import { businessDistance } from '@/features/business-profile/businessProfileModel';
import { areaTitle, useServiceArea, type ServiceArea } from '../useServiceArea';
import { DoctorAreaFilter } from './DoctorAreaFilter';
import { MapToggle, ProviderMap, type MapListing } from './ProviderMap';
import { getAllCategories } from '@/shared/data/services';
import { FilterPills } from '@/shared/components/FilterPills';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '@/shared/navigation/types';

/** Directory contacts are separate from marketplace offers and bookable inventory. */
type Props = { categoryId?: string; treeId?: string; q?: string };
export function ServiceDirectorySection(props: Props) {
  const { area, choose, current, locating, error } = useServiceArea();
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
          onCurrent={() => {
            current();
            setEditing(false);
          }}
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
  const query = useDebouncedValue(q?.trim().slice(0, 150) ?? '', 250);
  const directory = useServiceDirectory({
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
  });
  const rows = directory.data?.pages.flatMap(page => page.data) ?? [];
  const ink = { color: theme.colors.textPrimary },
    muted = { color: theme.colors.textSecondary };
  const renderCard = (
    listing: (typeof rows)[number],
    google?: ShopGoogleDetails | null,
  ) => (
    <ProviderCardLayout
      health={false}
      key={listing.id}
      name={listing.name}
      nameLines={2}
      media={
        google?.photo ? (
          <ProviderCardMedia
            imageUrl=""
            active={false}
            directoryPhoto={google.photo}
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
      <GoogleRating google={google} />
      <Text style={[theme.typography.caption, ink]}>
        {listing.category || directoryRecordLabel(listing.details)}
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
    </ProviderCardLayout>
  );
  const card = (listing: (typeof rows)[number]) =>
    directory.data?.pages[0]?.googleAvailable &&
    listing.latitude != null &&
    listing.longitude != null ? (
      <LiveDirectoryCard key={listing.id} id={listing.id}>
        {google => renderCard(listing, google)}
      </LiveDirectoryCard>
    ) : (
      renderCard(listing)
    );
  return (
    <View style={{ gap: 12 }}>
      {directory.isPending ? (
        <ActivityIndicator accessibilityLabel="Loading directory providers" />
      ) : directory.isError ? (
        <Button
          title="Retry directory"
          onPress={() => void directory.refetch()}
        />
      ) : null}
      {map ? (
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
      ) : (
        rows.map(card)
      )}
      {!map &&
        !rows.length &&
        !providers.length &&
        !directory.isPending &&
        !directory.isError &&
        (empty === undefined ? (
          <Text style={muted}>No matching services</Text>
        ) : (
          empty
        ))}
      {!!rows.length && (
        <Text style={[theme.typography.caption, muted]}>
          © OpenStreetMap contributors · ODbL
        </Text>
      )}

      {directory.hasNextPage && (
        <Button
          title={
            directory.isFetchingNextPage
              ? 'Loading…'
              : directory.isFetchNextPageError
              ? 'Retry'
              : 'Load more'
          }
          disabled={directory.isFetchingNextPage}
          onPress={() => void directory.fetchNextPage()}
          variant="secondary"
        />
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },

  initials: { alignItems: 'center', justifyContent: 'center' },
});
