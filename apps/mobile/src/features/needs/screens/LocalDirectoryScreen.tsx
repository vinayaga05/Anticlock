import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Linking,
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
import { getApiBaseUrl } from '@/shared/api/config';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { EmptyState } from '@/shared/components/EmptyState';
import { FilterPills } from '@/shared/components/FilterPills';
import { PressableScale } from '@/shared/components/PressableScale';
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

const licenseLinks: Record<string, string> = {
  'ODbL-1.0': 'https://opendatacommons.org/licenses/odbl/1-0/',
  'CDLA-Permissive-2.0': 'https://cdla.dev/permissive-2-0/',
  'Apache-2.0': 'https://www.apache.org/licenses/LICENSE-2.0',
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
};

function locationLabel(listing: DirectoryListing) {
  return [
    ...new Set(
      [listing.searchArea, listing.localBody, listing.district].filter(Boolean),
    ),
  ].join(', ');
}

function categoryLabel(listing: DirectoryListing) {
  return (
    listing.subcategory ||
    listing.category ||
    (listing.kind === 'practice' ? 'Doctor' : 'Business')
  );
}

function ratingLabel(listing: DirectoryListing) {
  if (listing.rating == null) return null;
  const count = listing.reviewCount;
  const score = `${listing.rating.toFixed(1)} / 5`;
  return count == null
    ? score
    : `${score} (${count} ${count === 1 ? 'review' : 'reviews'})`;
}

function webLink(value: string | null) {
  try {
    const url = new URL(value?.trim() ?? '');
    if (
      url.hostname &&
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password
    ) {
      return url;
    }
  } catch {
    // A missing or invalid source is shown without a link.
  }
  return undefined;
}

function openLink(url: string) {
  void Linking.openURL(url).catch(() =>
    Alert.alert('Could not open', 'Please try again.'),
  );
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

export function ListingCard({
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
        <AppIcon
          name={listing.kind === 'practice' ? 'doctor' : 'store'}
          size={22}
          color={theme.colors.primary}
        />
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

export function ListingDetails({
  listing,
  onClose,
}: {
  listing: DirectoryListing;
  onClose: () => void;
}) {
  const theme = useTheme();
  const source = webLink(listing.sourceUrl);
  const additionalSources = (listing.sourceLinks ?? [])
    .map(webLink)
    .filter(url => url && url.href !== source?.href);
  const ratingSource = webLink(listing.ratingSourceUrl);
  const rating = ratingLabel(listing);
  const city = locationLabel(listing);
  const numbers = (listing.phone ?? '')
    .split('|')
    .map(value => value.trim())
    .filter(Boolean);
  const emails = (listing.email ?? '')
    .split('|')
    .map(value => value.trim())
    .filter(Boolean);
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
              {listing.kind === 'practice'
                ? 'Practice contact'
                : 'Business contact'}
            </Text>
          ) : null}
          {[...new Set(numbers)].map(number => {
            const phone = number.replace(/[^\d+]/g, '');
            return /^\+?\d{6,15}$/.test(phone) ? (
              <DetailLink key={number} label={number} url={`tel:${phone}`} />
            ) : (
              <Text
                selectable
                key={number}
                style={{ color: theme.colors.textPrimary }}
              >
                {number}
              </Text>
            );
          })}
          {[...new Set(emails)].map(email =>
            /^[^\s@?&#|:]+@[^\s@?&#|:]+\.[^\s@?&#|:]+$/.test(email) ? (
              <DetailLink key={email} label={email} url={`mailto:${email}`} />
            ) : (
              <Text
                selectable
                key={email}
                style={{ color: theme.colors.textPrimary }}
              >
                {email}
              </Text>
            ),
          )}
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
            <Text
              style={[
                theme.typography.body,
                { color: theme.colors.textPrimary },
              ]}
            >
              {rating}
            </Text>
            {ratingSource ? (
              <DetailLink
                label={
                  listing.ratingSourceName ??
                  `Rating source (${ratingSource.hostname})`
                }
                url={ratingSource.toString()}
              />
            ) : null}
            {listing.ratingLicense ? (
              <LicenseLink license={listing.ratingLicense} />
            ) : null}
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
          {source ? (
            <DetailLink label={listing.sourceName} url={source.toString()} />
          ) : (
            <Text style={{ color: theme.colors.textSecondary }}>
              {listing.sourceName}
            </Text>
          )}
          {[
            ...new Set(
              additionalSources.flatMap(url => (url ? [url.href] : [])),
            ),
          ].map(url => (
            <DetailLink label={new URL(url).hostname} url={url} key={url} />
          ))}
          {listing.license ? <LicenseLink license={listing.license} /> : null}
          {listing.license === 'ODbL-1.0' ? (
            <DetailLink
              label="ODbL listings export"
              url={`${getApiBaseUrl()}/v1/local-directory?license=ODbL-1.0&limit=50&offset=0`}
            />
          ) : null}
          {listing.sourceName.includes('OpenStreetMap') ? (
            <DetailLink
              label="© OpenStreetMap contributors"
              url="https://www.openstreetmap.org/copyright"
            />
          ) : null}
          {listing.sourceName.includes('Overture') ? (
            <DetailLink
              label="Overture Maps attribution"
              url="https://docs.overturemaps.org/attribution/"
            />
          ) : null}
        </Card>
      </ScreenContainer>
    </Modal>
  );
}

function LicenseLink({ license }: { license: string }) {
  const theme = useTheme();
  const url = Object.hasOwn(licenseLinks, license)
    ? licenseLinks[license]
    : undefined;
  return url ? (
    <DetailLink label={license} url={url} />
  ) : (
    <Text
      style={[
        theme.typography.bodySmall,
        { color: theme.colors.textSecondary },
      ]}
    >
      {license}
    </Text>
  );
}

function DetailLink({ label, url }: { label: string; url: string }) {
  const theme = useTheme();
  return (
    <PressableScale
      accessibilityRole="link"
      accessibilityLabel={label}
      style={styles.detailLink}
      onPress={() => openLink(url)}
    >
      <Text style={[theme.typography.body, { color: theme.colors.primary }]}>
        {label}
      </Text>
    </PressableScale>
  );
}

export function LocalDirectoryScreen() {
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
        renderItem={({ item }) => (
          <ListingCard
            listing={item}
            onPress={() => {
              Keyboard.dismiss();
              setSelected(item);
            }}
          />
        )}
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
  detailLink: { minHeight: 44, justifyContent: 'center' },
  loading: { paddingVertical: 24 },
});
