import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  RefreshControl,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  useFocusEffect,
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useGenieScreen } from '@/features/assistant/search/useGenieScreen';
import { useSearchTelemetry } from '@/shared/analytics/useSearchTelemetry';
import { isApiEnabled } from '@/shared/api';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { GlassSurface } from '@/shared/components/GlassSurface';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { ScrollView } from '@/shared/components/ScrollToTop';
import { SearchBar } from '@/shared/components/SearchBar';
import { useTheme } from '@/shared/hooks/useTheme';
import { useTabBarBottomInset } from '@/shared/navigation/tabBarInset';
import type {
  MainTabParamList,
  RootStackParamList,
} from '@/shared/navigation/types';
import { useCartStore } from '@/shared/store/cartStore';
import { ShopCard } from '../components/ShopDiscoveryCards';
import { ShopLocationPicker } from '../components/ShopLocationPicker';
import {
  loadShopArea,
  saveShopArea,
  shopAreaLabel,
  useShopDiscovery,
  useShopProfile,
  useShopSearch,
  type ShopArea,
} from '../shopDiscovery';

export function ShopScreen() {
  const theme = useTheme();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<MainTabParamList, 'Shop'>>();
  const count = useCartStore(store => store.count);
  const { viewer } = useShopProfile();
  const { top } = useSafeAreaInsets();
  const bottomInset = useTabBarBottomInset();
  const [query, setQuery] = useState(route.params?.q ?? '');
  const [area, setArea] = useState(loadShopArea);
  const [pickingArea, setPickingArea] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const search = useShopSearch(query);
  const searchPending = query.trim() !== search;
  const location =
    shopAreaLabel(area) ||
    (area.latitude == null ? 'All areas' : 'Current location');
  useEffect(() => {
    if (route.params?.q !== undefined) setQuery(route.params.q);
  }, [route.params?.q]);
  const discovery = useShopDiscovery(
    {
      ...area,
      ...(area.latitude != null ? { city: undefined, area: undefined } : {}),
      search: search || undefined,
      limit: 40,
    },
    viewer,
    isApiEnabled && !searchPending,
  );
  // Older cached mixed-discovery responses have no explicit seller type.
  // They must not populate this screen while the server/app is being upgraded.
  const shops = useMemo(
    () =>
      isApiEnabled && !searchPending
        ? (discovery.data?.pages[0]?.shops ?? []).filter(
            shop => shop.businessType === 'ECOMMERCE_SELLER',
          )
        : [],
    [discovery.data, searchPending],
  );
  const refresh = useCallback(async () => {
    if (!isApiEnabled) return;
    setRefreshing(true);
    try {
      await discovery.refetch();
    } finally {
      setRefreshing(false);
    }
  }, [discovery.refetch]);
  useFocusEffect(
    useCallback(() => {
      if (isApiEnabled && !searchPending) void discovery.refetch();
    }, [discovery.refetch, searchPending]),
  );
  const openShop = (id: string) => {
    Keyboard.dismiss();
    navigation.navigate('ShopStorefront', {
      providerId: id,
      ...(search ? { source: 'search' as const } : {}),
    });
  };
  const selectArea = (next: ShopArea) => {
    saveShopArea(next);
    setArea(next);
    setPickingArea(false);
  };
  const loading = isApiEnabled && (searchPending || discovery.isLoading);
  useSearchTelemetry('shop', isApiEnabled ? query.trim() : '', loading || discovery.isPaused,
    discovery.isError, shops.length);
  useGenieScreen(
    {
      domain: 'shop',
      filters: { q: query.trim() || undefined },
      status: loading ? 'loading' : discovery.error ? 'error' : 'ready',
      partial: false,
      rows: shops.map(shop => ({
        id: shop.id,
        name: shop.name,
        detail: [shop.area, shop.city].filter(Boolean).join(', '),
        open: () => openShop(shop.id),
      })),
    },
    next => setQuery(next.q ?? ''),
    true,
    route.key,
  );
  return (
    <ScreenContainer
      padded={false}
      edges={['left', 'right']}
      contentStyle={{
        flex: 1,
        paddingBottom: 0,
        paddingTop:
          Platform.OS === 'android'
            ? Math.max(top, StatusBar.currentHeight ?? 0)
            : top,
      }}
    >
      <GlassSurface
        variant="floating"
        radius={18}
        style={styles.header}
        testID="shop-app-header"
      >
        <PressableScale
          accessibilityLabel={`Shop location, ${location}`}
          onPress={() => setPickingArea(true)}
          style={styles.location}
        >
          <AppIcon name="map-pin" size={21} color={theme.colors.primary} />
          <View style={styles.flex}>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              Shop location
            </Text>
            <Text
              numberOfLines={2}
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textPrimary, fontWeight: '700' },
              ]}
            >
              {location}
            </Text>
          </View>
          <AppIcon
            name="chevron-down"
            size={16}
            color={theme.colors.textSecondary}
          />
        </PressableScale>
        <IconButton
          name="bookmark"
          variant="plain"
          adaptiveGlyph
          accessibilityLabel="Saved shops and products"
          onPress={() => navigation.navigate('ShopSaved')}
        />
        <IconButton
          name="shopping-bag"
          variant="plain"
          adaptiveGlyph
          accessibilityLabel="My orders"
          onPress={() => navigation.navigate('MyOrders')}
        />
        <View>
          <IconButton
            name="cart"
            variant="plain"
            adaptiveGlyph
            accessibilityLabel={`Cart, ${count} ${
              count === 1 ? 'item' : 'items'
            }`}
            onPress={() => navigation.navigate('Checkout')}
          />
          {count > 0 ? (
            <View
              testID="shop-cart-badge"
              pointerEvents="none"
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
              style={[styles.badge, { backgroundColor: theme.colors.primary }]}
            >
              <Text
                style={{
                  color: theme.colors.textInverse,
                  fontSize: 10,
                  fontWeight: '800',
                }}
              >
                {count > 99 ? '99+' : count}
              </Text>
            </View>
          ) : null}
        </View>
      </GlassSurface>
      <View style={styles.search}>
        <SearchBar
          placeholder="Search shops or products"
          emphasized={false}
          value={query}
          onChangeText={value => setQuery(value.slice(0, 100))}
        />
      </View>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={{
          padding: 16,
          paddingBottom: bottomInset,
          gap: 12,
        }}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          isApiEnabled ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
            />
          ) : undefined
        }
      >
        {loading ? (
          <ActivityIndicator
            accessibilityLabel="Loading shops"
            color={theme.colors.primary}
          />
        ) : discovery.error && isApiEnabled ? (
          <View>
            <Text
              accessibilityRole="alert"
              style={{ color: theme.colors.textSecondary }}
            >
              Could not load shops.
            </Text>
            <Button
              title="Retry"
              variant="secondary"
              onPress={() => void refresh()}
            />
          </View>
        ) : shops.length ? (
          shops.map(shop => (
            <ShopCard
              key={shop.id}
              shop={shop}
              onPress={() => openShop(shop.id)}
            />
          ))
        ) : (
          <EmptyState
            icon="store"
            title={search ? 'No matching shops' : 'No shops yet'}
            description={
              search
                ? 'Try another search or location.'
                : 'Shops will appear here once e-commerce sellers are added and approved.'
            }
          />
        )}
      </ScrollView>
      {pickingArea ? (
        <ShopLocationPicker
          current={area}
          viewer={viewer}
          onSelect={selectArea}
          onClose={() => setPickingArea(false)}
        />
      ) : null}
    </ScreenContainer>
  );
}
const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    minHeight: 54,
    marginHorizontal: 12,
    marginTop: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    flexDirection: 'row',
    alignItems: 'center',
  },
  location: {
    flex: 1,
    gap: 6,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  search: { paddingHorizontal: 12, paddingTop: 8 },
  badge: {
    position: 'absolute',
    minWidth: 17,
    minHeight: 17,
    top: 2,
    right: 1,
    borderRadius: 10,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
