import React, { type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ShopDiscoveryShop } from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ShopAction, ShopListing, ShopHeading } from './ShopVisuals';
import { useSellerGoogle } from '../useSellerGoogle';
import { useShopColors } from '../shopPresentation';
import { shopAreaLabel, shopHours } from '../shopDiscovery';

export function ShopSection({
  title,
  action,
  onAction,
  children,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={styles.section}>
      <View style={styles.sectionTitle}>
        <View style={styles.flex}>
          <ShopHeading>{title}</ShopHeading>
        </View>
        {action && onAction ? (
          <PressableScale
            accessibilityLabel={`${action} ${title.toLowerCase()}`}
            onPress={onAction}
            style={styles.headingAction}
          >
            <Text
              style={[
                theme.typography.bodySmall,
                styles.title,
                { color: theme.colors.primary },
              ]}
            >
              {action}
            </Text>
            <AppIcon
              name="chevron-right"
              size={16}
              color={theme.colors.primary}
            />
          </PressableScale>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export function ShopCard({
  shop,
  live = false,
  onPress,
}: {
  live?: boolean;
  shop: Pick<ShopDiscoveryShop, 'id' | 'name' | 'imageUrl' | 'area' | 'city'> &
    Partial<ShopDiscoveryShop>;
  onPress: () => void;
}) {
  const colors = useShopColors();
  const google = useSellerGoogle(shop.id, live, !!shop.imageUrl);
  const hours = shopHours(shop.openingTime, shop.closingTime);
  const distance =
    shop.distanceKm != null && Number.isFinite(shop.distanceKm)
      ? `${shop.distanceKm.toFixed(1)} km`
      : undefined;
  const locality = shopAreaLabel({
    city: shop.city ?? undefined,
    area: shop.area ?? undefined,
  });
  const place = [locality, distance].filter(Boolean).join(' · ');
  return (
    <ShopListing
      name={shop.name}
      image={shop.imageUrl}
      google={google}
      locality={place}
      label={['Open ' + shop.name, place].filter(Boolean).join(', ')}
      onPress={onPress}
      actions={
        <ShopAction
          icon="store"
          title="Visit shop"
          label={'Visit ' + shop.name}
          onPress={onPress}
        />
      }
    >
      {shop.rating && shop.rating.count > 0 && (
        <View style={styles.rating}>
          {shop.rating.average != null && (
            <Text style={styles.stars}>{shop.rating.average.toFixed(1)} ★</Text>
          )}
          <Text style={{ color: colors.secondary }}>
            Knock · {shop.rating.count}{' '}
            {shop.rating.count === 1 ? 'review' : 'reviews'}
          </Text>
        </View>
      )}
      {hours && <Text style={{ color: colors.secondary }}>{hours}</Text>}
    </ShopListing>
  );
}

export function ShopDiscoveryRow({
  icon,
  title,
  detail,
  onPress,
}: {
  icon: IconName;
  title: string;
  detail?: string | null;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      style={[styles.result, { borderBottomColor: theme.colors.borderSoft }]}
    >
      <AppIcon name={icon} color={theme.colors.primary} size={20} />
      <View style={styles.flex}>
        <Text
          style={[
            theme.typography.body,
            styles.title,
            { color: theme.colors.textPrimary },
          ]}
        >
          {title}
        </Text>
        {detail ? (
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
            numberOfLines={3}
          >
            {detail}
          </Text>
        ) : null}
      </View>
      <AppIcon
        name="chevron-right"
        size={17}
        color={theme.colors.textSecondary}
      />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  section: { gap: 10 },
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 36,
  },
  headingAction: {
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
    minHeight: 44,
  },
  title: { fontWeight: '700' },
  rating: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  stars: {
    fontWeight: '700',
    color: '#FFF',
    backgroundColor: '#09784A',
    borderRadius: 6,
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 50,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
