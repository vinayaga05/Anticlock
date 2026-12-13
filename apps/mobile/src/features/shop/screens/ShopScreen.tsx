import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  Platform,
  RefreshControl,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import type { ImageSourcePropType } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  useFocusEffect,
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { ShopDiscoveryService } from '@anticlock/contracts';
import { SearchFilterChips } from '@/features/assistant/search/SearchFilterChips';
import { useGenieScreen } from '@/features/assistant/search/useGenieScreen';
import { ShopDirectory } from '../components/ShopDirectory';
import { ShopOfferFeed } from '@/features/shop/local/ShopOffers';
import { isApiEnabled } from '@/shared/api';
import { useProductCategoriesQuery } from '@/shared/api/shopHooks';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { GlassSurface } from '@/shared/components/GlassSurface';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { ScrollView } from '@/shared/components/ScrollToTop';
import { SearchBar } from '@/shared/components/SearchBar';
import {
  getEcommerceCategories,
  getProductsForCategory,
  marketplaceProducts,
} from '@/shared/data/services';
import { useTheme } from '@/shared/hooks/useTheme';
import { useTabBarBottomInset } from '@/shared/navigation/tabBarInset';
import type {
  MainTabParamList,
  RootStackParamList,
} from '@/shared/navigation/types';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useCartStore } from '@/shared/store/cartStore';
import {
  ShopCard,
  ShopDiscoveryRow,
  ShopSection,
} from '../components/ShopDiscoveryCards';
import { ShopLocationPicker } from '../components/ShopLocationPicker';
import {
  ShopProductCard,
  type ShopProductCardItem,
} from '../components/ShopProductCard';
import {
  loadShopArea,
  mapApiProductToCard,
  saveShopArea,
  shopAreaLabel,
  useShopDiscovery,
  useShopProfile,
  useShopSearch,
  type ShopArea,
  type ShopCondition,
} from '../shopDiscovery';
import {
  getPublishedShopCategories,
  getShopCategoryArtworkKey,
  getShopCategoryColumns,
  resolveShopCategoryFilter,
  type ShopCategory,
} from './shopLayout';

const shopCategoryImages: Record<string, ImageSourcePropType> = {
  'ecom.sports': {
    uri: 'https://api.anticlock.online/v1/catalog/images/shop-sports-3d-49d0bed580.webp',
  },
  'ecom.health': {
    uri: 'https://api.anticlock.online/v1/catalog/images/shop-health-3d-9fe520e8d0.webp',
  },
  'ecom.fitness': {
    uri: 'https://api.anticlock.online/v1/catalog/images/shop-fitness-3d-d86eef930f.webp',
  },
  'ecom.beauty': {
    uri: 'https://api.anticlock.online/v1/catalog/images/shop-beauty-3d-d6af1d3394.webp',
  },
  'ecom.garments': {
    uri: 'https://api.anticlock.online/v1/catalog/images/shop-garments-3d-d414bbddad.webp',
  },
  'ecom.property': {
    uri: 'https://api.anticlock.online/v1/catalog/images/shop-property-3d-8b46c935f6.webp',
  },
  'ecom.kitchen': {
    uri: 'https://api.anticlock.online/v1/catalog/images/shop-kitchen-3d-dceaf05962.webp',
  },
  'ecom.games': {
    uri: 'https://api.anticlock.online/v1/catalog/images/shop-games-3d-b28290b438.webp',
  },
  'ecom.electronics': {
    uri: 'https://api.anticlock.online/v1/catalog/images/shop-electronics-3d-a977c75bb4.webp',
  },
};

const tabs = ['For you', 'Shops', 'Products', 'Offers', 'Services'] as const;
type ShopTab = (typeof tabs)[number];

