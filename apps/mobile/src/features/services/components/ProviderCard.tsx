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
import { ProviderRatingAndPhotoCredit, type ProviderPhotoCredit } from './ProviderPhotoAttribution';
import { HealthcarePhotoPlaceholder } from './HealthcarePhotoPlaceholder';
import { healthTheme } from '@/shared/theme/healthTheme';
import { businessDistance } from '@/features/business-profile/businessProfileModel';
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
  listing = false,
}: {
  provider: MarketplaceProvider;
  onPress?: () => void;
  onPlayVideo: (providerId: string) => void;
  health?: boolean;
  visible?: boolean;
  previewActive?: boolean;
  onPreviewReady?: (id: string) => void;
  onPreviewFailed?: (id: string, url: string) => void;
  listing?: boolean;
}) {
  const theme = useTheme();
  const clinicalStyle = health && !listing;
  const [failedPreview, setFailedPreview] = useState<string>();
  const distanceKm = provider.location.distanceKm;
  const distance = listing
    ? businessDistance(distanceKm, 'km')
    : distanceKm != null ? `${distanceKm.toFixed(1)} km` : null;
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

  const renderCard = (media: React.ReactNode, photoCredit?: ProviderPhotoCredit) => (
    <ProviderCardLayout
      name={provider.name}
      health={health}
      listing={listing}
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
                color={clinicalStyle ? healthTheme.sky : theme.colors.primary}
          />
        ) : null
      }
    >
      <Text
        style={[
          theme.typography.caption,
          {
            color: clinicalStyle ? healthTheme.textMuted : theme.colors.textSecondary,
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
              color: clinicalStyle
                ? healthTheme.textMuted
                : theme.colors.textSecondary,
            },
          ]}
        >
          Pending admin review
        </Text>
      ) : null}
      {visible && provider.verified ? (
        <MarketplaceRating
          id={provider.id}
          color={clinicalStyle ? healthTheme.navy : undefined}
          photoCredit={photoCredit}
        />
      ) : photoCredit ? <ProviderRatingAndPhotoCredit photo={photoCredit} /> : null}
      <View style={styles.meta}>
        <AppIcon name="star" size={13} color={theme.colors.warning} />
        <Text
          style={[
            theme.typography.caption,
            {
              color: clinicalStyle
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
          {distance ? ` · ${distance}` : ''}
        </Text>
      </View>
      {price ? (
        <Text
          style={[
            theme.typography.bodySmall,
            {
              color: clinicalStyle ? healthTheme.navy : theme.colors.primary,
              fontWeight: '700',
            },
          ]}
        >
          {price}
        </Text>
      ) : null}
    </ProviderCardLayout>
  );
  const media = (
    <ProviderCardMedia
      providerId={provider.id}
      key={`${provider.id}:${provider.introVideoUrl}:${provider.imageUrl}:${provider.fallbackImageUrl}`}
      imageUrl={provider.imageUrl}
      fallbackImageUrl={provider.fallbackImageUrl}
      videoUrl={provider.introVideoUrl}
      renderWithPhotoCredit={listing ? renderCard : undefined}
      placeholder={listing ? (
        <HealthcarePhotoPlaceholder hospital={provider.matchedCategoryId === 'health.hospitals' || provider.categoryIds?.includes('health.hospitals')} />
      ) : undefined}
      visible={visible}
      active={previewActive}
      name={provider.name}
      onPreviewReady={handlePreviewReady}
      onPreviewFailed={handlePreviewFailed}
    />
  );
  return listing ? media : renderCard(media);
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
  listing = false,
  children,
}: React.PropsWithChildren<{
  name: string;
  media: React.ReactNode;
  health: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  nameLines?: number;
  trailing?: React.ReactNode;
  listing?: boolean;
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
                color: health && !listing ? healthTheme.navy : theme.colors.textPrimary,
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
  if (listing) {
    const surface = (
      <View style={[styles.listing, { backgroundColor: theme.colors.surface, borderColor: theme.colors.borderStrong }]}>
        {content}
      </View>
    );
    card = onPress ? (
      <PressableScale onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? `Open ${name} profile`}>
        {surface}
      </PressableScale>
    ) : surface;
  } else if (health) {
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
  listing: { padding: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14 },
});
