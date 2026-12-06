import { FlatList } from '@/shared/components/ScrollToTop';
import { useSavedClipsQuery, useSetClipSavedMutation } from '@/shared/api/clipSaves';
import { isApiEnabled } from '@/shared/api/config';
import React, { useLayoutEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { MainTabHorizontalScrollView } from '@/shared/navigation/MainTabGestures';
import { AppIcon } from '@/shared/components/AppIcon';
import { EmptyState } from '@/shared/components/EmptyState';
import { useTheme } from '@/shared/hooks/useTheme';
import { SavedContentKind } from '@/shared/data/flash/types';
import { useEngagementStore } from '@/shared/services/engagementRepository';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useSavedExploreEventsQuery } from '@/shared/api/exploreHooks';
import { useSavedProductsQuery, useSaveProductMutation } from '@/shared/api/shopHooks';
import { readStoredSession } from '@/shared/services/auth/authService';
import { apiRequest } from '@/shared/api/client';
import { mapApiFlashPost } from '@/shared/publishing/contentPostMappers';
import { flashVideoRouteParams } from '../flashVideoItems';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SavedContent } from '@/shared/data/flash/types';
import { Button } from '@/shared/components/Button';
import { ActionFeedback } from '@/shared/components/ActionFeedback';
import { PressableScale } from '@/shared/components/PressableScale';
import { useSavedBusinessesQuery, useUnsaveBusinessMutation } from '@/features/business-profile/businessSavedHooks';
import { DiscoveryMediaTile } from '../components/DiscoveryMediaTile';

type SavedHubKind = SavedContentKind | 'business';
type SavedHubItem = Omit<SavedContent, 'kind'> & { kind: SavedHubKind };

const BUCKETS: { id: SavedHubKind | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'flash', label: 'Flash Posts' },
  { id: 'clip', label: 'Clips' },
  { id: 'service', label: 'Services' },
  { id: 'business', label: 'Businesses' },
  { id: 'product', label: 'Products' },
  { id: 'course', label: 'Courses' },
  { id: 'event', label: 'Events' },
];

