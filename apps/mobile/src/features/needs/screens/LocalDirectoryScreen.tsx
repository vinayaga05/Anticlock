import React, { useMemo, useState } from 'react';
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
import {
  DirectoryContacts,
  DirectoryRating,
  DirectorySources,
  ratingLabel,
} from '../components/DirectoryListingInfo';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { EmptyState } from '@/shared/components/EmptyState';
import { FilterPills } from '@/shared/components/FilterPills';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { SearchBar } from '@/shared/components/SearchBar';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useTheme } from '@/shared/hooks/useTheme';

const kinds = [
  { id: 'all', label: 'All listings' },
  { id: 'business', label: 'Shops and services' },
  { id: 'practice', label: 'Doctors' },
];

const fields = [
  { key: 'district', label: 'District', placeholder: 'e.g. Chennai' },
  { key: 'ward', label: 'Ward number or LGD code', placeholder: 'e.g. 179' },
  { key: 'category', label: 'Category', placeholder: 'e.g. Food and drink' },
] as const;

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
  const apply = () => {
    Keyboard.dismiss();
    onApply({
      district: draft.district.trim(),
      ward: draft.ward.trim(),
      category: draft.category.trim(),
    });
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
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
        {fields.map(({ key, label, placeholder }) => (
          <View key={key} style={styles.field}>
            <Text
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textPrimary },
              ]}
            >
              {label}
            </Text>
            <TextInput
              value={draft[key]}
              onChangeText={text =>
                setDraft(current => ({ ...current, [key]: text }))
              }
              accessibilityLabel={label}
              placeholder={placeholder}
              placeholderTextColor={theme.colors.textTertiary}
              keyboardType={key === 'ward' ? 'number-pad' : 'default'}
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
        ))}
        <View style={styles.actions}>
          <Button title="Apply filters" onPress={apply} />
          <Button title="Cancel" variant="ghost" onPress={onClose} />
        </View>
      </ScreenContainer>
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
            onPress={() => {
              setFilters(emptyFilters);
              setShowFilters(false);
            }}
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
      <FlatList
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
        ListEmptyComponent={
          waitingForSearch || results.isPending ? (
            <ActivityIndicator
              accessibilityLabel="Searching directory"
              color={theme.colors.primary}
              style={styles.loading}
            />
          ) : initialError ? (
            <EmptyState
              title="Could not load the directory"
              actionLabel="Retry"
              onAction={() => void results.refetch()}
            />
          ) : (
            <EmptyState
              title="No matching listings"
              description="Try another search or clear your location filters."
            />
          )
        }
        ListFooterComponent={
          listings.length && results.hasNextPage ? (
            <Button
              title={
                results.isFetchNextPageError
                  ? 'Retry loading more'
                  : 'Load more'
              }
              variant="secondary"
              disabled={results.isFetching}
              loading={results.isFetchingNextPage}
              onPress={() => void results.fetchNextPage()}
            />
          ) : null
        }
      />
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
