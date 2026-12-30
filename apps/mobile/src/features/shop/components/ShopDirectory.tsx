import React, { useCallback, useState, type ReactElement } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  StyleSheet,
  Text,
  View,
  type ScrollViewProps,
  type ViewToken,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import {
  shopMapsSearch,
  type ShopDiscoveryShop,
  type ShopDirectoryEntry,
} from '@anticlock/contracts';
import { ProviderMap } from '@/features/needs/components/ProviderMap';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { FilterPills } from '@/shared/components/FilterPills';
import { PressableScale } from '@/shared/components/PressableScale';
import { FlatList } from '@/shared/components/ScrollToTop';
import { ShopCard } from './ShopDiscoveryCards';
import { type useShopDirectory, useShopGoogle } from '../shopDiscovery';
import {
  categoryLabel,
  openShopLink,
  popularCategories,
  shopPhone,
  shopWebsite,
  useShopColors,
} from '../shopPresentation';
import { Attribution, ShopDetails, place } from './ShopDetails';
import { ShopAction, ShopListing } from './ShopVisuals';

type Row = ShopDirectoryEntry | ShopDiscoveryShop | 'controls';
const viewabilityConfig = {
  minimumViewTime: 350,
  itemVisiblePercentThreshold: 20,
};

function Listing({
  shop,
  live,
  onPress,
}: {
  shop: ShopDirectoryEntry;
  live: boolean;
  onPress: () => void;
}) {
  const colors = useShopColors();
  const google = useShopGoogle(shop.id, live);
  const phone = shopPhone(shop.details.phone);
  const online = shop.merchantProducts.some(p => shopWebsite(p.url));
  const location = place(shop);
  const distance =
    shop.distanceKm != null ? shop.distanceKm.toFixed(1) + ' km' : '';
  return (
    <ShopListing
      name={shop.name}
      google={google}
      label={['Open ' + shop.name, location].filter(Boolean).join(', ')}
      onPress={onPress}
      locality={[location || shop.address, distance]
        .filter(Boolean)
        .join(' · ')}
      actions={
        <>
          {phone ? (
            <ShopAction
              icon="phone"
              title="Call"
              label={'Call ' + shop.name}
              onPress={() => openShopLink('tel:' + phone)}
            />
          ) : (
            <ShopAction
              icon={online ? 'shopping-bag' : 'store'}
              title={online ? 'View products' : 'View shop'}
              label={'View details for ' + shop.name}
              onPress={onPress}
            />
          )}
          <ShopAction
            icon="map-pin"
            title="Google Maps"
            label={'Find ' + shop.name + ' on Google Maps'}
            tone="outline"
            onPress={() =>
              openShopLink(
                shopWebsite(google?.googleMapsUri) ?? shopMapsSearch(shop),
              )
            }
          />
        </>
      }
    >
      <View style={styles.tags}>
        <Text
          numberOfLines={1}
          style={[
            styles.tag,
            { backgroundColor: colors.soft, color: colors.secondary },
          ]}
        >
          {categoryLabel(shop.category)}
        </Text>
        {online && (
          <Text
            style={[
              styles.tag,
              { color: colors.link, backgroundColor: colors.warm },
            ]}
          >
            Online products
          </Text>
        )}
      </View>
      {!!shop.details.openingHours && (
        <Text
          numberOfLines={1}
          style={[styles.caption, { color: colors.secondary }]}
        >
          {shop.details.openingHours}
        </Text>
      )}
      {shop.license !== 'ODbL-1.0' && (
        <Text style={[styles.caption, { color: colors.secondary }]}>
          {shop.sourceName}
        </Text>
      )}
    </ShopListing>
  );
}