export function SavedHubScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const saved = useEngagementStore(s => s.saved);
  const unsaveContent = useEngagementStore(s => s.unsaveContent);
  const [bucket, setBucket] = useState<SavedHubKind | 'all'>('all');
  const [showSearch, setShowSearch] = useState(false);
  const [search, setSearch] = useState('');
  const [managing, setManaging] = useState(false);
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <PressableScale accessibilityLabel={showSearch ? 'Close saved search' : 'Search saved items'}
          style={styles.toolbarButton} onPress={() => {
            if (showSearch) setSearch('');
            setShowSearch(!showSearch);
          }}>
          <AppIcon name={showSearch ? 'close' : 'search'} size={24} color={theme.colors.textPrimary} />
        </PressableScale>
      ),
    });
  }, [navigation, showSearch, theme.colors.textPrimary]);
  const { active } = useActiveProfile();
  const accountId = readStoredSession()?.user.id;
  const viewer = active ? { id: active.id, type: identityProfileType(active) }
    : accountId ? { id: accountId, type: 'personal' as const } : undefined;
  const clipsQuery = useSavedClipsQuery(viewer);
  const removeClip = useSetClipSavedMutation(viewer);
  const eventsQuery = useSavedExploreEventsQuery(viewer);
  const productsQuery = useSavedProductsQuery(viewer);
  const removeProduct = useSaveProductMutation(viewer);
  const businessesQuery = useSavedBusinessesQuery(viewer);
  const removeBusiness = useUnsaveBusinessMutation(viewer);
  const queryClient = useQueryClient();
  const removeEvent = useMutation({
    mutationFn: async (id: string) => {
      const params = new URLSearchParams();
      if (viewer) {
        params.set('viewerProfileId', viewer.id);
        params.set('viewerProfileType', viewer.type);
      }
      await apiRequest(`/v1/explore/events/${id}/save${params.toString() ? `?${params}` : ''}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['explore', 'events', 'saved'] });
    },
  });
  const removing: Partial<Record<SavedHubKind, boolean>> = {
    clip: removeClip.isPending,
    business: removeBusiness.isPending,
    product: removeProduct.isPending,
    event: removeEvent.isPending,
  };

  const removeSavedItem = (item: SavedHubItem) => {
    if (!item.id.startsWith('server-')) {
      unsaveContent(item.id);
      return;
    }
    switch (item.kind) {
      case 'clip':
        removeClip.mutate({ id: item.refId, saved: false, previousSaved: true });
        break;
      case 'business':
        removeBusiness.mutate(item.refId);
        break;
      case 'product':
        removeProduct.mutate({ id: item.refId, saved: false });
        break;
      case 'event':
        removeEvent.mutate(item.refId);
        break;
    }
  };

  const serverSaved = useMemo<SavedHubItem[]>(() => [
    ...(clipsQuery.data?.pages.flatMap(page => page.items) ?? []).map(clip => ({
      id: `server-clip-${clip.id}`,
      kind: 'clip' as const,
      title: clip.caption?.trim() || 'Saved Clip',
      subtitle: clip.publisher?.displayName ?? clip.author?.name,
      imageUrl: clip.posterUrl ?? clip.media?.find(media => media.kind === 'video')?.posterUrl ?? undefined,
      refId: clip.id,
      savedAt: clip.savedAt,
    })),
    ...(eventsQuery.data?.events ?? []).map(event => ({
      id: `server-event-${event.id}`,
      kind: 'event' as const,
      title: event.title,
      subtitle: event.publisher.displayName,
      imageUrl: event.media[0]?.thumbnailUrl ?? event.media[0]?.url,
      refId: event.id,
      savedAt: event.updatedAt,
    })),
    ...(productsQuery.data?.products ?? []).map(product => ({
      id: `server-product-${product.id}`,
      kind: 'product' as const,
      title: product.name,
      subtitle: product.publisher?.displayName ?? 'Knock Shop',
      imageUrl: product.images[0]?.thumbnailUrl ?? product.images[0]?.url,
      refId: product.id,
      savedAt: product.updatedAt,
    })),
    ...(businessesQuery.data?.pages.flatMap(page => page.businesses) ?? []).map(business => ({
      id: `server-business-${business.id}`,
      kind: 'business' as const,
      title: business.name,
      subtitle: [business.categoryLabel, [business.area, business.city].filter(Boolean).join(', ')].filter(Boolean).join(' · '),
      imageUrl: business.avatarUrl ?? business.coverUrl ?? undefined,
      refId: business.id,
      savedAt: business.savedAt,
    })),
  ], [clipsQuery.data?.pages, eventsQuery.data?.events, productsQuery.data?.products, businessesQuery.data?.pages]);

  const items = useMemo(
    () => {
      const legacy = saved.filter(item => item.kind !== 'event' && item.kind !== 'product' && (!isApiEnabled || item.kind !== 'clip'));
      const all = [...new Map([...serverSaved, ...legacy].map(item => [`${item.kind}:${item.refId}`, item])).values()].sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
      const term = search.trim().toLocaleLowerCase();
      return all.filter(item => (bucket === 'all' || item.kind === bucket) &&
        (!term || [item.title, item.subtitle].some(value => value?.toLocaleLowerCase().includes(term))));
    },
    [saved, serverSaved, bucket, search],
  );

  const openItem = (kind: SavedHubKind, refId: string) => {
    switch (kind) {
      case 'flash':
        navigation.navigate('SharedFlashPost', { postId: refId, viewer });
        break;
      case 'clip': {
        const savedClip = clipsQuery.data?.pages.flatMap(page => page.items).find(clip => clip.id === refId);
        if (savedClip?.format === 'flash') {
          const post = mapApiFlashPost(savedClip);
          const firstVideo = post.media.find(media => media.type === 'video');
          const params = firstVideo && flashVideoRouteParams([post], post.id, firstVideo.id, viewer);
          if (params) navigation.navigate('FlashVideos', params);
          break;
        }
        if (viewer) navigation.navigate('SharedClip', { clipId: refId, viewer, backLabel: 'Back to Saved' });
        break;
      }
      case 'product':
        navigation.navigate('ProductDetail', { productId: refId });
        break;
      case 'course':
        navigation.navigate('CourseDetail', { courseId: refId });
        break;
      case 'event':
        navigation.navigate('EventDetail', { eventId: refId });
        break;
      case 'service':
        navigation.navigate('Main', { screen: 'Needs' });
        break;
      case 'business':
        navigation.navigate('BusinessProfile', { providerId: refId });
        break;
    }
  };
  const showClips = bucket === 'all' || bucket === 'clip';
  const showBusinesses = bucket === 'all' || bucket === 'business';
  const canLoadMore = (showClips && clipsQuery.hasNextPage) || (showBusinesses && businessesQuery.hasNextPage);
  const loading = bucket === 'clip' ? clipsQuery.isLoading : bucket === 'business' ? businessesQuery.isLoading : eventsQuery.isLoading || productsQuery.isLoading || businessesQuery.isLoading || clipsQuery.isLoading;
  const loadError = bucket === 'clip' ? clipsQuery.error : bucket === 'business' ? businessesQuery.error : eventsQuery.error || productsQuery.error || businessesQuery.error || clipsQuery.error;
  const refresh = () => {
    void clipsQuery.refetch();
    void eventsQuery.refetch();
    void productsQuery.refetch();
    void businessesQuery.refetch();
  };

  return (
    <ScreenContainer scrollable={false} tabAware={false} padded={false} contentStyle={{ flex: 1 }}>
      <View style={styles.screen}>
        <MainTabHorizontalScrollView horizontal showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled" style={styles.filters} contentContainerStyle={styles.filterRow}>
          {BUCKETS.map(option => (
            <PressableScale key={option.id} accessibilityLabel={option.label} accessibilityRole="button"
              accessibilityState={{ selected: bucket === option.id }} onPress={() => setBucket(option.id)}
              style={[styles.filter, { backgroundColor: bucket === option.id ? theme.colors.surfaceMuted : theme.colors.background,
                borderColor: bucket === option.id ? theme.colors.surfaceMuted : theme.colors.border }]}>
              <Text style={[styles.filterText, { color: theme.colors.textPrimary }]}>{option.label}</Text>
            </PressableScale>
          ))}
        </MainTabHorizontalScrollView>
        <View style={styles.toolbar}>
          <Text accessibilityRole="header" style={[theme.typography.section, { color: theme.colors.textPrimary }]}>{bucket === 'all' ? 'Saved items' : bucket === 'clip' || bucket === 'flash' ? 'Clips and posts' : BUCKETS.find(option => option.id === bucket)?.label}</Text>
          <View style={styles.toolbarActions}>
            <PressableScale accessibilityLabel={managing ? 'Done managing' : 'Manage'} style={styles.toolbarButton}
              onPress={() => setManaging(value => !value)}>
              <Text style={[theme.typography.body, { color: theme.colors.primary }]}>{managing ? 'Done' : 'Manage'}</Text>
            </PressableScale>
          </View>
        </View>
        {showSearch ? <TextInput accessibilityLabel="Filter saved items" placeholder="Search saved items" value={search}
          onChangeText={setSearch} autoFocus autoCorrect={false} returnKeyType="search"
          placeholderTextColor={theme.colors.textTertiary}
          style={[styles.searchField, { color: theme.colors.textPrimary, backgroundColor: theme.colors.surfaceMuted }]} /> : null}
        {removeClip.error ? <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>This Clip could not be removed. Try Remove again.</Text> : null}
        {removeBusiness.error ? <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>This business could not be removed. Try Remove again.</Text> : null}
        <ActionFeedback message={removeProduct.error ? 'Couldn’t remove this product from Saved.' : undefined} />
        <FlatList
          style={{ flex: 1 }}
          data={items}
          numColumns={3}
          columnWrapperStyle={styles.gridRow}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          keyExtractor={item => item.id}
          contentContainerStyle={{ gap: 1, paddingBottom: 40 }}
          refreshing={Boolean(eventsQuery.isRefetching || productsQuery.isRefetching || businessesQuery.isRefetching || clipsQuery.isRefetching)}
          onRefresh={refresh}
          ListFooterComponent={<View style={{ gap: 10, paddingTop: 10 }}>
            {showClips && clipsQuery.isError ? <Button title="Retry saved Clips" variant="secondary" onPress={() => { void clipsQuery.refetch(); }} disabled={clipsQuery.isFetching} /> : showClips && clipsQuery.hasNextPage ? <Button title="More saved Clips" variant="secondary" loading={clipsQuery.isFetchingNextPage} disabled={clipsQuery.isFetching} onPress={() => { if (!clipsQuery.isFetching) void clipsQuery.fetchNextPage({ cancelRefetch: false }); }} /> : null}
            {showBusinesses && businessesQuery.isError ? <Button title="Retry saved businesses" variant="secondary" onPress={() => { void businessesQuery.refetch(); }} disabled={businessesQuery.isFetching} /> : showBusinesses && businessesQuery.hasNextPage ? <Button title="More saved businesses" variant="secondary" loading={businessesQuery.isFetchingNextPage} disabled={businessesQuery.isFetching} onPress={() => { if (!businessesQuery.isFetching) void businessesQuery.fetchNextPage({ cancelRefetch: false }); }} /> : null}
          </View>}
          ListEmptyComponent={
            <EmptyState
              icon="save"
              title={loading ? 'Loading saved items…' : search.trim() ? 'No saved matches' : 'Nothing saved yet'}
              description={loadError
                ? 'Some saved items could not be loaded. Pull down to retry.'
                : search.trim() ? (canLoadMore ? 'Try another word or load more saved items below.' : 'Try another word.')
                : bucket === 'business' ? 'Save an approved business from its profile to find it here.' : 'Save businesses, Flash posts, Play videos, and marketplace items to find them here.'}
            />
          }
          renderItem={({ item }) => (
            <View style={styles.cell}>
              <DiscoveryMediaTile title={item.title} imageUrl={item.imageUrl} video={item.kind === 'clip'}
                subtitle={item.kind !== 'clip' ? item.subtitle : undefined}
                style={styles.tile} onPress={() => openItem(item.kind, item.refId)} />
              {managing ? <PressableScale
                accessibilityLabel={`Remove ${item.title}`}
                accessibilityState={{ disabled: removing[item.kind], busy: removing[item.kind] }}
                disabled={removing[item.kind]}
                onPress={() => removeSavedItem(item)}
                style={styles.remove}>
                <Text style={[theme.typography.caption, { color: theme.colors.primary }]}>Remove</Text>
              </PressableScale> : null}
            </View>
          )}
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, gap: 10 },
  filters: { flexGrow: 0 },
  filterRow: { paddingHorizontal: 16, gap: 10, paddingVertical: 8 },
  filter: { minHeight: 34, paddingHorizontal: 14, borderWidth: 1, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  filterText: { fontSize: 14, fontWeight: '600' },
  toolbar: { paddingHorizontal: 16, marginTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  toolbarActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  toolbarButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  searchField: { marginHorizontal: 16, minHeight: 44, paddingHorizontal: 14, borderRadius: 12 },
  gridRow: { gap: 1 },
  cell: { flex: 1 / 3 },
  tile: { width: '100%', borderRadius: 0 },
  remove: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
