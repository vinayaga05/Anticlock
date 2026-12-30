import React from 'react';
import type { ShopGoogleDetails } from '@anticlock/contracts';
import { GoogleRating } from '@/shared/components/GoogleRating';
import { LiveDirectoryCard } from '@/features/services/components/ProviderGoogle';
import { StyleSheet, Text, View } from 'react-native';
import { businessDistance } from '@/features/business-profile/businessProfileModel';
import { ProviderCardLayout } from '@/features/services/components/ProviderCard';
import { providerThumbnailStyle } from '@/features/services/components/ProviderCardMedia';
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
}: {
  listing: DirectoryListing;
  distanceKm?: number;
  onPress: () => void;
}) {
  const theme = useTheme();
  const { name, initials, gazette, subtitle, location } =
    doctorPresentation(listing);
  const distance = businessDistance(distanceKm);
  const place = [
    location,
    !gazette && listing.ward ? `Ward ${listing.ward}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const card = (google?: ShopGoogleDetails | null) => (
    <ProviderCardLayout
      health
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
      media={
        <View style={[providerThumbnailStyle, styles.thumbnail]}>
          <Text style={styles.initials}>{initials}</Text>
          <View style={styles.symbol}>
            <AppIcon name="doctor" size={15} color={healthTheme.navy} />
          </View>
        </View>
      }
      trailing={
        <AppIcon name="chevron-right" size={16} color={healthTheme.textMuted} />
      }
    >
      <Text
        style={[theme.typography.caption, styles.metadata]}
        numberOfLines={2}
      >
        {subtitle}
      </Text>
      {place ? (
        <View style={styles.place}>
          <AppIcon
            name={gazette ? 'file-text' : 'location'}
            size={13}
            color={healthTheme.textMuted}
          />
          <Text
            style={[theme.typography.caption, styles.metadata]}
            numberOfLines={2}
          >
            {place}
          </Text>
        </View>
      ) : null}
      <GoogleRating google={google} color={healthTheme.navy} />
      <View style={styles.footer}>
        <UnverifiedBadge />
        {distance && (
          <Text style={[theme.typography.caption, styles.distance]}>
            {distance}
          </Text>
        )}
        {listing.rating != null ? (
          <View style={styles.place}>
            <AppIcon name="star" size={13} color={theme.colors.warning} />
            <Text style={[theme.typography.caption, styles.metadata]}>
              {listing.rating.toFixed(1)}
              {listing.reviewCount != null ? ` (${listing.reviewCount})` : ''}
            </Text>
          </View>
        ) : null}
      </View>
    </ProviderCardLayout>
  );
  return mappedPractice(listing) ? (
    <LiveDirectoryCard id={listing.id}>{card}</LiveDirectoryCard>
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
