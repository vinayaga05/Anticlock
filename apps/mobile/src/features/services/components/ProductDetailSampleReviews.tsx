import { ProductDetailText as Text } from '@/features/services/components/ProductDetailText';
import React, { useState } from 'react';
import {
  Image,
  type ImageSourcePropType,
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';

const averageRating = 4.4;
const ratingCount = '128 ratings · 32 reviews';
const ratingDistribution = [68, 18, 8, 3, 3];
const ratingGreen = '#18732C';
const sampleReviews = [
  {
    rating: 5,
    title: 'Great for everyday use',
    comment: 'Easy to carry to the gym and office.',
    author: 'Priya S.',
  },
  {
    rating: 4,
    title: 'Simple and practical',
    comment: 'Handy for my daily routine.',
    author: 'Arun K.',
  },
];

type SamplePhoto = { source: ImageSourcePropType; label: string };

function RatingPill({ rating }: { rating: number }) {
  return (
    <Text
      style={styles.ratingPill}
      accessible
      accessibilityLabel={`${rating} out of 5 stars`}
    >
      {rating} ★
    </Text>
  );
}

export function ProductDetailSampleRating() {
  const { colors, typography } = useTheme();

  return (
    <View style={styles.inline}>
      <RatingPill rating={averageRating} />
      <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
        {ratingCount} · Sample data
      </Text>
    </View>
  );
}

export function ProductDetailSampleReviews({
  photos,
}: {
  photos?: readonly SamplePhoto[];
}) {
  const { colors, typography, mode } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const [selectedPhoto, setSelectedPhoto] = useState<SamplePhoto | null>(null);
  const stackSummary = width < 360 || fontScale > 1.25;
  const chartGreen = mode === 'dark' ? colors.success : ratingGreen;
  const sampleLabelColor =
    mode === 'dark' ? colors.textPrimary : colors.primary;
  const sampleLabelBackground =
    mode === 'dark' ? colors.surfaceBright : colors.primarySoft;

  return (
    <View style={styles.section}>
      <View style={styles.inline}>
        <Text
          accessibilityRole="header"
          style={[typography.section, { color: colors.textPrimary }]}
        >
          Ratings &amp; reviews
        </Text>
        <Text
          style={[
            typography.caption,
            styles.sampleLabel,
            { color: sampleLabelColor, backgroundColor: sampleLabelBackground },
          ]}
        >
          Sample data
        </Text>
      </View>

      <View style={[styles.summary, stackSummary && styles.stackedSummary]}>
        <View
          accessible
          accessibilityLabel={`${averageRating} out of 5 stars. ${ratingCount}. Sample data.`}
          style={styles.score}
        >
          <Text style={[styles.average, { color: colors.textPrimary }]}>
            {averageRating}
          </Text>
          <View
            style={styles.stars}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
          >
            {[0, 1, 2, 3, 4].map(index => {
              const isFull = index < Math.floor(averageRating);

              return (
                <View key={index}>
                  <AppIcon
                    name="star"
                    size={16}
                    color={isFull ? chartGreen : colors.textTertiary}
                    fill={isFull ? chartGreen : 'none'}
                  />
                  {!isFull && (
                    <View style={styles.partialStar}>
                      <AppIcon
                        name="star"
                        size={16}
                        color={chartGreen}
                        fill={chartGreen}
                      />
                    </View>
                  )}
                </View>
              );
            })}
          </View>
          <Text style={[typography.caption, { color: colors.textSecondary }]}>
            {ratingCount}
          </Text>
        </View>
        <View
          style={[
            styles.distribution,
            !stackSummary && styles.sideChart,
            { borderColor: colors.borderStrong },
          ]}
        >
          {ratingDistribution.map((percent, index) => (
            <View
              key={5 - index}
              style={styles.chartRow}
              accessible
              accessibilityLabel={`${
                5 - index
              } stars, ${percent} percent of sample ratings`}
            >
              <Text
                style={[
                  typography.bodySmall,
                  styles.chartLabel,
                  { color: colors.textSecondary },
                ]}
              >
                {5 - index} ★
              </Text>
              <View
                style={[
                  styles.barTrack,
                  { backgroundColor: colors.surfaceMuted },
                ]}
              >
                <View
                  style={[
                    styles.barFill,
                    { width: `${percent}%`, backgroundColor: chartGreen },
                  ]}
                />
              </View>
              <Text
                style={[
                  typography.bodySmall,
                  styles.percent,
                  { color: colors.textSecondary },
                ]}
              >
                {percent}%
              </Text>
            </View>
          ))}
        </View>
      </View>

      {!!photos?.length && (
        <View style={styles.photoSection}>
          <Text
            accessibilityRole="header"
            style={[
              typography.body,
              styles.strong,
              { color: colors.textPrimary },
            ]}
          >
            Sample photos
          </Text>
          <View style={styles.photos}>
            {photos.map(photo => (
              <Pressable
                key={photo.label}
                accessibilityRole="button"
                accessibilityLabel={`View sample photo. ${photo.label}`}
                onPress={() => setSelectedPhoto(photo)}
                style={({ pressed }) => [
                  styles.photo,
                  {
                    opacity: pressed ? 0.7 : 1,
                    backgroundColor: colors.surfaceMuted,
                  },
                ]}
              >
                <Image
                  source={photo.source}
                  style={styles.thumbnail}
                  accessible={false}
                />
              </Pressable>
            ))}
          </View>
        </View>
      )}

      <View>
        {sampleReviews.map((review, index) => (
          <View
            key={review.title}
            style={[
              styles.review,
              index > 0 && styles.reviewDivider,
              { borderColor: colors.borderStrong },
            ]}
          >
            <View style={styles.inline}>
              <RatingPill rating={review.rating} />
              <Text
                style={[
                  typography.body,
                  styles.strong,
                  { color: colors.textPrimary },
                ]}
              >
                {review.title}
              </Text>
            </View>
            <Text style={[typography.bodySmall, { color: colors.textPrimary }]}>
              {review.comment}
            </Text>
            <Text style={[typography.caption, { color: colors.textSecondary }]}>
              {review.author} · Sample review
            </Text>
          </View>
        ))}
      </View>

      {selectedPhoto && (
        <Modal
          animationType="none"
          onRequestClose={() => setSelectedPhoto(null)}
        >
          <SafeAreaProvider>
            <SafeAreaView
              style={[styles.viewer, { backgroundColor: colors.background }]}
              accessibilityViewIsModal
            >
              <View style={styles.viewerHeader}>
                <Text
                  accessibilityRole="header"
                  style={[typography.section, { color: colors.textPrimary }]}
                >
                  Sample photo
                </Text>
                <Pressable
                  accessibilityLabel="Close sample photo"
                  accessibilityRole="button"
                  onPress={() => setSelectedPhoto(null)}
                  style={({ pressed }) => [
                    styles.close,
                    {
                      backgroundColor: colors.surfaceMuted,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <AppIcon name="close" size={22} color={colors.textPrimary} />
                </Pressable>
              </View>
              <Image
                source={selectedPhoto.source}
                style={styles.fullImage}
                resizeMode="contain"
                accessible
                accessibilityLabel={selectedPhoto.label}
              />
            </SafeAreaView>
          </SafeAreaProvider>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 14 },
  inline: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  ratingPill: {
    alignSelf: 'flex-start',
    backgroundColor: ratingGreen,
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    borderRadius: 12,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  sampleLabel: {
    borderRadius: 12,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontWeight: '700',
  },
  summary: { flexDirection: 'row', gap: 12 },
  stackedSummary: { flexDirection: 'column' },
  score: { gap: 3 },
  average: { fontSize: 36, fontWeight: '800', letterSpacing: -0.8 },
  stars: { flexDirection: 'row', gap: 1 },
  partialStar: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: '45%',
    overflow: 'hidden',
  },
  distribution: { gap: 3 },
  sideChart: {
    flex: 1,
    borderLeftWidth: StyleSheet.hairlineWidth,
    paddingLeft: 12,
  },
  chartRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  chartLabel: { minWidth: 23 },
  barTrack: { flex: 1, height: 7, borderRadius: 4 },
  barFill: { height: '100%', borderRadius: 4, minWidth: 5 },
  percent: { minWidth: 32, textAlign: 'right', fontVariant: ['tabular-nums'] },
  strong: { fontWeight: '700' },
  photoSection: { gap: 8 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photo: {
    flexGrow: 1,
    flexBasis: '26%',
    maxWidth: 180,
    minHeight: 48,
    aspectRatio: 1.3,
    borderRadius: 8,
    overflow: 'hidden',
  },
  thumbnail: { width: '100%', height: '100%' },
  review: { gap: 3, paddingVertical: 9 },
  reviewDivider: { borderTopWidth: StyleSheet.hairlineWidth },
  viewer: { flex: 1, padding: 16 },
  viewerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  close: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullImage: { flex: 1, width: '100%' },
});
