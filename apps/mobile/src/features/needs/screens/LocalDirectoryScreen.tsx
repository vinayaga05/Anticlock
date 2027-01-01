import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  useDirectoryPracticeAvailability,
  useLocalDirectory,
  type DirectoryKind,
  type DirectoryListing,
} from '@/shared/api/localDirectory';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import type { RootStackParamList } from '@/shared/navigation/types';
import { DirectoryDoctorCard } from '../components/DirectoryDoctorCard';
import { DoctorAreaFilter } from '../components/DoctorAreaFilter';
import type { LocationPickerHandle } from '@/shared/location/LocationPicker';
import {
  DirectoryContacts,
  DirectoryRating,
  DirectorySources,
  ratingLabel,
} from '../components/DirectoryListingInfo';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';
import { FilterPills } from '@/shared/components/FilterPills';
import { PaginationLoader } from '@/shared/components/PaginationLoader';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { SearchBar } from '@/shared/components/SearchBar';
import { ScrollVisibility, useScrollVisibility } from '@/shared/components/ScrollVisibility';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useTheme } from '@/shared/hooks/useTheme';

const kinds = [
  { id: 'all', label: 'All listings' },
  { id: 'business', label: 'Shops and services' },
  { id: 'practice', label: 'Doctors' },
];

const emptyFilters = { district: '', ward: '', category: '' };

function locationLabel(listing: DirectoryListing) {
  return [
    ...new Set(
      [listing.searchArea, listing.localBody, listing.district].filter(Boolean),
    ),
  ].join(', ');
}

function categoryLabel(listing: DirectoryListing) {
  return listing.subcategory || listing.category || 'Business';
}

function DirectoryFilters({
  value,
  onApply,
  onClose,
}: {
  value: typeof emptyFilters;
  onApply: (filters: typeof emptyFilters) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [draft, setDraft] = useState(value);
  const [locationOpen, setLocationOpen] = useState(false);
  const areaPicker = useRef<LocationPickerHandle>(null);
  const closeLocation = () => setLocationOpen(false);
  const locationTitle = [draft.district, draft.ward && `Ward ${draft.ward}`]
    .filter(Boolean)
    .join(' · ');
  const apply = () => {
    Keyboard.dismiss();
    onApply({
      district: draft.district.trim(),
      ward: draft.ward.trim(),
      category: draft.category.trim(),
    });
  };

  return (
    <Modal
      visible
      animationType="slide"
      onRequestClose={() => {
        if (areaPicker.current) areaPicker.current.requestBack();
        else if (locationOpen) closeLocation();
        else onClose();
      }}
    >
      {locationOpen ? (
        <DoctorAreaFilter
          presentation="inline"
          pickerRef={areaPicker}
          current={{
            district: draft.district || undefined,
            ward: draft.ward || undefined,
          }}
          canSelect={node => node.kind === 'district' || node.kind === 'ward'}
          onClose={closeLocation}
          onApply={area => {
            setDraft(current => ({
              ...current,
              district: area.district ?? '',
              ward: area.ward ?? '',
            }));
            closeLocation();
          }}
        />
      ) : (
        <ScreenContainer
          scrollable
          tabAware={false}
          edges={['top', 'left', 'right', 'bottom']}
        >
          <Text
            accessibilityRole="header"
            style={[
              theme.typography.section,
              { color: theme.colors.textPrimary },
            ]}
          >
            Directory filters
          </Text>
          <Button
            title={locationTitle || 'Location'}
            icon="map-pin"
            variant="secondary"
            onPress={() => {
              Keyboard.dismiss();
              setLocationOpen(true);
            }}
          />
          <View style={styles.field}>
            <Text
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textPrimary },
              ]}
            >
              Category
            </Text>
            <TextInput
              value={draft.category}
              onChangeText={text =>
                setDraft(current => ({ ...current, category: text }))
              }
              accessibilityLabel="Category"
              placeholder="e.g. Food and drink"
              placeholderTextColor={theme.colors.textTertiary}
              returnKeyType="search"
              maxLength={100}
              onSubmitEditing={apply}
              style={[
                theme.typography.body,
                styles.input,
                {
                  color: theme.colors.textPrimary,
                  borderColor: theme.colors.border,
                  borderRadius: theme.radius.md,
                },
              ]}
            />
          </View>
          <View style={styles.actions}>
            <Button title="Apply filters" onPress={apply} />
            <Button title="Cancel" variant="ghost" onPress={onClose} />
          </View>
        </ScreenContainer>
      )}
    </Modal>
  );
}

