import React, { useMemo, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE, type Region } from 'react-native-maps';
import { useQuery } from '@tanstack/react-query';
import type { ShopDirectoryEntry } from '@anticlock/contracts';
import { apiRequest } from '@/shared/api/client';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { ShopSection } from './ShopDiscoveryCards';

type ViewMode = 'list' | 'map';
type DirectoryProps = { city?: string; area?: string; search?: string; latitude?: number; longitude?: number };

function regionFor(entries: ShopDirectoryEntry[], latitude?: number, longitude?: number): Region {
  const first = entries[0];
  return { latitude: latitude ?? first?.latitude ?? 13.0827, longitude: longitude ?? first?.longitude ?? 80.2707, latitudeDelta: entries.length > 1 ? 0.09 : 0.025, longitudeDelta: entries.length > 1 ? 0.09 : 0.025 };
}
function categoryLabel(value: string) { return value.replace(/[-_]/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase()); }
function listedHours(shop: ShopDirectoryEntry) { const hours = shop.hours.find(day => day.day === 'all' && !day.closed); return hours ? `${hours.opensAt} – ${hours.closesAt}` : null; }

export function ShopDirectory({ city, area, search, latitude, longitude }: DirectoryProps) {
  const { colors, typography } = useTheme();
  const map = useRef<MapView>(null);
  const [mode, setMode] = useState<ViewMode>('list');
  const [error, setError] = useState('');
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ city, area, search, latitude, longitude })) if (value != null && value !== '') params.set(key, String(value));
  const filter = params.toString();
  const query = useQuery({ queryKey: ['shop-directory', filter], queryFn: ({ signal }) => apiRequest<{ entries: ShopDirectoryEntry[] }>(`/v1/shop/directory?${filter}`, { signal }), staleTime: 60_000 });
  const entries = query.data?.entries ?? [];
  const region = useMemo(() => regionFor(entries, latitude, longitude), [entries, latitude, longitude]);
  if (!entries.length && !query.error) return null;
  const open = (shop: ShopDirectoryEntry) => {
    const source = new URL(shop.sourceUrl);
    if (source.protocol !== 'https:' || source.hostname !== 'tringobiz.com') return;
    void Linking.openURL(shop.sourceUrl).catch(() => setError('Could not open the business listing. Please try again.'));
  };
  const selectOnMap = (shop: ShopDirectoryEntry) => { setMode('map'); map.current?.animateToRegion({ latitude: shop.latitude, longitude: shop.longitude, latitudeDelta: 0.012, longitudeDelta: 0.012 }, 250); };
  return <ShopSection title={search ? 'Businesses matching your search' : 'Business directory'}>
    <View style={styles.intro}>
      <View style={styles.flex}><Text style={[typography.bodySmall, styles.strong, { color: colors.textPrimary }]}>Choose a business, then browse its catalogue.</Text><Text style={[typography.caption, { color: colors.textSecondary }]}>Business listings from TringoBiz · Updated 13 Dec 2026</Text></View>
      <View style={[styles.switcher, { backgroundColor: colors.surfaceMuted, borderColor: colors.borderSoft }]}>
        {(['list', 'map'] as const).map(item => <PressableScale key={item} accessibilityLabel={`Show businesses as ${item}`} accessibilityState={{ selected: mode === item }} onPress={() => setMode(item)} style={[styles.mode, mode === item && { backgroundColor: colors.surface }]}><AppIcon name={item === 'list' ? 'list' : 'map-pin'} size={16} color={mode === item ? colors.primary : colors.textSecondary} /><Text style={[typography.caption, styles.strong, { color: mode === item ? colors.primary : colors.textSecondary }]}>{item === 'list' ? 'List' : 'Map'}</Text></PressableScale>)}
      </View>
    </View>
    {query.error ? <Button title="Retry directory" variant="ghost" onPress={() => void query.refetch()} /> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text> : null}
    {mode === 'map' ? <View style={[styles.mapFrame, { borderColor: colors.borderSoft }]}>
      <MapView ref={map} provider={PROVIDER_GOOGLE} initialRegion={region} style={StyleSheet.absoluteFill} accessibilityLabel="Business directory map" rotateEnabled={false} pitchEnabled={false}>
        {entries.map((shop, index) => <Marker key={shop.id} coordinate={{ latitude: shop.latitude, longitude: shop.longitude }} title={shop.name} description={`${categoryLabel(shop.category)} · ${shop.city}`} identifier={shop.id}><View style={[styles.marker, { backgroundColor: colors.primary }]}><Text style={{ color: colors.textInverse, fontWeight: '800' }}>{index + 1}</Text></View></Marker>)}
      </MapView><View pointerEvents="none" style={[styles.mapHint, { backgroundColor: colors.surface }]}><AppIcon name="map-pin" size={14} color={colors.primary} /><Text style={[typography.caption, { color: colors.textPrimary }]}>{entries.length} businesses in this area</Text></View>
    </View> : null}
    {mode === 'list' ? <View style={styles.cards}>{entries.map(shop => <PressableScale key={shop.id} accessibilityRole="link" accessibilityLabel={`${shop.name}, ${shop.city}`} onPress={() => open(shop)} style={[styles.card, { borderColor: colors.borderSoft, backgroundColor: colors.surface }]}>
      <View style={[styles.icon, { backgroundColor: colors.primarySoft }]}><AppIcon name="store" size={22} color={colors.primary} /></View><View style={styles.flex}><Text style={[typography.body, styles.strong, { color: colors.textPrimary }]}>{shop.name}</Text><Text style={[typography.caption, { color: colors.primary }]}>{categoryLabel(shop.category)} · {shop.city}</Text><Text numberOfLines={1} style={[typography.bodySmall, { color: colors.textSecondary }]}>{shop.address}</Text><View style={styles.meta}>{listedHours(shop) ? <Text style={[typography.caption, { color: colors.textSecondary }]}>{listedHours(shop)}</Text> : null}{shop.distanceKm != null ? <Text style={[typography.caption, { color: colors.textSecondary }]}>{shop.distanceKm.toFixed(1)} km away</Text> : null}</View></View><PressableScale accessibilityLabel={`Locate ${shop.name} on map`} onPress={() => selectOnMap(shop)} style={styles.locate}><AppIcon name="map-pin" size={18} color={colors.primary} /></PressableScale>
    </PressableScale>)}</View> : null}
  </ShopSection>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 }, strong: { fontWeight: '700' }, intro: { flexDirection: 'row', gap: 10, alignItems: 'center' }, switcher: { flexDirection: 'row', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 2 }, mode: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 34, paddingHorizontal: 8, borderRadius: 9 }, mapFrame: { height: 245, borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, overflow: 'hidden' }, mapHint: { position: 'absolute', left: 12, top: 12, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 7 }, marker: { minWidth: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }, cards: { gap: 9 }, card: { minHeight: 92, flexDirection: 'row', alignItems: 'center', gap: 11, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 11 }, icon: { width: 43, height: 43, borderRadius: 13, alignItems: 'center', justifyContent: 'center' }, meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 }, locate: { minWidth: 42, minHeight: 42, alignItems: 'center', justifyContent: 'center' },
});
