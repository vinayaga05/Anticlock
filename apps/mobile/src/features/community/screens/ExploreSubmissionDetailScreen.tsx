import React from 'react';
import { ActivityIndicator, Alert, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ExploreEvent, Product } from '@anticlock/contracts';
import { ProductDetailGallery } from '@/features/services/components/ProductDetailGallery';
import {
  DetailButton as ProductDetailButton,
  ProductDetailContent,
} from '@/features/services/screens/ProductDetailScreen';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { AppHeader } from '@/shared/components/AppHeader';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { EmptyState } from '@/shared/components/EmptyState';
import { useTheme } from '@/shared/hooks/useTheme';
import { reviewStatusLabel, visibilityLabel } from '@/shared/data/explore';
import { RootStackParamList } from '@/shared/navigation/types';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import {
  useExploreEventQuery,
  useManageExploreEventMutation,
} from '@/shared/api/exploreHooks';
import {
  useManageUserProductMutation,
  useProductCategoriesQuery,
  useProductQuery,
} from '@/shared/api/shopHooks';

function SubmissionStatus({ item, children }: React.PropsWithChildren<{
  item: ExploreEvent | Product;
}>) {
  const theme = useTheme();
  return (
    <Card style={styles.status}>
      <Text style={[theme.typography.section, { color: theme.colors.textPrimary }]}>
        {reviewStatusLabel(item.reviewStatus)}
      </Text>
      <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
        {visibilityLabel(item.requestedVisibility)}
      </Text>
      {item.reviewReason ? (
        <Text style={[theme.typography.bodySmall, { color: theme.colors.warning }]}>
          Reason: {item.reviewReason}
        </Text>
      ) : null}
      {children}
    </Card>
  );
}

function EventSubmissionView({ item, busy, onEdit, onArchive, onDelete }: {
  item: ExploreEvent;
  busy: boolean;
  onEdit: () => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  const theme = useTheme();
  const imageUrl = item.media[0]?.url;
  const editable = ['draft', 'changes_requested', 'rejected'].includes(item.reviewStatus);
  const canArchive = ['approved', 'suspended'].includes(item.reviewStatus);

  return (
    <ScreenContainer scrollable tabAware={false}>
      <AppHeader title="My Event" showBrand={false} showActions={false} />
      {imageUrl ? <Image source={{ uri: imageUrl }} style={styles.hero} /> : null}
      <Text style={[theme.typography.largeTitle, { color: theme.colors.textPrimary }]}>{item.title}</Text>
      {item.description ? <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>{item.description}</Text> : null}
      <SubmissionStatus item={item} />
      <Card style={{ gap: 6, marginTop: 8 }}>
        <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
          {new Date(item.startsAt).toLocaleString()}
        </Text>
        <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
          {item.availableCapacity} places available
        </Text>
      </Card>

      <View style={{ marginTop: 16, gap: 10 }}>
        {editable ? <Button title="Edit" icon="wrench" disabled={busy} onPress={onEdit} /> : null}
        {canArchive ? <Button title="Archive" variant="secondary" disabled={busy} onPress={onArchive} /> : null}
        {!canArchive && item.reviewStatus !== 'archived' ? (
          <Button title="Delete" variant="secondary" disabled={busy} onPress={onDelete} />
        ) : null}
      </View>
    </ScreenContainer>
  );
}

function EventSubmission({ id }: { id: string }) {
  const navigation = useNavigation<any>();
  const { active } = useActiveProfile();
  const viewer = active ? { id: active.id, type: identityProfileType(active) } : undefined;
  const query = useExploreEventQuery(id, viewer);
  const manage = useManageExploreEventMutation();
  if (query.isLoading) return <ScreenContainer tabAware={false}><EmptyState title="Loading event…" /></ScreenContainer>;
  if (!query.data) return <ScreenContainer tabAware={false}><EmptyState title="Event unavailable" description={query.error instanceof Error ? query.error.message : undefined} /></ScreenContainer>;
  const run = (action: 'archive' | 'delete') => manage.mutate({ id, action }, {
    onSuccess: () => action === 'delete' ? navigation.goBack() : void query.refetch(),
    onError: error => Alert.alert('Could not update event', error instanceof Error ? error.message : 'Please try again.'),
  });
  return <EventSubmissionView item={query.data} busy={manage.isPending}
    onEdit={() => navigation.navigate('CreateExploreEvent', { itemId: id })}
    onArchive={() => run('archive')}
    onDelete={() => Alert.alert('Delete event?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => run('delete') },
    ])} />;
}