function ListingCard({
  listing,
  onPress,
}: {
  listing: DirectoryListing;
  onPress: () => void;
}) {
  const theme = useTheme();
  const rating = ratingLabel(listing);
  return (
    <Card elevated={false} onPress={onPress} style={styles.listingCard}>
      <View
        style={[
          styles.listingIcon,
          { backgroundColor: theme.colors.primarySoft },
        ]}
      >
        <AppIcon name="store" size={22} color={theme.colors.primary} />
      </View>
      <View style={styles.listingText}>
        <Text
          style={[
            theme.typography.section,
            { color: theme.colors.textPrimary },
          ]}
        >
          {listing.name}
        </Text>
        <Text
          style={[
            theme.typography.bodySmall,
            { color: theme.colors.textSecondary },
          ]}
        >
          {categoryLabel(listing)}
        </Text>
        <Text
          style={[
            theme.typography.bodySmall,
            { color: theme.colors.textSecondary },
          ]}
        >
          {locationLabel(listing)}
          {listing.ward != null ? `, Ward ${listing.ward}` : ''}
        </Text>
        {listing.address ? (
          <Text
            numberOfLines={2}
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            {listing.address}
          </Text>
        ) : null}
        {rating ? (
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.primary },
            ]}
          >
            {rating}
          </Text>
        ) : null}
      </View>
      <AppIcon
        name="chevron-right"
        size={18}
        color={theme.colors.textTertiary}
      />
    </Card>
  );
}

function ListingDetails({
  listing,
  onClose,
}: {
  listing: DirectoryListing;
  onClose: () => void;
}) {
  const theme = useTheme();
  const rating = ratingLabel(listing);
  const city = locationLabel(listing);
  const ward = listing.ward != null ? `Ward ${listing.ward}` : '';
  const code = listing.wardCode != null ? `LGD ${listing.wardCode}` : '';

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <ScreenContainer
        scrollable
        tabAware={false}
        edges={['top', 'left', 'right', 'bottom']}
      >
        <View style={styles.detailHeader}>
          <Text
            accessibilityRole="header"
            style={[
              theme.typography.section,
              styles.listingText,
              { color: theme.colors.textPrimary },
            ]}
          >
            {listing.name}
          </Text>
          <Button
            variant="icon"
            icon="close"
            accessibilityLabel="Close listing"
            onPress={onClose}
          />
        </View>
        <Card elevated={false} style={styles.group}>
          <Text
            style={[theme.typography.body, { color: theme.colors.textPrimary }]}
          >
            {categoryLabel(listing)}
          </Text>
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            {city}
          </Text>
          {ward || code ? (
            <Text
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textSecondary },
              ]}
            >
              {[ward, code].filter(Boolean).join(', ')}
            </Text>
          ) : null}
          {listing.address ? (
            <Text
              selectable
              style={[
                theme.typography.body,
                { color: theme.colors.textPrimary },
              ]}
            >
              {listing.address}
            </Text>
          ) : null}
          {listing.phone || listing.email ? (
            <Text
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textSecondary },
              ]}
            >
              Business contact
            </Text>
          ) : null}
          <DirectoryContacts listing={listing} />
        </Card>
        {rating ? (
          <Card elevated={false} style={styles.group}>
            <Text
              style={[
                theme.typography.section,
                { color: theme.colors.textPrimary },
              ]}
            >
              Customer rating
            </Text>
            <DirectoryRating listing={listing} />
          </Card>
        ) : null}
        <Card elevated={false} style={styles.group}>
          <Text
            style={[
              theme.typography.section,
              { color: theme.colors.textPrimary },
            ]}
          >
            Sources and licenses
          </Text>
          <DirectorySources listing={listing} />
        </Card>
      </ScreenContainer>
    </Modal>
  );
}

