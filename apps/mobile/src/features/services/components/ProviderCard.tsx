import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';
import { MarketplaceProvider } from '@/shared/data/services';
import { Card } from '@/shared/components/Card';
import { Glass } from '@/shared/components/Glass';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { MarketplaceRating } from './ProviderGoogle';
import { ProviderCardMedia } from './ProviderCardMedia';
import { healthTheme } from '@/shared/theme/healthTheme';
import { pilotServicePriceLabel } from '@/features/business-profile/components/PilotServicePresentation';

export function ProviderCard({
  provider,
  onPress,
  onPlayVideo,
  health = false,
  visible = true,
  previewActive = false,
  onPreviewReady,
  onPreviewFailed,
}: {
  provider: MarketplaceProvider;
  onPress?: () => void;
  onPlayVideo: (providerId: string) => void;
  health?: boolean;
  visible?: boolean;
  previewActive?: boolean;
  onPreviewReady?: (id: string) => void;
  onPreviewFailed?: (id: string, url: string) => void;
}) {
  const theme = useTheme();
  const [failedPreview, setFailedPreview] = useState<string>();
  const price = provider.serviceDetails
    ? pilotServicePriceLabel(
        provider.serviceDetails,
        provider.priceFrom ?? null,
      )
    : provider.priceFrom != null
    ? `From Rs ${provider.priceFrom}`
    : null;
  const handlePreviewReady = useCallback(
    () => onPreviewReady?.(provider.id),
    [onPreviewReady, provider.id],
  );
  const handlePreviewFailed = useCallback(
    (url: string) => {
      setFailedPreview(url);
      onPreviewFailed?.(provider.id, url);
    },
    [onPreviewFailed, provider.id],
  );

  const media = (
    <ProviderCardMedia
      providerId={provider.id}
      key={`${provider.id}:${provider.introVideoUrl}:${provider.imageUrl}:${provider.fallbackImageUrl}`}
      imageUrl={provider.imageUrl}
      fallbackImageUrl={provider.fallbackImageUrl}
      videoUrl={provider.introVideoUrl}
      visible={visible}
      active={previewActive}
      name={provider.name}
      onPreviewReady={handlePreviewReady}
      onPreviewFailed={handlePreviewFailed}
    />
  );

  return (
    <ProviderCardLayout
      name={provider.name}
      health={health}
      onPress={onPress}
      media={
        provider.introVideoUrl && provider.introVideoUrl !== failedPreview ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Play ${provider.name} video`}
            onPress={event => {
              event.stopPropagation();
              onPlayVideo(provider.id);
            }}
          >
            {media}
          </Pressable>
        ) : (
          media
        )
      }
      trailing={
        provider.verified ? (
          <AppIcon
            name="check-circle"
            accessibilityLabel={
              provider.reviewStatus === 'approved'
                ? 'Admin Approved'
                : undefined
            }
            size={16}
            color={health ? healthTheme.sky : theme.colors.primary}
          />
        ) : null
      }
    >
      <Text
        style={[
          theme.typography.caption,
          {
            color: health ? healthTheme.textMuted : theme.colors.textSecondary,
          },
        ]}
      >
        {provider.subtitle ?? provider.type}
      </Text>
      {provider.reviewStatus === 'pending_review' ? (
        <Text
          style={[
            theme.typography.caption,
            {
              color: health
                ? healthTheme.textMuted
                : theme.colors.textSecondary,
            },
          ]}
        >
          Pending admin review
        </Text>
      ) : null}
      {visible && provider.verified && (
        <MarketplaceRating id={provider.id} color={health ? healthTheme.navy : undefined} />
      )}
      <View style={styles.meta}>
        <AppIcon name="star" size={13} color={theme.colors.warning} />
        <Text
          style={[
            theme.typography.caption,
            {
              color: health
                ? healthTheme.textMuted
                : theme.colors.textSecondary,
            },
          ]}
        >
          {provider.reviewCount > 0
            ? `${provider.rating} (${provider.reviewCount.toLocaleString('en-IN')}) · Knock`
            : 'New on Knock'}
          {provider.location.area || provider.location.city
            ? ` · ${provider.location.area || provider.location.city}`
            : ''}
          {provider.location.distanceKm != null
            ? ` · ${provider.location.distanceKm.toFixed(1)} km`
            : ''}
        </Text>
      </View>
      {price ? (
        <Text
          style={[
            theme.typography.bodySmall,
            {
              color: health ? healthTheme.navy : theme.colors.primary,
              fontWeight: '700',
            },
          ]}
        >
          {price}
        </Text>
      ) : null}
    </ProviderCardLayout>
  );
}

// Directory entries share the provider layout without claiming a marketplace identity.
export function ProviderCardLayout({
  name,
  media,
  health,
  onPress,
  accessibilityLabel,
  nameLines = 1,
  trailing,
  children,
}: React.PropsWithChildren<{
  name: string;
  media: React.ReactNode;
  health: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  nameLines?: number;
  trailing?: React.ReactNode;
}>) {
  const theme = useTheme();
  const content = (
    <View style={styles.row}>
      {media}
      <View style={{ flex: 1, gap: 4 }}>
        <View style={styles.nameRow}>
          <Text
            style={[
              theme.typography.body,
              {
                color: health ? healthTheme.navy : theme.colors.textPrimary,
                fontWeight: '700',
                flex: 1,
              },
            ]}
            numberOfLines={nameLines}
          >
            {name}
          </Text>
          {trailing}
        </View>
        {children}
      </View>
    </View>
  );

  let card;
  if (health) {
    const surface = (
      <Glass
        variant="health"
        intensity="heavy"
        radius={healthTheme.radiusMd}
        elevated
        style={{ gap: 12, padding: 14 }}
      >
        {content}
      </Glass>
    );
    card = onPress ? (
      <PressableScale
        onPress={onPress}
        accessibilityLabel={accessibilityLabel ?? `Open ${name} profile`}
      >
        {surface}
      </PressableScale>
    ) : (
      surface
    );
  } else {
    card = (
      <Card onPress={onPress} elevated style={{ gap: 12 }}>
        {content}
      </Card>
    );
  }

  return card;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
