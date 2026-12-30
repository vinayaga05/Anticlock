import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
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
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { SearchBar } from '@/shared/components/SearchBar';
import { useTheme } from '@/shared/hooks/useTheme';
import { useTabBarBottomInset } from '@/shared/navigation/tabBarInset';
import type {
  MainTabParamList,
  RootStackParamList,
} from '@/shared/navigation/types';
import { useCartStore } from '@/shared/store/cartStore';
import {
  PopularCategories,
  ShopCategoryPicker,
} from '../components/ShopCategories';
import { gold, ink, useShopColors } from '../shopPresentation';
import { ShopDirectory } from '../components/ShopDirectory';
import { ShopLocationPicker } from '../components/ShopLocationPicker';
import {
  loadShopArea,
  saveShopArea,
  shopAreaLabel,
  useShopDiscovery,
  useShopDirectory,
  useShopProfile,
  useShopSearch,
  type ShopArea,
} from '../shopDiscovery';

export function ShopScreen() {
  const theme = useTheme();
  const colors = useShopColors();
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
  const [directoryFilter, setDirectoryFilter] = useState('');
  const [choosingCategory, setChoosingCategory] = useState(false);
  const home = !query.trim() && !directoryFilter;
  const selectCategory = (category: string) => {
    Keyboard.dismiss();
    setChoosingCategory(false);
    setDirectoryFilter(category);
  };
  const resetBrowse = useCallback(() => {
    Keyboard.dismiss();
    setQuery('');
    setDirectoryFilter('');
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (home || Platform.OS !== 'android') return;
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        resetBrowse();
        return true;
      });
      return () => back.remove();
    }, [home, resetBrowse]),
  );
  const directory = useShopDirectory(
    area,
    search,
    directoryFilter,
    !searchPending,
  );
  const total = directory.data?.pages[0]?.total;
  const entries =
    isApiEnabled && !searchPending
      ? directory.data?.pages.flatMap(page => page.entries) ?? []
      : [];
  // Directory category names are not seller product UUIDs. Keep unrelated sellers out of filtered listings.
  const showSellers = isApiEnabled && !searchPending && !directoryFilter;
  const discovery = useShopDiscovery(
    {
      ...area,
      ...(area.latitude != null ? { city: undefined, area: undefined } : {}),
      search: search || undefined,
      limit: 40,
    },
    viewer,
    showSellers,
  );
  // Older cached mixed-discovery responses have no explicit seller type.
  // They must not populate this screen while the server/app is being upgraded.
  const shops = useMemo(
    () =>
      showSellers
        ? (discovery.data?.pages[0]?.shops ?? []).filter(
            shop => shop.businessType === 'ECOMMERCE_SELLER',
          )
        : [],
    [discovery.data, showSellers],
  );
  const { refetch: refetchSellers } = discovery;
  const { refetch: refetchDirectory } = directory;
  const refresh = useCallback(async () => {
    if (!isApiEnabled) return;
    setRefreshing(true);
    try {
      await Promise.all([
        !directoryFilter && refetchSellers(),
        refetchDirectory(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [refetchSellers, refetchDirectory, directoryFilter]);
  useFocusEffect(
    useCallback(() => {
      if (showSellers) refetchSellers();
    }, [refetchSellers, showSellers]),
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
  const loading =
    isApiEnabled &&
    (searchPending || (!directoryFilter && discovery.isLoading));
  useSearchTelemetry(
    'shop',
    isApiEnabled ? query.trim() : '',
    loading || directory.isLoading || discovery.isPaused,
    (!directoryFilter && discovery.isError) || directory.isError,
    shops.length + entries.length,
  );
  useGenieScreen(
    {
      domain: 'shop',
      filters: { q: query.trim() || undefined },
      status:
        loading || directory.isLoading
          ? 'loading'
          : (showSellers && discovery.error) || directory.error
          ? 'error'
          : 'ready',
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
  const sellers = (
    <View style={styles.sellers}>
      {loading ? (
        <ActivityIndicator
          accessibilityLabel="Loading shops"
          color={theme.colors.primary}
        />
      ) : !directoryFilter && discovery.error && isApiEnabled ? (
        <View>
          <Text
            accessibilityRole="alert"
            style={{ color: theme.colors.textSecondary }}
          >
            {entries.length
              ? 'Registered sellers unavailable.'
              : 'Could not load shops.'}
          </Text>
          <Button title="Retry" variant="secondary" onPress={refresh} />
        </View>
      ) : shops.length ||
        directoryFilter ||
        entries.length ||
        (isApiEnabled && (directory.isLoading || directory.isError)) ? null : (
        <EmptyState
          icon="store"
          title={search ? 'No matching shops' : 'No shops yet'}
          description={
            search ? 'Try another search or location.' : 'Try another location.'
          }
        />
      )}
    </View>
  );
  return (
    <ScreenContainer
      padded={false}
      edges={['left', 'right']}
      contentStyle={{
        ...styles.body,
        backgroundColor: home ? colors.warm : colors.surface,
        paddingTop:
          Platform.OS === 'android'
            ? Math.max(top, StatusBar.currentHeight ?? 0)
            : top,
      }}
    >
      <View style={styles.header} testID="shop-app-header">
        {!home && (
          <IconButton
            name="back"
            variant="plain"
            accessibilityLabel="Back to all shops"
            onPress={resetBrowse}
          />
        )}
        <PressableScale
          accessibilityLabel={`Shop location, ${location}`}
          onPress={() => setPickingArea(true)}
          style={styles.location}
        >
          <AppIcon
            name="map-pin"
            size={21}
            color={colors.accent}
            strokeWidth={2.4}
          />
          <View style={styles.locationLabel}>
            <Text style={[styles.eyebrow, { color: colors.secondary }]}>
              YOUR AREA
            </Text>
            <Text
              numberOfLines={2}
              style={[styles.locationText, { color: colors.text }]}
            >
              {location}
            </Text>
          </View>
          <AppIcon name="chevron-down" size={16} color={colors.secondary} />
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
              style={[styles.badge, { backgroundColor: gold }]}
            >
              <Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text>
            </View>
          ) : null}
        </View>
      </View>
      {home && (
        <Text
          accessibilityRole="header"
          style={[styles.headline, { color: colors.text }]}
        >
          Explore{' '}
          <Text style={{ color: colors.accent }}>
            {isApiEnabled && total ? total.toLocaleString('en-IN') : 'local'}
          </Text>{' '}
          {total === 1 ? 'shop' : 'shops'}
        </Text>
      )}
      <View style={styles.search}>
        <SearchBar
          placeholder="Search shops or products"
          emphasized={false}
          barStyle={{
            ...styles.searchField,
            backgroundColor: colors.surface,
            borderColor: home ? colors.accent : colors.line,
          }}
          iconColor={home ? colors.accent : colors.secondary}
          value={query}
          onChangeText={value => setQuery(value.slice(0, 100))}
        />
      </View>
      <ShopDirectory
        key={home ? 'home' : 'results'}
        enabled={isApiEnabled && !searchPending}
        search={search}
        mapsArea={
          area.latitude != null
            ? 'near me'
            : shopAreaLabel(area) || 'Tamil Nadu'
        }
        query={directory}
        entries={entries}
        sellers={loading || discovery.error ? [] : shops}
        onSeller={openShop}
        filter={directoryFilter}
        onFilter={selectCategory}
        onCategories={() => setChoosingCategory(true)}
        bottomInset={bottomInset}
        refreshControl={
          isApiEnabled ? (
            <RefreshControl refreshing={refreshing} onRefresh={refresh} />
          ) : undefined
        }
        header={
          <>
            {home && isApiEnabled && (
              <View
                style={[styles.categories, { backgroundColor: colors.warm }]}
              >
                <PopularCategories onFilter={selectCategory} />
              </View>
            )}
            {sellers}
          </>
        }
      />
      {choosingCategory && (
        <ShopCategoryPicker
          filter={directoryFilter}
          onFilter={selectCategory}
          close={() => setChoosingCategory(false)}
        />
      )}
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
  body: { flex: 1, paddingBottom: 0 },
  badgeText: { color: ink, fontSize: 10, fontWeight: '800' },
  searchField: { borderRadius: 28, borderWidth: 1.5 },
  sellers: { gap: 12 },
  header: {
    minHeight: 54,
    marginHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  location: {
    flex: 1,
    gap: 6,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 6,
  },
  locationLabel: { flexShrink: 1 },
  locationText: { fontSize: 15, fontWeight: '800' },
  eyebrow: { fontSize: 10, letterSpacing: 1.2, fontWeight: '700' },
  headline: {
    marginTop: 8,
    marginHorizontal: 18,
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -1,
    fontWeight: '900',
  },
  search: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14 },
  categories: {
    marginHorizontal: -14,
    paddingBottom: 16,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    marginBottom: 10,
  },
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
