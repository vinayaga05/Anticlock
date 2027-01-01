import React, { useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import { healthTheme } from '@/shared/theme/healthTheme';
import { radius } from '@/shared/theme/radius';
import { spacing } from '@/shared/theme/spacing';

export type HealthcareOfferCardData = {
  id: string;
  providerName: string;
  title: string;
  benefit?: string | null;
  imageUrl?: string | null;
  excerpt?: string | null;
  bookable?: boolean;
};

type Props = {
  offers: readonly HealthcareOfferCardData[];
  mode: 'featured' | 'results';
  onViewAll?: () => void;
  onViewOffer: (offerId: string) => void;
  onBookVisit?: (offerId: string) => void;
};

export function HealthcareOfferCards({
  offers,
  mode,
  onViewAll,
  onViewOffer,
  onBookVisit,
}: Props) {
  const theme = useTheme();
  const [carouselWidth, setCarouselWidth] = useState(0);

  if (!offers.length) return null;

  const featured = mode === 'featured';
  const dark = theme.mode === 'dark';
  const headingColor = dark ? theme.colors.textPrimary : healthTheme.navyDeep;
  const actionColor = dark ? healthTheme.sky : theme.colors.primary;
  const cardWidth = Math.min(
    420,
    carouselWidth * (offers.length > 1 ? 0.87 : 1),
  );
  const cards = (width?: number) =>
    offers.map(offer => (
      <OfferCard
        key={offer.id}
        offer={offer}
        featured={featured}
        width={width}
        onViewOffer={() => onViewOffer(offer.id)}
        onBookVisit={
          onBookVisit && offer.bookable
            ? () => onBookVisit(offer.id)
            : undefined
        }
      />
    ));

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text
          accessibilityRole="header"
          style={[
            theme.typography.section,
            styles.heading,
            { color: headingColor },
          ]}
        >
          {featured ? 'Offers near you' : 'Available offers'}
        </Text>
        {featured && onViewAll ? (
          <PressableScale
            onPress={onViewAll}
            accessibilityLabel="View all nearby offers"
            style={styles.viewAll}
          >
            <Text
              style={[
                theme.typography.bodySmall,
                styles.actionLabel,
                { color: actionColor },
              ]}
            >
              View all
            </Text>
          </PressableScale>
        ) : null}
      </View>
      {featured ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onLayout={event => setCarouselWidth(event.nativeEvent.layout.width)}
          contentContainerStyle={styles.carousel}
        >
          {cardWidth > 0 ? cards(cardWidth) : null}
        </ScrollView>
      ) : (
        <View style={styles.rows}>{cards()}</View>
      )}
    </View>
  );
}