export function ShopScreen() {
  const theme = useTheme();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<MainTabParamList, 'Shop'>>();
  const count = useCartStore(store => store.count);
  const { active, viewer } = useShopProfile();
  const businessProfile =
    active &&
    identityProfileType(active) === 'business' &&
    active.role !== 'analyst'
      ? active
      : null;
  const { width, fontScale } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const topInset =
    Platform.OS === 'android'
      ? Math.max(top, StatusBar.currentHeight ?? 0)
      : top;
  const bottomInset = useTabBarBottomInset();
  const scrollRef = useRef<ScrollView>(null);
  const [tab, setTab] = useState<ShopTab>(
    route.params?.categoryId ? 'Products' : 'For you',
  );
  const [categoryId, setCategoryId] = useState<string | null>(
    route.params?.categoryId ?? null,
  );
  const [query, setQuery] = useState(route.params?.q ?? '');
  const [condition, setCondition] = useState<ShopCondition>();
  const [sort, setSort] = useState<'featured' | 'low' | 'high'>('featured');
  const [maxPrice, setMaxPrice] = useState<number>();
  const [area, setArea] = useState(loadShopArea);
  const [pickingArea, setPickingArea] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const search = useShopSearch(query);
  const searching = Boolean(query.trim());
  const searchPending = query.trim() !== search;
  const locationLabel = shopAreaLabel(area);
  const globe = !locationLabel && area.latitude == null;
  const home = !searching && tab === 'For you';
  const suggestions = searching && tab === 'For you';

  useEffect(() => {
    if (route.params?.q !== undefined) {
      setQuery(route.params.q);
      setTab(route.params.categoryId ? 'Products' : 'For you');
    }
    if (route.params?.categoryId !== undefined) {
      setCategoryId(route.params.categoryId);
      if (route.params.categoryId) setTab('Products');
    }
  }, [route.params?.q, route.params?.categoryId]);

  const categoriesQuery = useProductCategoriesQuery({ enabled: isApiEnabled });
  const categories = useMemo<ShopCategory[]>(
    () =>
      isApiEnabled
        ? getPublishedShopCategories(categoriesQuery.data ?? [])
        : getEcommerceCategories().map(category => ({
            id: category.id,
            name: category.name,
            artworkKey: getShopCategoryArtworkKey(category.id),
          })),
    [categoriesQuery.data],
  );
  const category = resolveShopCategoryFilter(
    categoryId,
    categories,
    categoriesQuery.isLoading,
  );
  const categoryUnavailable =
    category.status === 'loading' || category.status === 'unavailable';
  const focusedProductCategory =
    tab === 'Products' ? category.categoryId : undefined;
  const discoveryEnabled =
    tab !== 'Offers' &&
    !searchPending &&
    !(tab === 'Products' && categoryUnavailable);
  const discovery = useShopDiscovery(
    {
      ...area,
      ...(area.latitude != null ? { city: undefined, area: undefined } : {}),
      search: search || undefined,
      categoryId: focusedProductCategory,
      condition: tab === 'Products' ? condition : undefined,
      maxPrice:
        tab === 'Products' && maxPrice != null
          ? Math.round(maxPrice * 100)
          : undefined,
      productSort: tab === 'Products' && sort !== 'featured' ? sort : undefined,
      limit: home ? 12 : 40,
    },
    viewer,
    discoveryEnabled,
  );
  const { refetch: refetchCategories } = categoriesQuery;
  const { refetch: refetchDiscovery } = discovery;
  useFocusEffect(
    useCallback(() => {
      if (!isApiEnabled) return;
      void refetchCategories();
      if (discoveryEnabled) void refetchDiscovery();
    }, [discoveryEnabled, refetchDiscovery, refetchCategories]),
  );
  const refresh = async () => {
    if (!isApiEnabled) return;
    setRefreshing(true);
    try {
      await Promise.all([
        refetchCategories(),
        discoveryEnabled ? refetchDiscovery() : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const firstPage = discovery.data?.pages[0];
  const shops = firstPage?.shops ?? [];
  const services = firstPage?.services ?? [];
  const products = useMemo<ShopProductCardItem[]>(() => {
    let items: ShopProductCardItem[];
    if (!isApiEnabled) {
      const fixtures =
        categoryId && tab === 'Products'
          ? getProductsForCategory(categoryId)
          : marketplaceProducts.filter(product => !product.isProperty);
      const term = query.trim().toLowerCase();
      items = term
        ? fixtures.filter(product =>
            [product.name, product.description, product.seller].some(value =>
              value?.toLowerCase().includes(term),
            ),
          )
        : [...fixtures];
    } else {
      const rows = discovery.data?.pages.flatMap(page => page.products) ?? [];
      items = [
        ...new Map(rows.map(product => [product.id, product])).values(),
      ].map(mapApiProductToCard);
    }
    if (!isApiEnabled && tab === 'Products') {
      if (condition)
        items = items.filter(product => product.condition === condition);
      if (maxPrice != null)
        items = items.filter(product => product.price <= maxPrice);
      if (sort !== 'featured')
        items.sort((a, b) =>
          sort === 'low' ? a.price - b.price : b.price - a.price,
        );
    }
    return items;
  }, [categoryId, condition, discovery.data, maxPrice, query, sort, tab]);

  const openProduct = (id: string) => {
    Keyboard.dismiss();
    const shopArea = area.area ?? area.city;
    navigation.navigate('ProductDetail', {
      productId: id,
      ...(shopArea ? { shopArea } : {}),
    });
  };
  const openShop = (id: string) => {
    Keyboard.dismiss();
    navigation.navigate('ShopStorefront', {
      providerId: id,
      ...(searching ? { source: 'search' as const } : {}),
    });
  };
  const openService = (service: ShopDiscoveryService) => {
    Keyboard.dismiss();
    navigation.navigate('BusinessProfile', {
      providerId: service.providerId,
      categoryId: service.categoryId,
    });
  };
  const openQuote = () => {
    Keyboard.dismiss();
    navigation.navigate('ShopQuoteRequest', {
      area: area.area ?? area.city,
      search: query.trim() || undefined,
      categoryId: category.categoryId,
    });
  };
  const selectArea = (selected: ShopArea) => {
    saveShopArea(selected);
    setArea(selected);
    setPickingArea(false);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const selectTab = (next: ShopTab) => {
    setTab(next);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const setSearchQuery = (value: string) => {
    setQuery(value.slice(0, 100));
    if (!value.trim() && tab === 'Services') setTab('For you');
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const busy = isApiEnabled && (searchPending || discovery.isLoading);
  useGenieScreen(
    {
      domain: 'shop',
      filters: {
        q: query.trim() || undefined,
        categoryId: categoryId ?? undefined,
        maxPrice,
        sort:
          sort === 'low' ? 'price' : sort === 'high' ? 'highPrice' : undefined,
      },
      status:
        busy || categoriesQuery.isFetching
          ? 'loading'
          : discovery.error
          ? 'error'
          : category.status === 'unavailable'
          ? 'unavailable'
          : 'ready',
      partial: discovery.hasNextPage,
      rows: products.map(product => ({
        id: product.id,
        name: product.name,
        detail: `₹${product.price}`,
        open: () => openProduct(product.id),
      })),
    },
    next => {
      setCategoryId(next.categoryId ?? null);
      setSearchQuery(next.q ?? '');
      setMaxPrice(next.maxPrice);
      setSort(
        next.sort === 'price'
          ? 'low'
          : next.sort === 'highPrice'
          ? 'high'
          : 'featured',
      );
      setTab('Products');
      if (discovery.error || categoriesQuery.error) void refresh();
    },
    true,
    route.key,
  );

  const sectionState = ({
    emptyTitle,
    error,
    onRetry,
    loading,
  }: {
    emptyTitle: string;
    error?: unknown;
    onRetry?: () => void;
    loading?: boolean;
  }) =>
    loading ? (
      <View style={styles.progress} accessibilityLabel="Loading Shop">
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    ) : (
      <View style={styles.resultState}>
        <AppIcon
          name={error ? 'alert' : 'search'}
          size={18}
          color={theme.colors.textSecondary}
        />
        <Text
          accessibilityLiveRegion="polite"
          style={[
            theme.typography.bodySmall,
            styles.flex,
            { color: theme.colors.textSecondary },
          ]}
        >
          {error ? 'Could not load results' : emptyTitle}
        </Text>
        {error && onRetry ? (
          <Button title="Retry" variant="secondary" onPress={onRetry} />
        ) : null}
      </View>
    );
  const quoteAction = (showSearch: boolean) => (
    <View
      style={[
        styles.quote,
        {
          backgroundColor: theme.colors.primarySoft,
          borderColor: theme.colors.borderSoft,
        },
      ]}
    >
      <PressableScale
        accessibilityLabel="Get local quotes"
        onPress={openQuote}
        style={styles.quoteAction}
      >
        <AppIcon name="message-circle" size={22} color={theme.colors.primary} />
        <View style={styles.flex}>
          <Text
            style={[
              theme.typography.body,
              styles.emphasis,
              { color: theme.colors.primary },
            ]}
          >
            Get local quotes
          </Text>
          {showSearch ? (
            <Text
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textPrimary },
              ]}
            >
              Ask nearby shops about {query.trim()}.
            </Text>
          ) : null}
        </View>
        <AppIcon name="chevron-right" size={18} color={theme.colors.primary} />
      </PressableScale>
    </View>
  );
  const productColumns =
    width < 350 || fontScale > 1.35 ? 1 : width >= 720 ? 3 : 2;
  const productGrid = (rows: ShopProductCardItem[]) => (
    <View style={styles.grid}>
      {rows.map(product => (
        <View
          key={product.id}
          style={{ flexBasis: `${100 / productColumns}%`, padding: 4 }}
        >
          <ShopProductCard
            product={product}
            onPress={() => openProduct(product.id)}
          />
        </View>
      ))}
    </View>
  );

  return (
    <ScreenContainer
      padded={false}
      edges={['left', 'right']}
      contentStyle={{ ...styles.screenContent, paddingTop: topInset }}
    >
      <GlassSurface
        variant="floating"
        radius={18}
        style={styles.header}
        testID="shop-app-header"
      >
        <PressableScale
          accessibilityLabel={`Shop location, ${
            locationLabel || (globe ? 'All areas' : 'Current location')
          }`}
          onPress={() => setPickingArea(true)}
          style={styles.locationButton}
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
                styles.emphasis,
                { color: theme.colors.textPrimary },
              ]}
            >
              {locationLabel || (globe ? 'All areas' : 'Current location')}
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
              style={[
                styles.cartBadge,
                { backgroundColor: theme.colors.primary },
              ]}
            >
              <Text
                style={[
                  styles.cartBadgeText,
                  { color: theme.colors.textInverse },
                ]}
              >
                {count > 99 ? '99+' : count}
              </Text>
            </View>
          ) : null}
        </View>
      </GlassSurface>
      <View style={styles.searchBand}>
        <SearchBar
          placeholder="Search shops, products and services"
          emphasized={false}
          value={query}
          onChangeText={setSearchQuery}
        />
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabs}
        >
          {tabs
            .filter(name => name !== 'Services' || searching)
            .map(name => (
              <ShopTabButton
                key={name}
                label={name}
                selected={tab === name}
                onPress={() => selectTab(name)}
              />
            ))}
        </ScrollView>
      </View>
      <ScrollView
        ref={scrollRef}
        style={styles.flex}
        contentContainerStyle={{
          ...styles.content,
          paddingBottom: bottomInset,
        }}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          isApiEnabled && tab !== 'Offers' ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              tintColor={theme.colors.primary}
            />
          ) : undefined
        }
      >
        {home || (tab === 'Products' && !searching) ? (
          <ShopCategoryGrid
            categories={categories}
            loading={categoriesQuery.isLoading}
            failed={Boolean(categoriesQuery.error)}
            selectedId={category.categoryId ?? categoryId}
            columns={getShopCategoryColumns(width - 32, fontScale)}
            onRetry={refetchCategories}
            onSelect={id => {
              setCategoryId(
                id === (category.categoryId ?? categoryId) ? null : id,
              );
              setTab('Products');
            }}
          />
        ) : null}
        {home ? quoteAction(false) : null}
        {businessProfile && home ? (
          <View
            style={[
              styles.sellerPanel,
              { borderColor: theme.colors.borderSoft },
            ]}
          >
            <Text
              style={[
                theme.typography.body,
                styles.flex,
                styles.emphasis,
                { color: theme.colors.textPrimary },
              ]}
            >
              {businessProfile.name}
            </Text>
            <Button
              title="Add product"
              icon="plus"
              accessibilityLabel={`Add product for ${businessProfile.name}`}
              onPress={() =>
                navigation.navigate('CreateExploreProduct', {
                  publisherProfileId: businessProfile.id,
                  publisherProfileType: 'business',
                })
              }
            />
          </View>
        ) : null}
        {home ||
        tab === 'Shops' ||
        (suggestions && !searchPending && shops.length > 0) ? (
          <ShopSection
            title={home ? (globe ? 'Local shops' : 'Nearby shops') : 'Shops'}
            action={shops.length && tab !== 'Shops' ? 'See all' : undefined}
            onAction={() => selectTab('Shops')}
          >
            {!searchPending && shops.length
              ? (tab === 'Shops' ? shops : shops.slice(0, 3)).map(shop => (
                  <ShopCard
                    key={shop.id}
                    shop={shop}
                    onPress={() => openShop(shop.id)}
                  />
                ))
              : sectionState({
                  emptyTitle: globe
                    ? 'No shops available'
                    : 'No shops in this area',
                  error: discovery.error,
                  loading:
                    isApiEnabled && (discovery.isLoading || searchPending),
                  onRetry: () => void discovery.refetch(),
                })}
          </ShopSection>
        ) : null}
        {home || tab === 'Shops' || suggestions ? <ShopDirectory {...area} search={search || undefined} /> : null}
        {home ? (
          <ShopSection
            title="Local offers"
            action="See all"
            onAction={() => selectTab('Offers')}
          >
            <ShopOfferFeed {...area} compact />
          </ShopSection>
        ) : null}
        {tab === 'Offers' ? (
          <ShopOfferFeed {...area} search={query.trim()} />
        ) : null}
        {tab === 'Products' ? (
          <View style={styles.productControls}>
            <View style={styles.controlsRow}>
              <ShopTabButton
                label="All conditions"
                selected={!condition}
                onPress={() => setCondition(undefined)}
              />
              <ShopTabButton
                label="New"
                selected={condition === 'new'}
                onPress={() => setCondition('new')}
              />
              <ShopTabButton
                label="Used"
                selected={condition === 'used'}
                onPress={() => setCondition('used')}
              />
            </View>
            <View style={styles.controlsRow}>
              <ShopTabButton
                label="Under ₹999"
                accessibilityLabel="Products under ₹999"
                selected={maxPrice === 999}
                onPress={() => setMaxPrice(maxPrice === 999 ? undefined : 999)}
              />
              <ShopTabButton
                label={
                  sort === 'low'
                    ? 'Price · Low to high'
                    : sort === 'high'
                    ? 'Price · High to low'
                    : 'Sort'
                }
                accessibilityLabel={`Sort products, ${
                  sort === 'featured' ? 'featured' : sort
                }`}
                selected={sort !== 'featured'}
                onPress={() =>
                  setSort(
                    sort === 'featured'
                      ? 'low'
                      : sort === 'low'
                      ? 'high'
                      : 'featured',
                  )
                }
              />
            </View>
            {maxPrice != null && maxPrice !== 999 ? (
              <SearchFilterChips
                filters={{ maxPrice }}
                onClear={() => setMaxPrice(undefined)}
              />
            ) : null}
          </View>
        ) : null}
        {home ||
        tab === 'Products' ||
        (suggestions && !searchPending && products.length > 0) ? (
          <ShopSection
            title={
              home
                ? 'Recently added'
                : tab === 'Products' && categoryId
                ? categories.find(item => item.id === focusedProductCategory)
                    ?.name ?? 'Products'
                : 'Products'
            }
            action={
              tab !== 'Products' && products.length ? 'See all' : undefined
            }
            onAction={() => selectTab('Products')}
          >
            {tab === 'Products' && isApiEnabled && categoryUnavailable ? (
              category.status === 'loading' ? (
                sectionState({ emptyTitle: '', loading: true })
              ) : (
                <EmptyState
                  icon="shopping-bag"
                  title="Category unavailable"
                  actionLabel="Clear category"
                  onAction={() => setCategoryId(null)}
                />
              )
            ) : searchPending || !products.length ? (
              sectionState({
                emptyTitle:
                  home && !globe
                    ? 'No products in this area'
                    : 'No products found',
                error: discovery.error,
                loading: busy,
                onRetry: () => void refresh(),
              })
            ) : suggestions ? (
              products
                .slice(0, 5)
                .map(product => (
                  <ShopDiscoveryRow
                    key={product.id}
                    icon="shopping-bag"
                    title={product.name}
                    detail={`₹${product.price.toLocaleString('en-IN')}`}
                    onPress={() => openProduct(product.id)}
                  />
                ))
            ) : (
              productGrid(home ? products.slice(0, 6) : products)
            )}
            {tab === 'Products' && discovery.hasNextPage ? (
              <Button
                title="Load more products"
                variant="secondary"
                loading={discovery.isFetchingNextPage}
                onPress={() => void discovery.fetchNextPage()}
              />
            ) : null}
            {tab === 'Products' && discovery.isFetchNextPageError ? (
              <Text
                style={{ color: theme.colors.error }}
                accessibilityLiveRegion="polite"
              >
                Could not load more products. Try again.
              </Text>
            ) : null}
          </ShopSection>
        ) : null}
        {tab === 'Services' ||
        (suggestions && !searchPending && services.length > 0) ? (
          <ShopSection
            title="Services"
            action={suggestions ? 'See all' : undefined}
            onAction={() => selectTab('Services')}
          >
            {!searchPending && services.length
              ? (suggestions ? services.slice(0, 5) : services).map(service => (
                  <ShopDiscoveryRow
                    key={service.id}
                    icon="briefcase"
                    title={service.name}
                    detail={service.providerName || service.description}
                    onPress={() => openService(service)}
                  />
                ))
              : sectionState({
                  emptyTitle: 'No services found',
                  error: discovery.error,
                  loading:
                    isApiEnabled && (discovery.isLoading || searchPending),
                  onRetry: () => void discovery.refetch(),
                })}
          </ShopSection>
        ) : null}
        {suggestions && !searchPending ? (
          <ShopOfferFeed {...area} search={search} compact />
        ) : null}
        {suggestions &&
        (searchPending ||
          discovery.isLoading ||
          discovery.isError ||
          (!shops.length && !products.length && !services.length))
          ? sectionState({
              emptyTitle: 'No matching shops, products or services',
              loading: searchPending || (isApiEnabled && discovery.isLoading),
              error: discovery.error,
              onRetry: () => void discovery.refetch(),
            })
          : null}
        {searching &&
        (suggestions || tab === 'Products') &&
        !searchPending &&
        (isApiEnabled
          ? firstPage?.hasExactProductMatch === false
          : products.length === 0)
          ? quoteAction(true)
          : null}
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

