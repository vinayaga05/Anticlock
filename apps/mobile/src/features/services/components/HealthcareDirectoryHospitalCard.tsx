import React from 'react';
import { Text } from 'react-native';
import type { ServiceDirectoryRecord } from '@anticlock/contracts';
import { businessDistance } from '@/features/business-profile/businessProfileModel';
import { UnverifiedBadge } from '@/features/needs/components/DirectoryDoctorCard';
import { AppIcon } from '@/shared/components/AppIcon';
import { GoogleRating, googleScore } from '@/shared/components/GoogleRating';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProviderCardLayout } from './ProviderCard';
import { ProviderCardMedia } from './ProviderCardMedia';
import { HealthcarePhotoPlaceholder } from './HealthcarePhotoPlaceholder';
import {
  ProviderRatingAndPhotoCredit,
  type ProviderPhotoCredit,
} from './ProviderPhotoAttribution';

export function HealthcareDirectoryHospitalCard({
  listing,
  onPress,
}: {
  listing: ServiceDirectoryRecord;
  onPress: () => void;
}) {
  const { colors, typography, mode } = useTheme();
  const photo = listing.googleDetails?.photo;
  const image = listing.details?.image;
  const distance = businessDistance(listing.distanceKm, 'km');
  const location = [
    ...new Set(
      [listing.searchArea || listing.localBody, listing.district].filter(
        Boolean,
      ),
    ),
  ].join(' · ');
  const metadata = [typography.caption, { color: colors.textSecondary }];
  const rating =
    listing.rating != null ? (
      <Text style={metadata}>
        {[
          `${listing.rating.toFixed(1)} ★`,
          listing.reviewCount != null ? `(${listing.reviewCount})` : null,
          listing.ratingSourceName,
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
    ) : (
      <GoogleRating google={listing.googleDetails} />
    );
  const hasGoogleRating =
    listing.rating != null
      ? listing.ratingSourceName?.trim() === 'Google Maps'
      : Boolean(googleScore(listing.googleDetails));
  const renderCard = (
    media: React.ReactNode,
    photoCredit?: ProviderPhotoCredit,
  ) => (
    <ProviderCardLayout
      name={listing.name}
      nameLines={2}
      health
      onPress={onPress}
      accessibilityLabel={[
        `Open ${listing.name} profile`,
        'Unverified',
        location,
        distance,
      ]
        .filter(Boolean)
        .join(', ')}
      media={media}
      trailing={
        <AppIcon name="chevron-right" size={16} color={colors.textSecondary} />
      }
      listing
    >
      <Text style={metadata}>
        {['Hospital', location, distance].filter(Boolean).join(' · ')}
      </Text>
      <ProviderRatingAndPhotoCredit
        rating={rating}
        googleRatingShown={hasGoogleRating}
        photo={photoCredit}
      />
      <UnverifiedBadge dark={mode === 'dark'} />
      {image && !photoCredit ? (
        <Text style={metadata}>
          {image.author} · {image.license}
        </Text>
      ) : null}
    </ProviderCardLayout>
  );
  return image || photo ? (
    <ProviderCardMedia
      directoryPhoto={photo}
      imageUrl={image?.url ?? ''}
      renderWithPhotoCredit={renderCard}
      placeholder={<HealthcarePhotoPlaceholder hospital />}
      active={false}
      name={listing.name}
    />
  ) : (
    renderCard(<HealthcarePhotoPlaceholder hospital standalone />)
  );
}