export function ShopDirectory({
  entries,
  sellers,
  onSeller,
  search,
  mapsArea,
  query,
  filter,
  onFilter,
  onCategories,
  enabled,
  header,
  refreshControl,
  bottomInset,
}: {
  entries: ShopDirectoryEntry[];
  sellers: ShopDiscoveryShop[];
  onSeller: (id: string) => void;
  search: string;
  mapsArea: string;
  query: ReturnType<typeof useShopDirectory>;
  filter: string;
  onFilter: (filter: string) => void;
  onCategories: () => void;
  enabled: boolean;
  header: ReactElement;
  refreshControl: ScrollViewProps['refreshControl'];
  bottomInset: number;
}) {
  const colors = useShopColors();
  const [map, setMap] = useState(false);
  const [selected, select] = useState<ShopDirectoryEntry>();
  const focused = useIsFocused();
  const live = focused && enabled && !!query.data?.pages[0]?.googleAvailable;
  const [visible, setVisible] = useState<Set<string>>(() => new Set());
  const onVisible = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<Row>[] }) => {
      setVisible(new Set(viewableItems.map(row => row.key)));
    },
    [],
  );
  const total = query.data?.pages[0]?.total ?? 0;
  const hasOsm = entries.some(s => s.license === 'ODbL-1.0');
  const card = (shop: ShopDirectoryEntry) => (
    <Listing
      shop={shop}
      live={live && (map || visible.has(shop.id) || selected?.id === shop.id)}
      onPress={() => {
        Keyboard.dismiss();
        select(shop);
      }}
    />
  );
  const mapsQuery = [
    search,
    filter === 'online' ? '' : filter,
    'shops',
    mapsArea,
  ]
    .filter(Boolean)
    .join(' ');
  const mapsLink = (
    <PressableScale
      accessibilityLabel="Find shops on Google Maps"
      accessibilityRole="link"
      style={styles.mapsLink}
      onPress={() =>
        openShopLink(
          'https://www.google.com/maps/search/?api=1&query=' +
            encodeURIComponent(mapsQuery),
        )
      }
    >
      <AppIcon name="map-pin" size={16} color={colors.link} />
      <Text style={[styles.controlLabel, { color: colors.link }]}>
        Search Google Maps ↗
      </Text>
    </PressableScale>
  );
  const filtered = !!(filter || search);
  const pills = [...new Set(['', filter, 'online', ...popularCategories])].map(
    id => ({ id, label: categoryLabel(id) }),
  );
  const failed = query.isError && !query.isFetchNextPageError;
  const ready = enabled && !query.isLoading && !failed;
  const showList = ready && !map;
  const control = { backgroundColor: colors.surface, borderColor: colors.line };
  const heading =
    filter === 'Mobile phones'
      ? 'Mobile shops'
      : filter
      ? categoryLabel(filter)
      : search
      ? 'Search results'
      : 'Shop directory';
  const controls = (
    <View style={styles.intro}>
      {filtered && (
        <FilterPills
          pills={pills}
          activeId={filter}
          onChange={onFilter}
          accent={colors.text}
        />
      )}
      <View style={styles.tools}>
        <View style={styles.titleBlock}>
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: colors.text }]}
          >
            {heading}
            {filtered && mapsArea !== 'Tamil Nadu' && (
              <Text style={{ color: colors.secondary }}>
                {mapsArea === 'near me' ? ' near you' : ' in ' + mapsArea}
              </Text>
            )}
          </Text>
          {ready && !!entries.length && (
            <Text style={[styles.caption, { color: colors.secondary }]}>
              {entries.length} of {total.toLocaleString('en-IN')} · Unverified
            </Text>
          )}
        </View>
        <View style={styles.tools}>
          <PressableScale
            accessibilityLabel="All categories"
            onPress={onCategories}
            style={[styles.control, control]}
          >
            <AppIcon name="grid" size={16} color={colors.text} />
            <Text style={[styles.controlLabel, { color: colors.text }]}>
              Categories
            </Text>
          </PressableScale>
          <PressableScale
            accessibilityLabel={map ? 'Show list' : 'Show map'}
            onPress={() => setMap(!map)}
            style={[styles.control, control]}
          >
            <AppIcon
              name={map ? 'clipboard-list' : 'map-pin'}
              size={16}
              color={colors.text}
            />
            <Text style={[styles.controlLabel, { color: colors.text }]}>
              {map ? 'List' : 'Map'}
            </Text>
          </PressableScale>
        </View>
      </View>
      {!filtered && (
        <PressableScale
          accessibilityLabel="Online products"
          onPress={() => onFilter('online')}
          style={[styles.online, { backgroundColor: colors.warm }]}
        >
          <AppIcon name="shopping-bag" color={colors.link} size={18} />
          <Text
            style={[
              styles.controlLabel,
              styles.stretch,
              { color: colors.link },
            ]}
          >
            Shops with online products
          </Text>
          <AppIcon name="chevron-right" color={colors.link} size={18} />
        </PressableScale>
      )}
      {hasOsm && <Attribution />}
      {query.isLoading ? (
        <ActivityIndicator
          accessibilityLabel="Loading shop directory"
          color={colors.accent}
        />
      ) : failed ? (
        <Button
          variant="secondary"
          title="Retry directory"
          onPress={() => query.refetch()}
        />
      ) : !entries.length && filter ? (
        <Text style={{ color: colors.secondary }}>
          No matching directory shops
        </Text>
      ) : map && entries.length > 0 ? (
        <ProviderMap
          accessibilityLabel="Shop map"
          entries={entries.map(s => ({
            id: s.id,
            name: s.name,
            location: s,
            card: () => card(s),
          }))}
        />
      ) : null}
    </View>
  );
  const rows: Row[] = [...sellers];
  if (enabled) rows.push('controls');
  if (showList) rows.push(...entries);
  return (
    <>
      <FlatList<Row>
        key={JSON.stringify([filter, search, mapsArea, map])}
        style={[styles.list, { backgroundColor: colors.background }]}
        contentContainerStyle={[styles.content, { paddingBottom: bottomInset }]}
        data={rows}
        onViewableItemsChanged={onVisible}
        viewabilityConfig={viewabilityConfig}
        renderItem={({ item }) =>
          item === 'controls' ? (
            controls
          ) : 'merchantProducts' in item ? (
            card(item)
          ) : (
            <ShopCard
              shop={item}
              live={live && visible.has(item.id)}
              onPress={() => onSeller(item.id)}
            />
          )
        }
        keyExtractor={item => (item === 'controls' ? item : item.id)}
        mainTabPagingEnabled
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        refreshControl={refreshControl}
        ListHeaderComponent={header}
        ListFooterComponent={
          enabled ? (
            <View style={styles.footer}>
              {hasOsm && entries.length > 5 && !map && <Attribution />}
              {ready && query.hasNextPage && (
                <Button
                  title={
                    query.isFetchNextPageError
                      ? 'Retry page'
                      : 'Load more shops'
                  }
                  loading={query.isFetchingNextPage}
                  variant="secondary"
                  onPress={() => query.fetchNextPage()}
                />
              )}
              {mapsLink}
            </View>
          ) : null
        }
      />
      {selected && (
        <ShopDetails
          shop={selected}
          live={live}
          close={() => select(undefined)}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 14, gap: 12 },
  stretch: { flex: 1 },
  list: { flex: 1 },
  intro: { paddingTop: 8, gap: 10 },
  tools: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 7,
  },
  titleBlock: { flexGrow: 1, flexBasis: 138, gap: 3 },
  title: {
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  caption: { fontSize: 12, lineHeight: 16 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  tag: {
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    overflow: 'hidden',
  },
  control: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 44,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 24,
  },
  controlLabel: { fontSize: 13, fontWeight: '600' },
  online: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: 12,
  },
  mapsLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    justifyContent: 'center',
    minHeight: 44,
  },
  footer: { gap: 12 },
});
