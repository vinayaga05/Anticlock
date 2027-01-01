import React from 'react';
import { GoogleRating, googleScore } from '@/shared/components/GoogleRating';
import { LiveDirectoryCard, type DirectoryDisplay } from '@/features/services/components/ProviderGoogle';
import { ProviderRatingAndPhotoCredit, type ProviderPhotoCredit } from '@/features/services/components/ProviderPhotoAttribution';
import { HealthcarePhotoPlaceholder } from '@/features/services/components/HealthcarePhotoPlaceholder';
import { StyleSheet, Text, View } from 'react-native';
import { businessDistance } from '@/features/business-profile/businessProfileModel';
import { ProviderCardLayout } from '@/features/services/components/ProviderCard';
import { ProviderCardMedia, providerThumbnailStyle } from '@/features/services/components/ProviderCardMedia';
import type { DirectoryListing } from '@/shared/api/localDirectory';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import { healthTheme } from '@/shared/theme/healthTheme';
import { doctorPresentation } from '../doctorPresentation';

export function UnverifiedBadge({ dark = false }: { dark?: boolean }) {
  const color = dark ? palette.amber : healthTheme.navyDeep;
  return (
    <View style={styles.badge}>
      <AppIcon name="info" size={13} color={color} />
      <Text
        accessibilityLabel="Unverified doctor listing"
        style={[styles.badgeText, { color }]}
      >
        Unverified
      </Text>
    </View>
  );
}

export function mappedPractice(listing: DirectoryListing) {
  return (
    listing.kind === 'practice' &&
    listing.latitude != null &&
    listing.longitude != null &&
    /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/.test(
      listing.sourceUrl,
    )
  );
}

export function DirectoryDoctorCard({
  listing,
  distanceKm,
  onPress,
  compact = false,
  onGoogleRating,
}: {
  listing: DirectoryListing;
  distanceKm?: number;
  onPress: () => void;
  compact?: boolean;
  onGoogleRating?: (id: string, rating: number) => void;
}) {
  const theme = useTheme();
  const { name, initials, gazette, subtitle, location } =
    doctorPresentation(listing);
  const hospital = /\b(hospital|nursing home)\b/i.test(subtitle);
  const distance = businessDistance(distanceKm, compact ? 'km' : 'auto');
  const metadata = [theme.typography.caption, styles.metadata, compact && { color: theme.colors.textSecondary }];
  const place = [
    location,
    !gazette && listing.ward ? `Ward ${listing.ward}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const card = (google?: DirectoryDisplay | null) => {
    const googleRating = <GoogleRating google={google} color={compact ? theme.colors.textPrimary : healthTheme.navy} />;
    const hasGoogleRating = Boolean(googleScore(google));
    const storedRating = listing.rating != null && (!compact || google?.rating == null) ? (
      <View style={styles.place}>
        <AppIcon name="star" size={13} color={theme.colors.warning} />
        <Text style={metadata}>
          {listing.rating.toFixed(1)}
          {listing.reviewCount != null ? ` (${listing.reviewCount})` : ''}
          {compact && listing.ratingSourceName ? ` · ${listing.ratingSourceName}` : ''}
        </Text>
      </View>
    ) : null;
    const renderCard = (media: React.ReactNode, photoCredit?: ProviderPhotoCredit) => (
      <ProviderCardLayout
        health
        listing={compact}
        name={name}
        nameLines={2}
        onPress={onPress}
        accessibilityLabel={[
          `Open ${name} profile`,
          'Unverified',
          subtitle,
          place,
          distance,
        ]
          .filter(Boolean)
          .join(', ')}
        media={media}
        trailing={
          <AppIcon name="chevron-right" size={16} color={healthTheme.textMuted} />
        }
      >
        <Text
          style={metadata}
          numberOfLines={2}
        >
          {subtitle}
        </Text>
        {place ? (
          <View style={styles.place}>
            <AppIcon
              name={gazette ? 'file-text' : 'location'}
              size={13}
              color={compact ? theme.colors.textSecondary : healthTheme.textMuted}
            />
            <Text
              style={metadata}
              numberOfLines={2}
            >
              {place}
            </Text>
          </View>
        ) : null}
        {photoCredit ? (
          <ProviderRatingAndPhotoCredit
            rating={hasGoogleRating ? googleRating : storedRating}
            googleRatingShown={hasGoogleRating || (Boolean(storedRating) && listing.ratingSourceName?.trim() === 'Google Maps')}
            photo={photoCredit}
          />
        ) : googleRating}
        {!compact && mappedPractice(listing) && (
          <Text style={[theme.typography.caption, styles.metadata]}>
            © OpenStreetMap contributors · ODbL
          </Text>
        )}
        <View style={styles.footer}>
          <UnverifiedBadge dark={compact && theme.mode === 'dark'} />
          {distance && (
            <Text style={[theme.typography.caption, styles.distance,
              compact && { color: theme.colors.textPrimary }]}>
              {distance}
            </Text>
          )}
          {(!photoCredit || hasGoogleRating) && storedRating}
        </View>
      </ProviderCardLayout>
    );
    if (google?.photo) {
      const media = (
        <ProviderCardMedia
          directoryPhoto={google.photo}
          onDirectoryPhotoError={google.onPhotoError}
          renderWithPhotoCredit={compact ? renderCard : undefined}
          placeholder={compact ? <HealthcarePhotoPlaceholder hospital={hospital} /> : undefined}
          imageUrl=""
          active={false}
          name={name}
        />
      );
      return compact ? media : renderCard(media);
    }
    if (compact) return renderCard(<HealthcarePhotoPlaceholder hospital={hospital} standalone />);
    return renderCard(
      <View style={[providerThumbnailStyle, styles.thumbnail]}>
        <Text style={styles.initials}>{initials}</Text>
        <View style={styles.symbol}>
          <AppIcon name="doctor" size={15} color={healthTheme.navy} />
        </View>
      </View>,
    );
  };
  return mappedPractice(listing) ? (
    <LiveDirectoryCard id={listing.id} onGoogleRating={onGoogleRating}>
      {card}
    </LiveDirectoryCard>
  ) : (
    card()
  );
}

const styles = StyleSheet.create({
  thumbnail: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: healthTheme.background,
  },
  initials: {
    fontSize: 27,
    fontWeight: '600',
    color: healthTheme.navy,
    letterSpacing: -0.5,
  },
  symbol: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    padding: 5,
    borderRadius: 13,
    backgroundColor: healthTheme.white,
  },
  distance: { fontWeight: '700', color: healthTheme.navy },
  metadata: { flexShrink: 1, color: healthTheme.textMuted },
  place: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 5,
  },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    backgroundColor: palette.amberSoft,
  },
  badgeText: { fontSize: 11, fontWeight: '600', flexShrink: 1 },
});
