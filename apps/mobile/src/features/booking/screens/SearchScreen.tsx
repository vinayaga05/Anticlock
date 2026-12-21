import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, StyleSheet, Text, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { DiscoveryMediaTile } from '@/features/flash/components/DiscoveryMediaTile';
import { commerceSections, useDiscoveryCommerce, useDiscoveryPosts } from '@/features/flash/useDiscoverySearch';
import { useServiceCategoriesQuery } from '@/shared/api/hooks';
import { useMarketplaceProvidersQuery } from '@/shared/api/marketplaceHooks';
import { useProfileSearch } from '@/shared/api/profileSearch';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { FilterPills } from '@/shared/components/FilterPills';
import { PressableScale } from '@/shared/components/PressableScale';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { useSearchTelemetry } from '@/shared/analytics/useSearchTelemetry';
import { useTheme } from '@/shared/hooks/useTheme';
import { navigateToProfile, navigateToProvider } from '@/shared/navigation/businessNavigation';
import type { RootStackParamList } from '@/shared/navigation/types';
import type { ApiContentPost } from '@/shared/publishing/contentPostMappers';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { readStoredSession } from '@/shared/services/auth/authService';

const filters = [
  { id: 'all', label: 'All' },
  { id: 'clip', label: 'Clips' },
  { id: 'flash', label: 'Posts' },
  { id: 'people', label: 'People' },
  { id: 'services', label: 'Services' },
  { id: 'products', label: 'Products' },
  { id: 'events', label: 'Events' },
  { id: 'courses', label: 'Courses' },
];

const commerceTitles = { products: 'Products', events: 'Events', courses: 'Courses' };
const CLIP_END_THRESHOLD = 0.5;
type ResultRow = { key: string; content: React.ReactNode };