function ProductSubmission({ id }: { id: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const theme = useTheme();
  const { active } = useActiveProfile();
  const viewer = active ? { id: active.id, type: identityProfileType(active) } : undefined;
  const query = useProductQuery(id, viewer);
  const product = query.data;
  const { data: categories } = useProductCategoriesQuery({ enabled: Boolean(product?.categoryId) });
  const manage = useManageUserProductMutation();
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Main', { screen: 'Community' });
  };
  const run = (action: 'archive' | 'delete') => manage.mutate({ id, action }, {
    onSuccess: () => action === 'delete' ? goBack() : void query.refetch(),
    onError: error => Alert.alert('Could not update product', error instanceof Error ? error.message : 'Please try again.'),
  });
  const editable = product && ['draft', 'changes_requested', 'rejected'].includes(product.reviewStatus);
  const canArchive = product && ['approved', 'suspended'].includes(product.reviewStatus);
  const canDelete = product && !canArchive && product.reviewStatus !== 'archived';
  const accent = theme.mode === 'dark' ? '#9ABEFF' : theme.colors.primary;
  const confirmDelete = () => Alert.alert('Delete product?', 'This cannot be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => run('delete') },
  ]);

  return (
    <SafeAreaView style={[styles.productScreen, { backgroundColor: theme.colors.surface }]}>
      <View style={[styles.productFrame, styles.productHeader]}>
        <AppHeader title="My Product" showBrand={false} showActions={false} onBack={goBack} />
      </View>
      {query.isLoading ? (
        <View style={styles.productLoading}>
          <ActivityIndicator color={accent} accessibilityLabel="Loading product" />
        </View>
      ) : (
        <ScrollView style={styles.productScreen} contentContainerStyle={[styles.productFrame, styles.productScroll]}>
          {product ? (
            <>
              <ProductDetailGallery media={product.images} productName={product.name} />
              <ProductDetailContent
                product={product}
                name={product.name}
                category={categories?.find(category => category.id === product.categoryId)?.name}
                accent={accent}
                listingStatus={
                  <SubmissionStatus item={product}>
                    <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
                      {product.inventory} in stock
                    </Text>
                  </SubmissionStatus>
                }
              />
            </>
          ) : (
            <EmptyState
              title="Product unavailable"
              description={query.error instanceof Error ? query.error.message : undefined}
              actionLabel="Retry"
              onAction={() => void query.refetch()}
            />
          )}
        </ScrollView>
      )}
      {editable || canArchive || canDelete ? (
        <View style={[styles.productFrame, styles.productFooter, { borderColor: theme.colors.borderSoft }]}>
          {editable ? (
            <ProductDetailButton label="Edit listing" icon="wrench" accent={theme.colors.primary} filled wide disabled={manage.isPending}
              onPress={() => navigation.navigate('CreateExploreProduct', { itemId: id })} />
          ) : null}
          {canArchive ? (
            <ProductDetailButton label="Archive listing" accent={accent} wide disabled={manage.isPending}
              onPress={() => run('archive')} />
          ) : null}
          {canDelete ? (
            <ProductDetailButton label="Delete listing" icon="trash" accent={theme.colors.error} wide disabled={manage.isPending}
              onPress={confirmDelete} />
          ) : null}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

export function ExploreSubmissionDetailScreen() {
  const route = useRoute<RouteProp<RootStackParamList, 'ExploreSubmissionDetail'>>();
  return route.params.kind === 'event'
    ? <EventSubmission id={route.params.itemId} />
    : <ProductSubmission id={route.params.itemId} />;
}

const styles = StyleSheet.create({
  hero: { width: '100%', height: 220, borderRadius: 16, backgroundColor: '#EEE', marginBottom: 12 },
  status: { gap: 6, marginTop: 8 },
  productScreen: { flex: 1 },
  productFrame: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  productHeader: { paddingHorizontal: 8 },
  productScroll: { paddingHorizontal: 8, paddingBottom: 12, gap: 8 },
  productLoading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  productFooter: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