function ShopTabButton({
  label,
  accessibilityLabel,
  selected,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  selected: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <PressableScale
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.tab,
        { borderBottomColor: selected ? theme.colors.primary : 'transparent' },
      ]}
    >
      <Text
        style={[
          theme.typography.bodySmall,
          styles.emphasis,
          {
            color: selected ? theme.colors.primary : theme.colors.textSecondary,
          },
        ]}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

function ShopCategoryGrid({
  categories,
  loading,
  failed,
  selectedId,
  columns,
  onSelect,
  onRetry,
}: {
  categories: ShopCategory[];
  loading: boolean;
  failed: boolean;
  selectedId?: string | null;
  columns: number;
  onSelect: (id: string) => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  return loading ? (
    <View style={styles.progress}>
      <ActivityIndicator color={theme.colors.primary} />
      <Text style={{ color: theme.colors.textSecondary }}>
        Loading product categories…
      </Text>
    </View>
  ) : failed ? (
    <EmptyState
      icon="alert"
      title="Could not load categories"
      actionLabel="Retry categories"
      onAction={onRetry}
    />
  ) : categories.length > 0 ? (
    <ShopSection title="Categories">
      <View style={styles.grid} accessibilityLabel="Product categories">
        {categories.map(item => {
          const selected = selectedId === item.id;
          const source =
            (item.artworkKey
              ? shopCategoryImages[item.artworkKey]
              : undefined) ??
            (item.imageUrl ? { uri: item.imageUrl } : undefined);
          return (
            <PressableScale
              key={item.id}
              accessibilityLabel={item.name}
              accessibilityState={{ selected }}
              onPress={() => onSelect(item.id)}
              style={[styles.category, { flexBasis: `${100 / columns}%` }]}
            >
              <View
                style={[
                  styles.categoryIcon,
                  {
                    backgroundColor: theme.colors.surfaceMuted,
                    borderColor: selected
                      ? theme.colors.primary
                      : theme.colors.borderSoft,
                  },
                ]}
              >
                {source ? (
                  <Image
                    source={source}
                    accessibilityLabel={`${item.name} product category image`}
                    style={styles.categoryImage}
                    resizeMode="cover"
                  />
                ) : (
                  <AppIcon
                    name="shopping-bag"
                    size={26}
                    color={theme.colors.primary}
                  />
                )}
              </View>
              <Text
                numberOfLines={3}
                style={[
                  theme.typography.bodySmall,
                  styles.categoryLabel,
                  {
                    color: selected
                      ? theme.colors.primary
                      : theme.colors.textPrimary,
                  },
                ]}
              >
                {item.name}
              </Text>
            </PressableScale>
          );
        })}
      </View>
    </ShopSection>
  ) : null;
}

const styles = StyleSheet.create({
  screenContent: { flex: 1, paddingBottom: 0 },
  flex: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 14, gap: 18 },
  header: {
    minHeight: 54,
    marginHorizontal: 12,
    marginTop: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    flexDirection: 'row',
    alignItems: 'center',
  },
  locationButton: {
    flex: 1,
    gap: 6,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  emphasis: { fontWeight: '700' },
  cartBadge: {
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
  cartBadgeText: { fontSize: 10, fontWeight: '800' },
  searchBand: { gap: 4, paddingHorizontal: 12, paddingTop: 8 },
  tabs: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  tab: {
    justifyContent: 'center',
    paddingHorizontal: 7,
    paddingVertical: 5,
    minHeight: 44,
    borderBottomWidth: 2,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  category: { alignItems: 'center', gap: 5, padding: 5 },
  categoryIcon: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 52,
    height: 52,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  categoryImage: { width: '100%', height: '100%' },
  categoryLabel: { fontWeight: '600', textAlign: 'center' },
  progress: { alignItems: 'center', gap: 8, padding: 16 },
  resultState: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    gap: 10,
  },
  quote: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16 },
  quoteAction: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
  },
  sellerPanel: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  productControls: { gap: 2 },
  controlsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
