import React, { useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ShopMerchantStockRequestSchema, type Product, type ShopMerchantStockRequest } from '@anticlock/contracts';
import { WorkspaceCard, WorkspaceField, WorkspaceMessage } from '@/features/business-profile/components/BusinessWorkspace';
import { ApiError, apiRequest } from '@/shared/api/client';
import { useShopMerchantCatalogQuery } from '@/shared/api/shopHooks';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';

const editableStatuses = new Set(['draft', 'changes_requested', 'rejected']);
const statusLabels: Record<Product['reviewStatus'], string> = {
  draft: 'Draft',
  pending_review: 'In review',
  changes_requested: 'Changes requested',
  approved: 'Approved',
  rejected: 'Rejected',
  suspended: 'Suspended',
  archived: 'Archived',
};

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function StockEditor({ product, pending, onSave, onCancel }: {
  product: Product;
  pending: boolean;
  onSave: (request: ShopMerchantStockRequest) => void;
  onCancel: () => void;
}) {
  const [price, setPrice] = useState(String(product.price / 100));
  const [inventory, setInventory] = useState(String(product.inventory));
  const [error, setError] = useState<string | null>(null);

  function save() {
    const request = ShopMerchantStockRequestSchema.safeParse({
      price: /^\d+(?:\.\d{1,2})?$/.test(price.trim()) ? Math.round(Number(price) * 100) : NaN,
      inventory: /^\d+$/.test(inventory.trim()) ? Number(inventory) : NaN,
      expectedPrice: product.price,
      expectedInventory: product.inventory,
    });
    if (!request.success) {
      setError('Enter a price greater than zero and a whole number for available stock.');
      return;
    }
    setError(null);
    onSave(request.data);
  }

  return <View style={styles.editor}>
    <WorkspaceField label="Price (₹)" value={price} onChangeText={setPrice} disabled={pending} keyboardType="decimal-pad" />
    <WorkspaceField label="Available stock" value={inventory} onChangeText={setInventory} disabled={pending} keyboardType="number-pad" />
    {error ? <WorkspaceMessage error>{error}</WorkspaceMessage> : null}
    <View style={styles.actions}>
      <Button title="Cancel" variant="secondary" disabled={pending} onPress={onCancel} />
      <Button title="Save" disabled={pending} loading={pending} onPress={save} />
    </View>
  </View>;
}

export function ShopMerchantCatalog({ providerId }: { providerId: string }) {
  const theme = useTheme();
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [editingStock, setEditingStock] = useState<Product | null>(null);
  const [status, setStatus] = useState<{ message: string; error?: boolean } | null>(null);
  const base = `/v1/shop/merchant/${encodeURIComponent(providerId)}/products`;
  const queryKey = ['shop-merchant-catalog', user?.id, providerId];
  const catalog = useShopMerchantCatalogQuery(providerId, user?.id);
  const stockMutation = useMutation({
    mutationFn: ({ id, request }: { id: string; request: ShopMerchantStockRequest }) =>
      apiRequest<{ product: Product }>(`${base}/${encodeURIComponent(id)}/stock`, {
        method: 'PATCH', body: JSON.stringify(request),
      }),
    onSuccess: async () => {
      setEditingStock(null);
      setStatus({ message: 'Price and stock saved.' });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
        queryClient.invalidateQueries({ queryKey: ['shop-discovery'] }),
        queryClient.invalidateQueries({ queryKey: ['business-profile'] }),
      ]);
    },
    onError: async error => {
      setStatus({ error: true, message: error instanceof Error ? error.message : 'Could not save price and stock.' });
      if (error instanceof ApiError && error.code === 'stock_changed') {
        await catalog.refetch();
        setEditingStock(null);
      }
    },
  });

  const products = catalog.data?.pages.flatMap(page => page.products) ?? [];
  const openEditor = (itemId?: string) => navigation.navigate('CreateExploreProduct', { shopProviderId: providerId, itemId });

  return <WorkspaceCard title="Catalog">
    <Button title="Add product" icon="plus" onPress={() => openEditor()} />
    {status ? <WorkspaceMessage error={status.error}>{status.message}</WorkspaceMessage> : null}
    {catalog.isPending ? <ActivityIndicator color={theme.colors.primary} /> : null}
    {catalog.isError ? <>
      <WorkspaceMessage error>Could not load the catalog.</WorkspaceMessage>
      <Button title="Retry" variant="secondary" onPress={() => void catalog.refetch()} />
    </> : null}
    {!catalog.isPending && !catalog.isError && products.length === 0 ?
      <WorkspaceMessage>Your shop has no products yet.</WorkspaceMessage> : null}
    {products.map(product => {
      const photo = product.images.find(image => image.kind !== 'video')?.url ?? product.images[0]?.thumbnailUrl;
      const canEditDraft = product.ownerMobileUserId === user?.id && editableStatuses.has(product.reviewStatus);
      const canUpdateStock = product.status === 'published' && product.reviewStatus === 'approved';
      return <View key={product.id} style={[styles.item, { borderTopColor: theme.colors.borderSoft }]}>
        <View style={styles.product}>
          {photo ? <Image source={{ uri: photo }} style={styles.photo} /> :
            <View style={[styles.photo, styles.placeholder, { backgroundColor: theme.colors.surfaceMuted }]}>
              <AppIcon name="package" size={22} color={theme.colors.textSecondary} />
            </View>}
          <View style={styles.productDetails}>
            <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>{product.name}</Text>
            <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
              {rupees.format(product.price / 100)} · {product.inventory} available
            </Text>
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {product.metadata?.condition === 'new' ? 'New' : 'Used'} · {statusLabels[product.reviewStatus]}
            </Text>
          </View>
        </View>
        {product.reviewReason ? <WorkspaceMessage>{product.reviewReason}</WorkspaceMessage> : null}
        {canEditDraft ? <Button title="Edit draft" variant="secondary" onPress={() => openEditor(product.id)} /> : null}
        {editingStock?.id === product.id ? <StockEditor
          product={editingStock} pending={stockMutation.isPending}
          onCancel={() => setEditingStock(null)}
          onSave={request => stockMutation.mutate({ id: product.id, request })}
        /> : canUpdateStock ? <Button title="Edit price and stock" variant="secondary" disabled={stockMutation.isPending}
          onPress={() => { setStatus(null); setEditingStock(product); }} /> : null}
      </View>;
    })}
    {catalog.hasNextPage ? <Button title="Load more" variant="secondary" loading={catalog.isFetchingNextPage}
      onPress={() => void catalog.fetchNextPage()} /> : null}
  </WorkspaceCard>;
}

const styles = StyleSheet.create({
  item: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14, gap: 10 },
  product: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  productDetails: { flex: 1, gap: 3 },
  photo: { width: 54, height: 54, borderRadius: 10 },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  editor: { gap: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