function OfferCard({
  offer,
  featured,
  width,
  onViewOffer,
  onBookVisit,
}: {
  offer: HealthcareOfferCardData;
  featured: boolean;
  width?: number;
  onViewOffer: () => void;
  onBookVisit?: () => void;
}) {
  const theme = useTheme();
  const dark = theme.mode === 'dark';
  const titleColor = dark ? theme.colors.textPrimary : healthTheme.navyDeep;
  const metadataColor = dark ? theme.colors.textSecondary : healthTheme.navy;
  const actionColor = dark ? healthTheme.sky : theme.colors.primary;
  const heading = featured ? offer.title : offer.providerName;
  const caption = featured ? offer.providerName : offer.title;

  return (
    <View
      style={[
        styles.card,
        {
          width,
          backgroundColor: dark
            ? theme.colors.surface
            : featured
            ? healthTheme.backgroundSoft
            : healthTheme.white,
          borderColor: dark ? theme.colors.borderStrong : healthTheme.navySoft,
        },
        featured ? styles.featuredCard : styles.resultCard,
      ]}
    >
      <OfferImage uri={offer.imageUrl} featured={featured} />
      <View style={[styles.detail, featured && styles.featuredDetail]}>
        {featured && offer.benefit ? (
          <OfferBadge label={offer.benefit} />
        ) : null}
        <Text
          style={[
            theme.typography.bodyBold,
            styles.offerTitle,
            { color: titleColor },
          ]}
        >
          {heading}
        </Text>
        {!featured && offer.benefit ? (
          <OfferBadge label={offer.benefit} />
        ) : null}
        <Text style={[theme.typography.bodySmall, { color: metadataColor }]}>
          {caption}
        </Text>
        {!featured && offer.excerpt ? (
          <Text
            numberOfLines={2}
            style={[theme.typography.caption, { color: metadataColor }]}
          >
            {offer.excerpt}
          </Text>
        ) : null}
        <View style={styles.actions}>
          <PressableScale
            accessibilityLabel={`View offer, ${offer.providerName}, ${offer.title}`}
            onPress={onViewOffer}
            style={[
              styles.action,
              featured
                ? styles.featuredAction
                : [styles.outlinedAction, { borderColor: actionColor }],
            ]}
          >
            <Text
              style={[
                theme.typography.bodySmall,
                styles.actionLabel,
                { color: actionColor },
              ]}
            >
              View offer
            </Text>
            {featured ? (
              <AppIcon name="arrow-right" size={15} color={actionColor} />
            ) : null}
          </PressableScale>
          {!featured && onBookVisit ? (
            <PressableScale
              accessibilityLabel={`Book visit, ${offer.providerName}`}
              onPress={onBookVisit}
              style={[
                styles.action,
                styles.bookAction,
                { backgroundColor: theme.colors.primary },
              ]}
            >
              <Text
                style={[
                  theme.typography.bodySmall,
                  styles.actionLabel,
                  { color: palette.white },
                ]}
              >
                Book visit
              </Text>
            </PressableScale>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function OfferBadge({ label }: { label: string }) {
  return (
    <View style={styles.badge}>
      <AppIcon name="sticker" size={14} color={palette.white} />
      <Text style={styles.badgeLabel}>{label}</Text>
    </View>
  );
}

function OfferImage({
  uri,
  featured,
}: {
  uri?: string | null;
  featured: boolean;
}) {
  const theme = useTheme();
  const [failedUri, setFailedUri] = useState<string>();
  if (!uri || uri === failedUri) return null;

  return (
    <View
      style={[
        styles.image,
        featured ? styles.featuredImage : styles.resultImage,
        { backgroundColor: theme.colors.surfaceMuted },
      ]}
    >
      <Image
        accessible={false}
        source={{ uri }}
        resizeMode="cover"
        onError={() => setFailedUri(uri)}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.xs },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    minHeight: 44,
  },
  heading: { flexShrink: 1, fontWeight: '700' },
  viewAll: { justifyContent: 'center', minHeight: 44 },
  carousel: { gap: spacing.md },
  rows: { gap: spacing.md },
  card: { borderWidth: 1, borderRadius: radius.md, overflow: 'hidden' },
  featuredCard: { flexDirection: 'row-reverse', minHeight: 130 },
  resultCard: { flexDirection: 'row', padding: spacing.md, gap: spacing.md },
  detail: { minWidth: 0, flex: 1, alignItems: 'flex-start', gap: spacing.xs },
  featuredDetail: { padding: spacing.md, paddingBottom: spacing.xs },
  offerTitle: { fontWeight: '700' },
  image: { overflow: 'hidden' },
  featuredImage: { width: '36%' },
  resultImage: {
    width: '27%',
    maxWidth: 112,
    minHeight: 84,
    borderRadius: radius.sm,
  },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.xs,
    backgroundColor: '#087650',
    maxWidth: '100%',
  },
  badgeLabel: {
    flexShrink: 1,
    color: palette.white,
    fontSize: 13,
    fontWeight: '700',
  },
  actions: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  action: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    gap: spacing.xs,
    borderRadius: radius.sm,
  },
  actionLabel: { flexShrink: 1, fontWeight: '700', textAlign: 'center' },
  featuredAction: { paddingHorizontal: 0 },
  outlinedAction: { flexGrow: 1, borderWidth: 1 },
  bookAction: { flexGrow: 1 },
});
