import React from 'react';
import { Linking, Text } from 'react-native';
import type { ShopGoogleDetails } from '@anticlock/contracts';
import { useTheme } from '@/shared/hooks/useTheme';

type Aggregate = Pick<
  ShopGoogleDetails,
  'rating' | 'userRatingCount' | 'googleMapsUri'
>;
export function googleScore(google?: Aggregate | null) {
  if (!google) return '';
  const { rating, userRatingCount: count } = google;
  return [
    rating != null ? rating.toFixed(1) + ' ★' : '',
    count != null
      ? count.toLocaleString('en-IN') + (count === 1 ? ' review' : ' reviews')
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function GoogleRating({
  google,
  color,
}: {
  google?: Aggregate | null;
  color?: string;
}) {
  const theme = useTheme();
  const score = googleScore(google);
  if (!score) return null;
  const maps = google?.googleMapsUri;
  const link = maps?.startsWith('https://') ? maps : undefined;
  return (
    <Text
      accessibilityRole={link ? 'link' : undefined}
      style={[
        theme.typography.bodySmall,
        { color: color ?? theme.colors.textPrimary, fontWeight: '600' },
      ]}
      onPress={
        link
          ? event => {
              event.stopPropagation();
              void Linking.openURL(link).catch(() => undefined);
            }
          : undefined
      }
    >
      {score} · Google Maps
    </Text>
  );
}
