import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSavedBusinessesQuery } from '@/features/business-profile/businessSavedHooks';
import { useSavedProductsQuery } from '@/shared/api/shopHooks';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { PressableScale } from '@/shared/components/PressableScale';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { ShopCard, ShopDiscoveryRow } from '../components/ShopDiscoveryCards';
import { useShopProfile } from '../shopDiscovery';

export function ShopSavedScreen() {
  const theme = useTheme();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { viewer } = useShopProfile();
  const [selected, setSelected] = useState<'Shops' | 'Products'>('Shops');
  const businesses = useSavedBusinessesQuery(viewer);
  const products = useSavedProductsQuery(viewer);
  const query = selected === 'Shops' ? businesses : products;
  const shops = businesses.data?.pages.flatMap(page => page.businesses) ?? [];
  const savedProducts = products.data?.products ?? [];
  const empty =
    selected === 'Shops' ? shops.length === 0 : savedProducts.length === 0;
  return (
    <ScreenContainer tabAware={false} scrollable>
      <View style={styles.controls}>
        {(['Shops', 'Products'] as const).map(tab => (
          <PressableScale
            key={tab}
            accessibilityState={{ selected: selected === tab }}
            onPress={() => setSelected(tab)}
            style={[
              styles.tab,
              {
                borderBottomColor:
                  selected === tab
                    ? theme.colors.primary
                    : theme.colors.borderSoft,
              },
            ]}
          >
            <Text
              style={[
                theme.typography.body,
                {
                  color:
                    selected === tab
                      ? theme.colors.primary
                      : theme.colors.textSecondary,
                  fontWeight: '700',
                },
              ]}
            >
              {tab}
            </Text>
          </PressableScale>
        ))}
      </View>
      {query.isLoading ? (
        <ActivityIndicator
          accessibilityLabel="Loading Saved"
          color={theme.colors.primary}
        />
      ) : empty ? (
        <EmptyState
          icon="bookmark"
          title={
            query.isError
              ? 'Could not load Saved'
              : `No saved ${selected.toLowerCase()}`
          }
          actionLabel={query.isError ? 'Retry' : undefined}
          onAction={query.isError ? () => void query.refetch() : undefined}
        />
      ) : selected === 'Shops' ? (
        <>
          {shops.map(shop => (
            <ShopCard
              key={shop.id}
              shop={{ ...shop, imageUrl: shop.coverUrl ?? shop.avatarUrl }}
              onPress={() =>
                navigation.navigate('ShopStorefront', { providerId: shop.id })
              }
            />
          ))}
          {businesses.hasNextPage ? (
            <Button
              title="Load more shops"
              variant="secondary"
              loading={businesses.isFetchingNextPage}
              onPress={() => void businesses.fetchNextPage()}
            />
          ) : null}
        </>
      ) : (
        savedProducts.map(product => (
          <ShopDiscoveryRow
            key={product.id}
            icon="shop"
            title={product.name}
            detail={product.publisher?.displayName}
            onPress={() =>
              navigation.navigate('ProductDetail', { productId: product.id })
            }
          />
        ))
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    minHeight: 44,
    borderBottomWidth: 2,
  },
});