export function LocalDirectoryScreen() {
  const visibility = useScrollVisibility();
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const theme = useTheme();
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim(), 250);
  const [kind, setKind] = useState<DirectoryKind>();
  const [filters, setFilters] = useState(emptyFilters);
  const [showFilters, setShowFilters] = useState(false);
  const [selected, setSelected] = useState<DirectoryListing>();
  const { data: practicesAvailable } = useDirectoryPracticeAvailability();
  const activeKind = practicesAvailable ? kind : undefined;
  const results = useLocalDirectory({ q, kind: activeKind, ...filters });
  const waitingForSearch = q !== search.trim();
  const listings = useMemo(
    () =>
      waitingForSearch
        ? []
        : results.data?.pages.flatMap(page => page.data) ?? [],
    [results.data, waitingForSearch],
  );
  const activeFilters = [
    filters.district,
    filters.ward ? `Ward ${filters.ward}` : '',
    filters.category,
  ].filter(Boolean);
  const initialError = results.isError && !results.data;
  const hasSearchFilters = Boolean(q || activeKind || activeFilters.length);
  const clearLocationFilters = () => {
    setFilters(emptyFilters);
    setShowFilters(false);
  };
  const browseAllListings = () => {
    setSearch('');
    setKind(undefined);
    clearLocationFilters();
  };
  const loadMore = () => {
    if (!listings.length || !results.hasNextPage || results.isFetching) return;
    void results.fetchNextPage({ cancelRefetch: false });
  };

  return (
    <ScreenContainer
      tabAware={false}
      contentStyle={styles.screen}
      edges={['left', 'right', 'bottom']}
    >
      <SearchBar
        value={search}
        onChangeText={value => setSearch(value.slice(0, 150))}
        placeholder="Search the local directory"
        showVoiceControls={false}
      />
      {practicesAvailable ? (
        <FilterPills
          pills={kinds}
          activeId={activeKind ?? 'all'}
          onChange={id =>
            setKind(id === 'business' || id === 'practice' ? id : undefined)
          }
        />
      ) : null}
      <View style={styles.filters}>
        <Button
          icon="settings"
          title="District, ward and category"
          variant="secondary"
          onPress={() => setShowFilters(!showFilters)}
        />
        {activeFilters.length ? (
          <Button
            title="Clear"
            variant="ghost"
            accessibilityLabel="Clear directory filters"
            onPress={clearLocationFilters}
          />
        ) : null}
      </View>
      {activeFilters.length ? (
        <Text
          style={[
            theme.typography.bodySmall,
            { color: theme.colors.textSecondary },
          ]}
        >
          {activeFilters.join(' · ')}
        </Text>
      ) : null}
      {showFilters ? (
        <DirectoryFilters
          value={filters}
          onApply={value => {
            setFilters(value);
            setShowFilters(false);
          }}
          onClose={() => setShowFilters(false)}
        />
      ) : null}
      <ScrollVisibility.Provider value={visibility.listeners}>
        <FlatList
          onScroll={visibility.notify}
          onContentSizeChange={visibility.notify}
          data={listings}
          style={styles.screen}
          contentContainerStyle={styles.results}
          keyboardShouldPersistTaps="handled"
          keyExtractor={listing => listing.id}
          renderItem={({ item }) =>
            item.kind === 'practice' ? (
              <DirectoryDoctorCard
                listing={item}
                onPress={() => {
                  Keyboard.dismiss();
                  navigation.navigate('DirectoryDoctorProfile', {
                    listing: item,
                  });
                }}
              />
            ) : (
              <ListingCard
                listing={item}
                onPress={() => {
                  Keyboard.dismiss();
                  setSelected(item);
                }}
              />
            )
          }
          refreshing={results.isRefetching && !results.isFetchingNextPage}
          onRefresh={() => void results.refetch()}
          onEndReached={() => {
            if (!results.isFetchNextPageError) loadMore();
          }}
          onEndReachedThreshold={0.35}
          ListEmptyComponent={
            waitingForSearch || results.isPending ? (
              <ActivityIndicator
                accessibilityLabel="Searching directory"
                color={theme.colors.primary}
                style={styles.loading}
              />
            ) : initialError ? (
              <DirectoryFeedback
                kind="error"
                title="The directory couldn’t be loaded"
                description="Try again to browse local listings."
                actionLabel="Retry"
                onAction={() => void results.refetch()}
              />
            ) : (
              <DirectoryFeedback
                kind="empty"
                title={hasSearchFilters ? 'No listings match yet' : 'No listings available yet'}
                description={hasSearchFilters
                  ? 'Try a broader search or browse all listings.'
                  : 'Search by name or choose a different area.'}
                actionLabel={hasSearchFilters ? 'Browse all listings' : undefined}
                onAction={hasSearchFilters ? browseAllListings : undefined}
              />
            )
          }
          ListFooterComponent={
            listings.length > 0 && results.isFetchingNextPage ? (
              <PaginationLoader label="Loading more listings…" />
            ) : listings.length > 0 && results.hasNextPage && results.isFetchNextPageError ? (
              <DirectoryFeedback
                kind="error"
                compact
                title="More listings couldn’t be loaded"
                actionLabel={results.isFetching ? undefined : 'Retry'}
                onAction={loadMore}
              />
            ) : null
          }
        />
      </ScrollVisibility.Provider>
      {selected ? (
        <ListingDetails
          listing={selected}
          onClose={() => setSelected(undefined)}
        />
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  results: { gap: 10, paddingBottom: 12 },
  filters: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  group: { gap: 8 },
  field: { gap: 4 },
  input: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  listingCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  listingIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listingText: { flex: 1, gap: 4 },
  detailHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  loading: { paddingVertical: 24 },
});