export function SearchScreen() {
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { active } = useActiveProfile();
  const accountId = readStoredSession()?.user.id;
  const viewer = active ? { id: active.id, type: identityProfileType(active) }
    : accountId ? { id: accountId, type: 'personal' as const } : undefined;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const input = query.trim();
  const term = useDebouncedValue(input, 250);
  const searching = Boolean(input);
  const ready = searching && input === term;
  const show = (id: string) => filter === 'all' || filter === id;
  const clips = useDiscoveryPosts('clip', searching ? term : '', viewer, !searching || (ready && show('clip')));
  const posts = useDiscoveryPosts('flash', term, viewer, ready && show('flash'));
  const profiles = useProfileSearch(query, viewer ?? null, { enabled: ready && show('people') });
  const categories = useServiceCategoriesQuery(undefined, []);
  const providers = useMarketplaceProvidersQuery({ q: term, limit: 12 }, { enabled: ready && show('services') });
  const commerce = useDiscoveryCommerce(term, viewer, ready, filter);
  const clipItems = useMemo(() => [...new Map(
    (clips.data?.pages.flatMap(page => page.items) ?? []).map(post => [post.id, post]),
  ).values()], [clips.data]);
  const pagingRequests = useRef(new Set<string>());
  const clipsVisible = !searching || (ready && show('clip'));
  const canPageClips = clipsVisible && clips.hasNextPage && (!clips.isError || clips.isFetchNextPageError);
  const clipRequestKey = JSON.stringify([viewer?.type, viewer?.id, searching ? term : '']);
  const listKey = `${clipRequestKey}:${searching ? filter : 'discovery'}`;
  const listMetrics = useMemo(() => ({ height: 0, contentHeight: 0, offset: 0 }), [listKey]);
  const { fetchNextPage, isFetching, isFetchNextPageError } = clips;
  const loadMoreClips = useCallback(async (retry = false) => {
    if (!canPageClips || isFetching || (isFetchNextPageError && !retry)) return;
    if (pagingRequests.current.has(clipRequestKey)) return;
    pagingRequests.current.add(clipRequestKey);
    try {
      await fetchNextPage({ cancelRefetch: false });
    } finally {
      pagingRequests.current.delete(clipRequestKey);
    }
  }, [canPageClips, clipRequestKey, fetchNextPage, isFetching, isFetchNextPageError]);

  const pageClipsNearEnd = useCallback((retry = false) => {
    const { height, contentHeight, offset } = listMetrics;
    if (height > 0 && contentHeight > 0 && contentHeight - height - offset <= height * CLIP_END_THRESHOLD) {
      void loadMoreClips(retry).catch(() => undefined);
    }
  }, [listMetrics, loadMoreClips]);

  // An empty or duplicate page can have a valid next cursor without changing
  // the list's height, so FlatList may not fire onEndReached again.
  useEffect(() => { pageClipsNearEnd(); }, [clips.data, pageClipsNearEnd]);

  const handleListScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentSize, contentOffset } = event.nativeEvent;
    listMetrics.height = layoutMeasurement.height;
    listMetrics.contentHeight = contentSize.height;
    listMetrics.offset = contentOffset.y;
    pageClipsNearEnd(true);
  };

  const rows: ResultRow[] = [];
  let pending = searching && !ready;
  let networkPaused = false;
  let hasError = false;
  let resultCount = 0;

  function add(key: string, content: React.ReactNode) {
    rows.push({ key, content });
  }

  function heading(key: string, label: string) {
    add(key, <Text accessibilityRole="header" style={[styles.heading, typography.section, { color: colors.textPrimary }]}>{label}</Text>);
  }

  function searchRow(key: string, title: string, onPress: () => void, avatar?: React.ReactNode, subtitle?: string) {
    resultCount += 1;
    add(key, (
      <PressableScale accessibilityLabel={title} style={[styles.resultRow, { borderBottomColor: colors.borderSoft }]} onPress={() => {
        Keyboard.dismiss();
        onPress();
      }}>
        {avatar}
        <View style={styles.resultLabel}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>{title}</Text>
          {subtitle ? <Text style={[typography.caption, { color: colors.textSecondary }]}>{subtitle}</Text> : null}
        </View>
        <AppIcon name="chevron-right" size={16} color={colors.textTertiary} />
      </PressableScale>
    ));
  }

  function queryStatus(key: string, title: string, result: {
    isLoading: boolean; isError: boolean; isPaused?: boolean; refetch: () => unknown;
  }) {
    pending ||= result.isLoading;
    networkPaused ||= result.isPaused === true;
    if (!result.isError) return;
    hasError = true;
    add(key, <Button title={'Retry ' + title} variant="secondary" onPress={() => { void result.refetch(); }} />);
  }

  function openPost(post: ApiContentPost, format: 'clip' | 'flash') {
    Keyboard.dismiss();
    if (viewer && post.media?.some(item => item.kind === 'video')) {
      navigation.navigate('SearchVideos', {
        postId: post.id,
        format,
        term: searching ? term : '',
        viewer,
        ...(format === 'flash' && show('clip') ? { excludedPostIds: clipItems.map(item => item.id) } : {}),
      });
    } else if (post.format === 'clip' && viewer) {
      navigation.navigate('SharedClip', { clipId: post.id, viewer });
    } else if (post.format === 'flash') {
      navigation.navigate('SharedFlashPost', { postId: post.id, viewer, flashOrigin: 'search' });
    }
  }

  function mediaGrid(key: string, items: ApiContentPost[], videos: boolean) {
    resultCount += items.length;
    for (let offset = 0; offset < items.length; offset += 3) {
      add(key + ':' + items[offset].id, (
        <View style={styles.gridRow}>
          {items.slice(offset, offset + 3).map(post => {
            const video = post.media?.find(media => media.kind === 'video');
            const image = post.media?.find(media => media.kind === 'image');
            const poster = videos || video ? video?.posterUrl || post.posterUrl || image?.url : image?.url || post.posterUrl;
            return (
              <DiscoveryMediaTile
                key={post.id}
                title={post.caption?.trim() || (video ? 'Clip' : 'Flash post')}
                subtitle={!video ? post.publisher?.displayName ?? post.author?.name : undefined}
                imageUrl={poster || undefined}
                video={Boolean(video)}
                viewCount={videos ? post.viewCount : undefined}
                style={styles.gridTile}
                onPress={() => openPost(post, videos ? 'clip' : 'flash')}
              />
            );
          })}
        </View>
      ));
    }
  }

  if (!searching || (ready && show('clip'))) {
    if (searching && clipItems.length) heading('clips-heading', searching ? 'Clips' : 'Discover clips');
    mediaGrid('clip', clipItems, true);
    if (!searching && !clipItems.length && !clips.isError && !clips.isLoading && !clips.hasNextPage) {
      add('clips-empty', <Text style={[typography.body, { color: colors.textSecondary }]}>No clips available yet.</Text>);
    }
    if (!clips.isFetchNextPageError) queryStatus('clips-error', 'Clips', clips);
  }

  if (ready && show('flash')) {
    const shownClips = new Set(show('clip') ? clipItems.map(item => item.id) : []);
    const items = (posts.data?.pages.flatMap(page => page.items) ?? []).filter(item => !shownClips.has(item.id));
    if (items.length) heading('posts-heading', 'Flash posts');
    mediaGrid('post', items, false);
    queryStatus('posts-error', 'Flash posts', posts);
    if (posts.hasNextPage && !posts.isError) {
      add('posts-next', <Button title="More posts" variant="secondary" loading={posts.isFetchingNextPage}
        disabled={posts.isFetching} onPress={() => { if (!posts.isFetching) void posts.fetchNextPage({ cancelRefetch: false }); }} />);
    }
  }

  if (ready && show('people')) {
    const items = profiles.data?.items ?? [];
    if (items.length) heading('people-heading', 'People and businesses');
    for (const profile of items) {
      searchRow(profile.type + ':' + profile.id, profile.displayName, () => navigateToProfile(navigation, profile),
        <ProfileAvatar name={profile.displayName} uri={profile.avatarUrl} business={profile.type === 'business'} size={40} />,
        profile.handle ? '@' + profile.handle.replace(/^@/, '') : undefined);
    }
    queryStatus('people-error', 'people search', profiles);
  }

  if (ready && show('services')) {
    const normalized = term.toLocaleLowerCase();
    const matching = (categories.data ?? []).filter(category =>
      [category.name, category.description].some(value => value?.toLocaleLowerCase().includes(normalized)));
    if (matching.length || providers.data?.length) heading('services-heading', 'Services and providers');
    for (const category of matching) {
      searchRow('category:' + category.id, category.name, () => navigation.navigate('ServiceCategory', {
        treeId: category.treeId, categoryId: category.id,
      }));
    }
    for (const provider of providers.data ?? []) {
      if (show('people') && profiles.data?.items.some(profile => profile.type === 'business' && profile.id === provider.id)) continue;
      searchRow('provider:' + provider.id, provider.name, () =>
        navigateToProvider(navigation, provider.id, provider.matchedCategoryId ?? provider.categoryIds[0], 'search'), undefined, provider.subtitle);
    }
    queryStatus('categories-error', 'services', categories);
    queryStatus('providers-error', 'providers', providers);
  }

  if (ready) {
    commerceSections.forEach((section, index) => {
      if (!show(section)) return;
      const result = commerce[index];
      const items = result.data?.pages.flatMap(page => page.items) ?? [];
      if (items.length) heading(section + '-heading', commerceTitles[section]);
      for (const item of items) {
        searchRow(section + ':' + item.id, item.title, () => {
          switch (section) {
            case 'products': navigation.navigate('ProductDetail', { productId: item.id }); break;
            case 'events': navigation.navigate('EventDetail', { eventId: item.id }); break;
            case 'courses': navigation.navigate('CourseDetail', { courseId: item.id }); break;
          }
        });
      }
      queryStatus(section + '-error', commerceTitles[section], result);
      if (result.hasNextPage && !result.isError) {
        add(section + '-next', <Button title={'More ' + commerceTitles[section].toLowerCase()} variant="secondary"
          loading={result.isFetchingNextPage} disabled={result.isFetching}
          onPress={() => { if (!result.isFetching) void result.fetchNextPage({ cancelRefetch: false }); }} />);
      }
    });
  }
  useSearchTelemetry('search', searching ? JSON.stringify([input, filter]) : '',
    !ready || pending || networkPaused, hasError, resultCount);

  // A section heading on its own is not a search match.
  const hasResult = rows.some(row => !row.key.endsWith('-heading') && !row.key.endsWith('-next') && !row.key.endsWith('-error'));
  const canLoadMore = canPageClips || rows.some(row => row.key.endsWith('-next'));

  return (
    <View style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        <PressableScale accessibilityLabel="Back" accessibilityRole="button" onPress={() => navigation.goBack()} style={styles.back}>
          <AppIcon name="chevron-left" size={28} color={colors.textPrimary} />
        </PressableScale>
        <View style={[styles.field, { backgroundColor: colors.surfaceMuted }]}>
          <AppIcon name="search" size={19} color={colors.textSecondary} />
          <TextInput
            accessibilityLabel="Search Knock"
            placeholder="Search Knock"
            placeholderTextColor={colors.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={80}
            returnKeyType="search"
            value={query}
            onChangeText={value => { setQuery(value); if (!value.trim()) setFilter('all'); }}
            style={[styles.input, { color: colors.textPrimary }]}
          />
          {query ? <PressableScale accessibilityLabel="Clear search" onPress={() => { setQuery(''); setFilter('all'); }}>
            <AppIcon name="close" size={20} color={colors.textPrimary} />
          </PressableScale> : null}
        </View>
        <PressableScale accessibilityLabel="Open Saved" style={styles.bookmark} onPress={() => {
          Keyboard.dismiss();
          navigation.navigate('SavedHub');
        }}>
          <AppIcon name="save" size={26} color={colors.textPrimary} />
        </PressableScale>
      </View>
      {searching ? <FilterPills pills={filters} activeId={filter} onChange={setFilter} /> : null}
      <FlatList
        key={listKey}
        data={rows}
        keyExtractor={row => row.key}
        renderItem={({ item }) => <>{item.content}</>}
        contentContainerStyle={[styles.results, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        alwaysBounceVertical
        overScrollMode="always"
        scrollEventThrottle={32}
        onScroll={handleListScroll}
        onLayout={event => {
          listMetrics.height = event.nativeEvent.layout.height;
          pageClipsNearEnd();
        }}
        onContentSizeChange={(_, height) => {
          listMetrics.contentHeight = height;
          pageClipsNearEnd();
        }}
        onEndReached={() => { void loadMoreClips(true).catch(() => undefined); }}
        onEndReachedThreshold={CLIP_END_THRESHOLD}
        ListFooterComponent={pending ? (
          <ActivityIndicator accessibilityLabel="Loading search results" color={colors.primary} style={styles.loading} />
        ) : clipsVisible && clips.isFetchingNextPage ? (
          <View style={styles.pagingFooter}>
            <ActivityIndicator accessibilityLabel="Loading more videos" color={colors.primary} />
          </View>
        ) : ready && !hasResult && !hasError && !canLoadMore ? (
          <EmptyState icon="search" title="No matches" description="Try another word or choose All." />
        ) : null}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingBottom: 12 },
  field: { flex: 1, flexDirection: 'row', minHeight: 48, alignItems: 'center', gap: 10, paddingHorizontal: 14, borderRadius: 28 },
  input: { flex: 1, fontSize: 16 },
  bookmark: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center' },
  back: { width: 32, height: 44, alignItems: 'center', justifyContent: 'center' },
  results: { gap: 1 },
  heading: { marginHorizontal: 16, marginTop: 14, marginBottom: 5 },
  gridRow: { flexDirection: 'row', gap: 1 },
  gridTile: { flex: 1 / 3, width: undefined },
  resultRow: { marginHorizontal: 16, minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  resultLabel: { flex: 1, paddingVertical: 6 },
  loading: { paddingVertical: 16 },
  pagingFooter: { minHeight: 65, paddingHorizontal: 16, paddingVertical: 8, justifyContent: 'center' },
});
