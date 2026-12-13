import React, { useEffect, useState, type ReactNode } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { ShopDiscoveryShop } from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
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
        <Text
          accessibilityRole="header"
          style={[
            theme.typography.section,
            styles.flex,
            { color: theme.colors.textPrimary },
          ]}
        >
          {title}
        </Text>
        {action && onAction ? (
          <PressableScale
            accessibilityLabel={`${action} ${title.toLowerCase()}`}
            onPress={onAction}
            style={styles.headingAction}
          >
            <Text
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.primary, fontWeight: '700' },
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
  onPress,
}: {
  shop: Pick<ShopDiscoveryShop, 'id' | 'name' | 'imageUrl' | 'area' | 'city'> &
    Partial<ShopDiscoveryShop>;
  onPress: () => void;
}) {
  const theme = useTheme();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [shop.imageUrl]);
  const hours = shopHours(shop.openingTime, shop.closingTime);
  const distance =
    shop.distanceKm != null && Number.isFinite(shop.distanceKm)
      ? `${shop.distanceKm.toFixed(1)} km`
      : undefined;
  const locality = shopAreaLabel({
    city: shop.city ?? undefined,
    area: shop.area ?? undefined,
  });
  return (
    <PressableScale
      onPress={onPress}
      style={[
        styles.shop,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.borderSoft,
        },
      ]}
    >
      {shop.imageUrl && !failed ? (
        <Image
          accessible={false}
          source={{ uri: shop.imageUrl }}
          onError={() => setFailed(true)}
          style={styles.shopPhoto}
          resizeMode="cover"
        />
      ) : (
        <View
          style={[
            styles.shopPhoto,
            styles.placeIcon,
            { backgroundColor: theme.colors.surfaceMuted },
          ]}
        >
          <AppIcon name="store" size={28} color={theme.colors.primary} />
        </View>
      )}
      <View style={styles.shopDetails}>
        <Text
          style={[
            theme.typography.body,
            styles.title,
            { color: theme.colors.textPrimary },
          ]}
        >
          {shop.name}
        </Text>
        {locality || distance ? (
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            {[locality, distance].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
        {shop.rating ? (
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            {shop.rating.average != null && shop.rating.count > 0
              ? `${shop.rating.average.toFixed(1)} ★ · `
              : ''}
            {shop.rating.count === 1
              ? '1 review'
              : `${shop.rating.count} reviews`}
          </Text>
        ) : null}
        {hours ? (
          <Text
            style={[
              theme.typography.caption,
              { color: theme.colors.textSecondary },
            ]}
          >
            {hours}
          </Text>
        ) : null}
      </View>
      <AppIcon
        name="chevron-right"
        size={18}
        color={theme.colors.textSecondary}
      />
    </PressableScale>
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
  shop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 8,
  },
  shopPhoto: { width: 76, height: 76, borderRadius: 12 },
  placeIcon: { alignItems: 'center', justifyContent: 'center' },
  shopDetails: { flex: 1, gap: 2, paddingVertical: 2 },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 50,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
