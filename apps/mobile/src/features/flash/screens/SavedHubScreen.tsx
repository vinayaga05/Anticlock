import { FlatList } from '@/shared/components/ScrollToTop';
import { useSavedClipsQuery, useSetClipSavedMutation } from '@/shared/api/clipSaves';
import { isApiEnabled } from '@/shared/api/config';
import React, { useMemo, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { FilterPills } from '@/shared/components/FilterPills';
import { Card } from '@/shared/components/Card';
import { EmptyState } from '@/shared/components/EmptyState';
import { useTheme } from '@/shared/hooks/useTheme';
import { SavedContentKind } from '@/shared/data/flash/types';
import { useEngagementStore } from '@/shared/services/engagementRepository';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useSavedExploreEventsQuery } from '@/shared/api/exploreHooks';
import { useSavedProductsQuery, useSaveProductMutation } from '@/shared/api/shopHooks';
import { apiRequest } from '@/shared/api/client';
import { mapApiFlashPost } from '@/shared/publishing/contentPostMappers';
import { flashVideoRouteParams } from '../flashVideoItems';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SavedContent } from '@/shared/data/flash/types';
import { Button } from '@/shared/components/Button';
import { ActionFeedback } from '@/shared/components/ActionFeedback';
import { PressableScale } from '@/shared/components/PressableScale';
import { useSavedBusinessesQuery, useUnsaveBusinessMutation } from '@/features/business-profile/businessSavedHooks';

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
  const { active } = useActiveProfile();
  const viewer = active ? { id: active.id, type: identityProfileType(active) } : undefined;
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
      return bucket === 'all' ? all : all.filter(item => item.kind === bucket);
    },
    [saved, serverSaved, bucket],
  );

  const openItem = (kind: SavedHubKind, refId: string) => {
    switch (kind) {
      case 'flash':
        navigation.navigate('Main', { screen: 'Flash' });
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
        navigation.navigate('Main', { screen: 'PlayFeed', params: { reelId: refId, profileId: undefined, profileType: undefined, q: undefined } });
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
      <View style={{ paddingHorizontal: theme.spacing.lg, gap: theme.spacing.md, flex: 1 }}>
        <FilterPills
          activeId={bucket}
          onChange={id => setBucket(id as SavedHubKind | 'all')}
          pills={BUCKETS}
        />
        {removeClip.error ? <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>This Clip could not be removed. Try Remove again.</Text> : null}
        {removeBusiness.error ? <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>This business could not be removed. Try Remove again.</Text> : null}
        <ActionFeedback message={removeProduct.error ? 'Couldn’t remove this product from Saved.' : undefined} />
        <FlatList
          style={{ flex: 1 }}
          data={items}
          keyExtractor={item => item.id}
          contentContainerStyle={{ gap: 10, paddingBottom: 40 }}
          refreshing={Boolean(eventsQuery.isRefetching || productsQuery.isRefetching || businessesQuery.isRefetching || clipsQuery.isRefetching)}
          onRefresh={refresh}
          ListFooterComponent={<View style={{ gap: 10, paddingTop: 10 }}>
            {showClips && clipsQuery.isError ? <Button title="Retry saved Clips" variant="secondary" onPress={() => { void clipsQuery.refetch(); }} disabled={clipsQuery.isFetching} /> : showClips && clipsQuery.hasNextPage ? <Button title="More saved Clips" variant="secondary" loading={clipsQuery.isFetchingNextPage} disabled={clipsQuery.isFetching} onPress={() => { if (!clipsQuery.isFetching) void clipsQuery.fetchNextPage({ cancelRefetch: false }); }} /> : null}
            {showBusinesses && businessesQuery.isError ? <Button title="Retry saved businesses" variant="secondary" onPress={() => { void businessesQuery.refetch(); }} disabled={businessesQuery.isFetching} /> : showBusinesses && businessesQuery.hasNextPage ? <Button title="More saved businesses" variant="secondary" loading={businessesQuery.isFetchingNextPage} disabled={businessesQuery.isFetching} onPress={() => { if (!businessesQuery.isFetching) void businessesQuery.fetchNextPage({ cancelRefetch: false }); }} /> : null}
          </View>}
          ListEmptyComponent={
            <EmptyState
              icon="save"
              title={loading ? 'Loading saved items…' : 'Nothing saved yet'}
              description={loadError
                ? 'Some saved items could not be loaded. Pull down to retry.'
                : bucket === 'business' ? 'Save an approved business from its profile to find it here.' : 'Save businesses, Flash posts, Play videos, and marketplace items to find them here.'}
            />
          }
          renderItem={({ item }) => (
            <Card
              onPress={() => openItem(item.kind, item.refId)}
              style={styles.row}>
              {item.imageUrl ? (
                <Image source={{ uri: item.imageUrl }} style={styles.thumb} />
              ) : (
                <View
                  style={[
                    styles.thumb,
                    { backgroundColor: theme.colors.surfaceMuted },
                  ]}
                />
              )}
              <View style={{ flex: 1, gap: 2 }}>
                <Text
                  style={[
                    theme.typography.body,
                    { color: theme.colors.textPrimary, fontWeight: '700' },
                  ]}
                  numberOfLines={2}>
                  {item.title}
                </Text>
                <Text
                  style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
                  numberOfLines={1}>
                  {item.kind}
                  {item.subtitle ? ` · ${item.subtitle}` : ''}
                </Text>
              </View>
              <PressableScale
                accessibilityLabel={`Remove ${item.title}`}
                accessibilityState={{ disabled: removing[item.kind], busy: removing[item.kind] }}
                disabled={removing[item.kind]}
                onPress={() => removeSavedItem(item)}
                style={{ minHeight: 44, justifyContent: 'center', paddingLeft: 8 }}>
                <Text style={[theme.typography.caption, { color: theme.colors.primary }]}>Remove</Text>
              </PressableScale>
            </Card>
          )}
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: 12,
  },
});
