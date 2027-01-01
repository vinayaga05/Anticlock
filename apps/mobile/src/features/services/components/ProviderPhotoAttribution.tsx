import React from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import type { ShopGoogleDetails } from '@anticlock/contracts';
import { useTheme } from '@/shared/hooks/useTheme';

export type ProviderPhotoCredit = Pick<
  NonNullable<ShopGoogleDetails['photo']>,
  'googleMapsUri' | 'authorAttributions'
>;

export function photoAttributionLink(label: string, link?: string | null) {
  const url = link?.startsWith('//') ? 'https:' + link : link;
  if (!url?.startsWith('https://')) return label;
  return (
    <Text
      accessibilityRole="link"
      style={styles.link}
      onPress={event => {
        event.stopPropagation();
        void Linking.openURL(url).catch(() => undefined);
      }}
    >
      {label}
    </Text>
  );
}

export function ProviderRatingAndPhotoCredit({
  rating,
  googleRatingShown = false,
  photo,
}: {
  rating?: React.ReactNode;
  googleRatingShown?: boolean;
  photo?: ProviderPhotoCredit;
}) {
  const { mode, typography } = useTheme();
  if (!photo) return <>{rating}</>;
  const authors = photo.authorAttributions ?? [];
  return (
    <View style={styles.group}>
      {rating}
      <Text
        style={[
          typography.caption,
          styles.photoCredit,
          { color: mode === 'dark' ? '#FFFFFF' : '#5E5E5E' },
        ]}
      >
        {!googleRatingShown && 'Photo: '}
        {photoAttributionLink(googleRatingShown ? 'Photo' : 'Google Maps', photo.googleMapsUri)}
        {googleRatingShown && authors.length > 0 && ': '}
        {authors.map((author, index) => (
          <Text key={index}>
            {!googleRatingShown || index > 0 ? ' · ' : ''}
            {photoAttributionLink(
              author.displayName || 'Contributor',
              author.uri,
            )}
          </Text>
        ))}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  link: { textDecorationLine: 'underline' },
  group: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 8,
    rowGap: 4,
  },
  photoCredit: { flexShrink: 1 },
});
