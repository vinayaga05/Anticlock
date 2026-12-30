import { MerchantProduct } from './MerchantProduct';
import React, { useRef } from 'react';
import {
  Alert,
  type LayoutChangeEvent,
  Modal,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { shopMapsSearch, type ShopDirectoryEntry } from '@anticlock/contracts';
import { ProviderPin } from '@/features/needs/components/ProviderMap';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import {
  categoryLabel,
  gold,
  openShopLink,
  shopPhone,
  shopWebsite,
  useShopColors,
} from '../shopPresentation';
import { useShopGoogle } from '../shopDiscovery';
import { HeroInfo, ShopAction, ShopHeading, ShopHero } from './ShopVisuals';

export function Attribution() {
  const colors = useShopColors();
  return (
    <Text style={[styles.caption, { color: colors.secondary }]}>
      <Text
        accessibilityRole="link"
        onPress={() => openShopLink('https://www.openstreetmap.org/copyright')}
      >
        © OpenStreetMap contributors
      </Text>
      {' · '}
      <Text
        accessibilityRole="link"
        onPress={() =>
          openShopLink('https://opendatacommons.org/licenses/odbl/1-0/')
        }
      >
        ODbL 1.0
      </Text>
    </Text>
  );
}

export function place(shop: ShopDirectoryEntry) {
  return [
    ...new Set(
      [shop.details.locality, shop.city, shop.district].filter(Boolean),
    ),
  ].join(', ');
}

export function ShopDetails({
  shop,
  live,
  close,
}: {
  shop: ShopDirectoryEntry;
  live: boolean;
  close: () => void;
}) {
  const colors = useShopColors();
  const { details } = shop;
  const products = shop.merchantProducts.filter(p => shopWebsite(p.url));
  const scroll = useRef<ScrollView>(null);
  const positions = useRef<Record<string, number>>({});
  const phone = shopPhone(details.phone);
  const website = shopWebsite(details.website);
  const google = useShopGoogle(shop.id, live);
  const maps = shopWebsite(google?.googleMapsUri) ?? shopMapsSearch(shop);
  const locality = place(shop);
  const hours =
    details.openingHours ||
    shop.hours
      .map(h =>
        [
          h.day === 'all' ? 'Daily' : h.day,
          h.closed ? 'Closed' : h.opensAt + ' – ' + h.closesAt,
        ].join(' '),
      )
      .join('\n');
  const osm = shop.license === 'ODbL-1.0';
  const text = { color: colors.text };
  const muted = { color: colors.secondary };
  const source = osm ? 'OpenStreetMap' : shop.sourceName;
  const tabs = [...(products.length ? ['Products'] : []), 'About', 'Location'];
  const anchor = (name: string) => (event: LayoutChangeEvent) => {
    positions.current[name] = event.nativeEvent.layout.y;
  };

  return (
    <Modal
      visible
      animationType="slide"
      onRequestClose={close}
      presentationStyle="pageSheet"
    >
      <SafeAreaView style={styles.safe}>
        <StatusBar barStyle="light-content" />
        <View style={styles.nav}>
          <IconButton
            name="back"
            color="#FFF"
            variant="plain"
            accessibilityLabel="Close shop details"
            onPress={close}
          />
          {tabs.map(tab => (
            <PressableScale
              key={tab}
              accessibilityLabel={'Jump to ' + tab}
              style={styles.tab}
              onPress={() =>
                scroll.current?.scrollTo({
                  y: positions.current[tab] ?? 0,
                  animated: true,
                })
              }
            >
              <Text style={styles.tabText}>{tab}</Text>
            </PressableScale>
          ))}
          <IconButton
            name="share"
            color="#FFF"
            variant="plain"
            accessibilityLabel="Share shop"
            onPress={() =>
              Share.share({
                title: shop.name,
                message: [shop.name, shop.address || locality, maps]
                  .filter(Boolean)
                  .join('\n'),
              }).catch(() => Alert.alert('Could not share this shop'))
            }
          />
        </View>
        <ScrollView
          ref={scroll}
          style={{ backgroundColor: colors.surface }}
          contentContainerStyle={styles.content}
        >
          <ShopHero
            name={shop.name}
            google={google}
            actions={
              <>
                {phone && (
                  <ShopAction
                    icon="phone"
                    title="Call now"
                    label="Call shop"
                    onPress={() => openShopLink('tel:' + phone)}
                  />
                )}
                <ShopAction
                  icon="map-pin"
                  title="Google Maps"
                  label="Search Google Maps"
                  tone={phone ? 'glass' : 'gold'}
                  onPress={() => openShopLink(maps)}
                />
                {website && (
                  <ShopAction
                    icon="globe"
                    title="Website"
                    label="Shop website"
                    tone="green"
                    onPress={() => openShopLink(website)}
                  />
                )}
              </>
            }
          >
            <Text style={styles.subtitle}>
              {[
                categoryLabel(shop.category),
                locality,
                shop.distanceKm != null
                  ? shop.distanceKm.toFixed(1) + ' km'
                  : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {!!shop.address && (
              <HeroInfo icon="map-pin">{shop.address}</HeroInfo>
            )}
            {!!hours && !hours.includes('\n') && (
              <HeroInfo icon="clock">{hours}</HeroInfo>
            )}
          </ShopHero>
          <View style={styles.credit}>
            {osm ? (
              <Attribution />
            ) : (
              <Text style={[styles.caption, muted]}>{shop.sourceName}</Text>
            )}
            <Text style={[styles.caption, muted]}>Unverified</Text>
          </View>
          {products.length > 0 && (
            <View style={styles.section} onLayout={anchor('Products')}>
              <ShopHeading>Online products</ShopHeading>
              {products.map(product => (
                <MerchantProduct key={product.url} product={product} />
              ))}
              <Text style={[styles.caption, muted]}>
                Confirm current prices and branch stock with the merchant.
              </Text>
            </View>
          )}
          <View style={styles.section} onLayout={anchor('About')}>
            <ShopHeading>About the shop</ShopHeading>
            {[...new Set([shop.tamilName, details.englishName])].map(n =>
              n && n !== shop.name ? (
                <Text selectable key={n} style={[styles.name, text]}>
                  {n}
                </Text>
              ) : null,
            )}
            <Text style={[styles.body, text]}>
              {[categoryLabel(shop.category), locality]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {!!hours && (
              <Text selectable style={[styles.body, text]}>
                {hours}
              </Text>
            )}
            {!!details.phone && (
              <Text selectable style={[styles.body, text]}>
                {details.phone}
              </Text>
            )}
            {!!details.email && (
              <Text
                selectable
                accessibilityRole="link"
                style={[styles.body, { color: colors.link }]}
                onPress={() => openShopLink('mailto:' + details.email)}
              >
                {details.email}
              </Text>
            )}
            {!products.length && (
              <Text style={[styles.body, muted]}>
                No product list available. Confirm stock with the shop.
              </Text>
            )}
          </View>
          <View style={styles.section} onLayout={anchor('Location')}>
            <ShopHeading>Location</ShopHeading>
            {!!(shop.address || locality) && (
              <Text selectable style={[styles.body, text]}>
                {shop.address || locality}
              </Text>
            )}
            {details.approximate && (
              <Text style={[styles.caption, muted]}>Approximate location</Text>
            )}
            <ProviderPin name={shop.name} location={shop} />
            <PressableScale
              accessibilityRole="link"
              style={styles.source}
              onPress={() => openShopLink(shop.sourceUrl)}
            >
              <Text style={[styles.body, { color: colors.link }]}>
                View listing on {source} ↗
              </Text>
            </PressableScale>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#08090D' },
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    minHeight: 52,
  },
  tab: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  content: { paddingBottom: 24 },
  subtitle: {
    color: gold,
    textAlign: 'center',
    fontWeight: '600',
    fontSize: 14,
    lineHeight: 19,
  },
  credit: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  section: { paddingTop: 24, gap: 12, paddingHorizontal: 16 },
  caption: { fontSize: 12, lineHeight: 17 },
  body: { fontSize: 15, lineHeight: 22 },
  name: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  source: { minHeight: 44, justifyContent: 'center' },
});
