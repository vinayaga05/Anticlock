import React, { useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  Keyboard,
  Linking,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';
import { PaginationLoader } from '@/shared/components/PaginationLoader';
import { PressableScale } from '@/shared/components/PressableScale';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { SearchBar } from '@/shared/components/SearchBar';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme';
import {
  JOB_FINDER_URL,
  useJobSearch,
  type JobListing,
  type JobSearchFilters,
} from '../jobsApi';

const scene = require('../../../../assets/jobs/knock-jobs-scene.webp');

type Props = {
  initialQuery?: string;
  initialLocation?: string;
  onBack: () => void;
  onExplore: () => void;
  onApplications: () => void;
  onJob: (job: JobListing) => void;
  onDirectory: () => void;
};

type Filters = Omit<JobSearchFilters, 'query'>;

const modes = ['Hybrid', 'Remote'] as const;

export function JobsScreen({
  initialQuery = '',
  initialLocation = '',
  onBack,
  onExplore,
  onApplications,
  onJob,
  onDirectory,
}: Props) {
  const theme = useTheme();
  const { colors, typography } = theme;
  const actionInk = theme.mode === 'dark' ? '#BED9FF' : colors.primary;
  const [search, setSearch] = useState(initialQuery.slice(0, 120));
  const [filters, setFilters] = useState<Filters>({
    location: initialLocation.trim().slice(0, 120),
    type: '',
    mode: '',
  });
  const [editingFilters, setEditingFilters] = useState(false);
  const query = useDebouncedValue(search.trim(), 250);
  const waiting = query !== search.trim();
  const jobs = useJobSearch({ query, ...filters });
  const rows = useMemo(
    () => jobs.data?.pages.flatMap(page => page.jobs) ?? [],
    [jobs.data],
  );
  const loading = waiting || jobs.isPending;
  const pageFailed = !waiting && jobs.isFetchNextPageError;
  const fetchingPage = !waiting && jobs.isFetchingNextPage;
  const sparsePage = jobs.data?.pages.at(-1)?.jobs.length === 0;
  const loadNextPage = () => {
    if (!waiting && jobs.hasNextPage && !jobs.isFetching) {
      jobs.fetchNextPage({ cancelRefetch: false });
    }
  };
  const openFilters = () => {
    Keyboard.dismiss();
    setEditingFilters(true);
  };
  const openJobFinder = () => {
    Linking.openURL(JOB_FINDER_URL).catch(() =>
      Alert.alert('Couldn’t open JobFinder', 'Try again from your browser.'),
    );
  };

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: colors.background }]}
    >
      <View style={styles.controls}>
        <View style={styles.header}>
          <Button
            variant="icon"
            icon="back"
            accessibilityLabel="Back"
            onPress={onBack}
          />
          <Text
            accessibilityRole="header"
            style={[
              typography.largeTitle,
              styles.title,
              { color: colors.textPrimary },
            ]}
          >
            Jobs
          </Text>
          <PressableScale
            accessibilityLabel="Applications"
            onPress={onApplications}
            style={[
              styles.applications,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.border,
              },
            ]}
          >
            <AppIcon name="file-text" size={16} color={actionInk} />
            <Text
              style={[
                typography.bodySmall,
                styles.applicationLabel,
                { color: actionInk },
              ]}
            >
              Applications
            </Text>
          </PressableScale>
        </View>
        <View style={styles.searchRow}>
          <View style={styles.searchField}>
            <SearchBar
              value={search}
              onChangeText={value => setSearch(value.slice(0, 120))}
              placeholder="Search jobs"
              showVoiceControls={false}
              emphasized={false}
              iconColor={actionInk}
              barStyle={{
                ...styles.searchBar,
                backgroundColor: colors.surface,
                borderColor: colors.borderStrong,
              }}
            />
          </View>
          <Button
            variant="icon"
            icon="settings"
            accessibilityLabel="Job filters"
            onPress={openFilters}
            style={styles.searchFilter}
          />
        </View>
        <JobFilterChips
          filters={filters}
          onChange={setFilters}
          onLocationPress={openFilters}
        />
      </View>
      <FlatList
        key={JSON.stringify([
          query,
          filters.location,
          filters.type,
          filters.mode,
        ])}
        data={loading ? [] : rows}
        keyExtractor={job => job.url}
        renderItem={({ item }) => (
          <JobCard job={item} onPress={() => onJob(item)} />
        )}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshing={!waiting && jobs.isRefetching}
        onRefresh={() => {
          if (!waiting) jobs.refetch();
        }}
        onEndReachedThreshold={0.35}
        onEndReached={() => {
          if (!pageFailed) loadNextPage();
        }}
        ListHeaderComponent={
          <View style={styles.listHeader}>
            <ExplorerTeaser onExplore={onExplore} />
            <View style={styles.resultsHeader}>
              <Text
                accessibilityRole="header"
                style={[typography.title, { color: colors.textPrimary }]}
              >
                Open roles
              </Text>
              {filters.location ? (
                <Text
                  style={[
                    typography.bodySmall,
                    styles.resultsLocation,
                    { color: colors.textSecondary },
                  ]}
                >
                  {filters.location}
                </Text>
              ) : null}
            </View>
          </View>
        }
        ListEmptyComponent={
          loading ? (
            <PaginationLoader label="Searching jobs…" />
          ) : fetchingPage ? (
            <PaginationLoader label="Loading more jobs…" />
          ) : pageFailed ? (
            <DirectoryFeedback
              kind="error"
              title="More jobs couldn’t load"
              actionLabel="Try again"
              onAction={loadNextPage}
            />
          ) : jobs.isError ? (
            <DirectoryFeedback
              kind="error"
              title="Job search couldn’t load"
              description="Try again or continue searching on JobFinder."
              actionLabel="Try again"
              onAction={() => {
                jobs.refetch();
              }}
            />
          ) : (
            <DirectoryFeedback
              kind="empty"
              title={jobs.hasNextPage ? 'No matches yet' : 'No matching jobs'}
              description={
                jobs.hasNextPage
                  ? 'Search more listings or change your filters.'
                  : 'Try a different title, company or location.'
              }
              actionLabel={
                jobs.hasNextPage ? 'Search more listings' : undefined
              }
              onAction={loadNextPage}
            />
          )
        }
        ListFooterComponent={
          <View style={styles.footer}>
            {fetchingPage && rows.length ? (
              <PaginationLoader label="Loading more jobs…" />
            ) : pageFailed && rows.length ? (
              <DirectoryFeedback
                compact
                kind="error"
                title="More jobs couldn’t load"
                actionLabel="Try again"
                onAction={loadNextPage}
              />
            ) : !waiting && sparsePage && jobs.hasNextPage && rows.length ? (
              <Button
                title="Search more listings"
                variant="secondary"
                onPress={loadNextPage}
              />
            ) : null}
            <View style={styles.footerLinks}>
              <Button
                title="Open JobFinder"
                variant="ghost"
                onPress={openJobFinder}
              />
              <Button
                title="Recruitment agencies"
                variant="ghost"
                onPress={onDirectory}
              />
            </View>
          </View>
        }
      />
      {editingFilters ? (
        <JobsFilters
          filters={filters}
          onClose={() => setEditingFilters(false)}
          onApply={value => {
            setFilters(value);
            setEditingFilters(false);
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

function ExplorerTeaser({ onExplore }: { onExplore: () => void }) {
  const { typography } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const stacked = width < 345 || fontScale > 1.35;

  return (
    <View style={[styles.teaser, stacked && styles.teaserStacked]}>
      <View style={[styles.teaserCopy, stacked && styles.teaserCopyStacked]}>
        <Text
          accessibilityRole="header"
          style={[typography.title, styles.white]}
        >
          See how it works
        </Text>
        <Text style={[typography.bodySmall, styles.teaserDescription]}>
          From search to application.
        </Text>
        <PressableScale
          onPress={onExplore}
          style={styles.exploreButton}
          accessibilityLabel="Explore in 3D"
        >
          <Text style={[typography.bodySmall, styles.exploreLabel]}>
            Explore in 3D
          </Text>
          <AppIcon name="arrow-right" size={15} color={palette.cobaltDeep} />
        </PressableScale>
      </View>
      <View style={stacked ? styles.teaserArtStacked : styles.teaserArt}>
        <Image
          source={scene}
          style={styles.teaserImage}
          resizeMode="contain"
          accessible={false}
        />
      </View>
    </View>
  );
}

function JobChip({
  label,
  selected,
  icon,
  expandable = false,
  onPress,
}: {
  label: string;
  selected: boolean;
  icon?: IconName;
  expandable?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const { colors, typography } = theme;
  const color = selected
    ? theme.mode === 'dark'
      ? '#BED9FF'
      : palette.cobaltDeep
    : colors.textSecondary;

  return (
    <PressableScale
      accessibilityLabel={expandable ? `Location, ${label}` : label}
      accessibilityState={expandable ? undefined : { selected }}
      onPress={onPress}
      style={[
        styles.chip,
        {
          backgroundColor: selected ? colors.primarySoft : colors.surface,
          borderColor: colors.border,
        },
      ]}
    >
      {icon ? <AppIcon name={icon} size={14} color={color} /> : null}
      <Text style={[typography.bodySmall, styles.chipLabel, { color }]}>
        {label}
      </Text>
      {expandable ? (
        <AppIcon name="chevron-down" size={13} color={color} />
      ) : null}
    </PressableScale>
  );
}

function JobFilterChips({
  filters,
  onChange,
  onLocationPress,
}: {
  filters: Filters;
  onChange: React.Dispatch<React.SetStateAction<Filters>>;
  onLocationPress?: () => void;
}) {
  return (
    <View style={styles.chips}>
      {onLocationPress ? (
        <JobChip
          label={filters.location || 'Any location'}
          selected={Boolean(filters.location)}
          icon="map-pin"
          expandable
          onPress={onLocationPress}
        />
      ) : null}
      <JobChip
        label="Full-time"
        selected={filters.type === 'Full-time'}
        onPress={() =>
          onChange(current => ({
            ...current,
            type: current.type ? '' : 'Full-time',
          }))
        }
      />
      {modes.map(mode => (
        <JobChip
          key={mode}
          label={mode}
          selected={filters.mode === mode}
          onPress={() =>
            onChange(current => ({
              ...current,
              mode: current.mode === mode ? '' : mode,
            }))
          }
        />
      ))}
    </View>
  );
}

function JobCard({ job, onPress }: { job: JobListing; onPress: () => void }) {
  const { colors, typography } = useTheme();
  const meta = [job.company, job.location].filter(Boolean).join(' · ');
  const tags = [
    ...new Set(
      [job.mode, job.type].filter((value): value is string => Boolean(value)),
    ),
  ];

  return (
    <PressableScale
      accessibilityLabel={[
        job.title,
        job.company,
        job.location,
        ...tags,
        job.salary,
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={onPress}
      style={[
        styles.jobCard,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <View style={styles.jobTop}>
        <View style={styles.companyMark}>
          <Text style={[typography.section, styles.white]}>
            {job.company.charAt(0).toUpperCase()}
          </Text>
        </View>
        <View style={styles.jobCopy}>
          <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>
            {job.title}
          </Text>
          {meta ? (
            <Text
              style={[typography.bodySmall, { color: colors.textSecondary }]}
            >
              {meta}
            </Text>
          ) : null}
        </View>
        <AppIcon name="chevron-right" size={17} color={colors.textSecondary} />
      </View>
      {tags.length || job.salary ? (
        <View style={styles.jobFacts}>
          {tags.map(tag => (
            <Text
              key={tag}
              style={[
                typography.caption,
                styles.jobTag,
                {
                  backgroundColor: colors.surfaceSecondary,
                  color: colors.textSecondary,
                },
              ]}
            >
              {tag}
            </Text>
          ))}
          {job.salary ? (
            <Text
              style={[
                typography.bodySmall,
                styles.salary,
                { color: colors.textPrimary },
              ]}
            >
              {job.salary}
            </Text>
          ) : null}
        </View>
      ) : null}
    </PressableScale>
  );
}

function JobsFilters({
  filters,
  onClose,
  onApply,
}: {
  filters: Filters;
  onClose: () => void;
  onApply: (filters: Filters) => void;
}) {
  const { colors, typography } = useTheme();
  const [draft, setDraft] = useState(filters);

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <ScreenContainer
        scrollable
        tabAware={false}
        edges={['top', 'left', 'right', 'bottom']}
      >
        <View style={styles.header}>
          <Text
            accessibilityRole="header"
            style={[
              typography.title,
              styles.title,
              { color: colors.textPrimary },
            ]}
          >
            Job filters
          </Text>
          <Button
            variant="icon"
            icon="close"
            accessibilityLabel="Close filters"
            onPress={onClose}
          />
        </View>
        <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>
          Location
        </Text>
        <TextInput
          value={draft.location}
          onChangeText={location =>
            setDraft(current => ({ ...current, location }))
          }
          accessibilityLabel="City or region"
          placeholder="City or region"
          placeholderTextColor={colors.textSecondary}
          maxLength={120}
          style={[
            typography.body,
            styles.locationInput,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              color: colors.textPrimary,
            },
          ]}
        />
        <JobFilterChips filters={draft} onChange={setDraft} />
        <Button
          title="Show jobs"
          onPress={() => onApply({ ...draft, location: draft.location.trim() })}
        />
        <Button
          title="Clear filters"
          variant="ghost"
          onPress={() => setDraft({ location: '', type: '', mode: '' })}
        />
      </ScreenContainer>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  controls: { gap: 12, paddingHorizontal: 18, paddingTop: 8, paddingBottom: 8 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  title: { flex: 1 },
  applications: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    maxWidth: '70%',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
  },
  applicationLabel: { flexShrink: 1, fontWeight: '700' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  searchField: { flex: 1 },
  searchBar: { height: 'auto', minHeight: 52 },
  searchFilter: { height: 52, width: 52 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 44,
    maxWidth: '100%',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipLabel: { flexShrink: 1, fontWeight: '600' },
  list: { flex: 1 },
  listContent: {
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 16,
  },
  listHeader: { gap: 16 },
  resultsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  resultsLocation: { flexShrink: 1, textAlign: 'right' },
  teaser: {
    backgroundColor: palette.navy,
    borderRadius: 24,
    overflow: 'hidden',
    paddingHorizontal: 15,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  teaserStacked: { flexDirection: 'column', alignItems: 'stretch' },
  teaserCopy: { flexShrink: 1, flexBasis: 132, gap: 6 },
  teaserCopyStacked: { flexBasis: 'auto' },
  white: { color: palette.white },
  teaserDescription: { color: '#D7E6FD' },
  exploreButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 6,
    marginTop: 3,
    backgroundColor: palette.white,
  },
  exploreLabel: { flexShrink: 1, fontWeight: '700', color: palette.cobaltDeep },
  teaserArt: { flex: 1, minWidth: 0, height: 160 },
  teaserArtStacked: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 240,
    aspectRatio: 1.5,
  },
  teaserImage: { width: '100%', height: '100%' },
  jobCard: {
    minHeight: 94,
    padding: 13,
    gap: 8,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
  },
  jobTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  companyMark: {
    width: 42,
    height: 42,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.navy,
  },
  jobCopy: { flex: 1, gap: 2 },
  jobFacts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  jobTag: {
    borderRadius: 6,
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  salary: { marginStart: 'auto', fontWeight: '700' },
  footer: { gap: 10 },
  footerLinks: { alignItems: 'center' },
  locationInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});
