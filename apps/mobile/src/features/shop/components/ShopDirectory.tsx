import React from 'react';
import { Linking, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import type { ShopDirectoryEntry } from '@anticlock/contracts';
import { apiRequest } from '@/shared/api/client';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { ShopSection } from './ShopDiscoveryCards';

export function ShopDirectory({ city, area, search, latitude, longitude }: {
  city?: string; area?: string; search?: string; latitude?: number; longitude?: number;
}) {
  const { colors, typography } = useTheme();
  const [error, setError] = React.useState('');
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ city, area, search, latitude, longitude })) {
    if (value != null && value !== '') params.set(key, String(value));
  }
  const filter = params.toString();
  const query = useQuery({
    queryKey: ['shop-directory', filter],
    queryFn: ({ signal }) => apiRequest<{ entries: ShopDirectoryEntry[] }>(`/v1/shop/directory?${filter}`, { signal }),
    staleTime: 60_000,
  });
  if (!query.data?.entries.length && !query.error) return null;
  return <ShopSection title="Explore local businesses">
    <Text style={[typography.caption, { color: colors.textSecondary }]}>Public listings from TringoBiz · Updated 13 Dec 2026</Text>
    {query.error ? <Button title="Retry local directory" variant="ghost" onPress={() => void query.refetch()} /> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text> : null}
    {query.data?.entries.map(shop => {
      const hours = shop.hours.find(day => day.day === 'all' && !day.closed);
      return <PressableScale key={shop.id} accessibilityRole="link"
        accessibilityLabel={`Open ${shop.name} on TringoBiz`}
        onPress={() => {
          const source = new URL(shop.sourceUrl);
          if (source.protocol !== 'https:' || source.hostname !== 'tringobiz.com') return;
          void Linking.openURL(shop.sourceUrl).catch(() => setError('Could not open the listing. Please try again.'));
        }}
        style={{ borderWidth: 1, borderColor: colors.borderSoft, backgroundColor: colors.surface,
          borderRadius: 18, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <AppIcon name="shop" size={30} color={colors.primary} />
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '700' }]}>{shop.name}</Text>
          <Text style={[typography.caption, { color: colors.primary }]}>{shop.category.replace(/-/g, ' ')} · {shop.city}</Text>
          <Text numberOfLines={2} style={[typography.bodySmall, { color: colors.textSecondary }]}>{shop.address}</Text>
          {hours ? <Text style={[typography.caption, { color: colors.textSecondary }]}>{hours.opensAt} – {hours.closesAt} · Listed hours</Text> : null}
          <Text style={[typography.caption, { color: colors.primary }]}>View on TringoBiz ↗</Text>
        </View>
      </PressableScale>;
    })}
  </ShopSection>;
}
