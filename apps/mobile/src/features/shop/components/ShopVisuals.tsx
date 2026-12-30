import { googleScore } from '@/shared/components/GoogleRating';
import React, { useState, type ReactNode } from 'react';
import {
  Image,
  type ImageURISource,
  type ImageSourcePropType,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { ShopGoogleDetails } from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import {
  gold,
  ink,
  openShopLink,
  shopWebsite,
  useShopColors,
} from '../shopPresentation';

export function ShopAction({
  title,
  label,
  icon,
  onPress,
  tone = 'gold',
}: {
  title: string;
  label?: string;
  icon: IconName;
  onPress: () => void;
  tone?: 'gold' | 'outline' | 'glass' | 'green';
}) {
  const colors = useShopColors();
  const color =
    tone === 'gold' ? ink : tone === 'outline' ? colors.text : '#FFF';
  const backgroundColor = {
    gold,
    outline: colors.surface,
    glass: 'rgba(0,0,0,0.28)',
    green: '#09784A',
  }[tone];
  return (
    <PressableScale
      accessibilityLabel={label ?? title}
      onPress={onPress}
      style={[
        styles.action,
        {
          backgroundColor,
          borderColor:
            tone === 'glass'
              ? gold
              : tone === 'outline'
              ? colors.line
              : backgroundColor,
        },
      ]}
    >
      <AppIcon name={icon} size={17} color={color} strokeWidth={2} />
      <Text style={[styles.actionLabel, { color }]}>{title}</Text>
    </PressableScale>
  );
}

export function ShopHeading({ children }: { children: ReactNode }) {
  const colors = useShopColors();
  return (
    <View style={styles.heading}>
      <Text
        accessibilityRole="header"
        style={[styles.headingText, { color: colors.text }]}
      >
        {children}
      </Text>
      <View style={styles.underline} />
    </View>
  );
}

function GoogleCredit({
  google,
  photo,
  hero = false,
}: {
  google: ShopGoogleDetails;
  photo: boolean;
  hero?: boolean;
}) {
  const colors = useShopColors();
  const authors = photo ? google.photo?.authorAttributions : undefined;
  const link = shopWebsite(google.googleMapsUri ?? google.photo?.googleMapsUri);
  const color = hero ? '#FFF' : colors.secondary;
  return (
    <Text style={[styles.credit, { color }, hero && styles.heroCredit]}>
      <Text
        accessibilityRole={link ? 'link' : undefined}
        onPress={link ? () => openShopLink(link) : undefined}
        style={styles.brand}
      >
        Google Maps
      </Text>
      {authors?.map(({ displayName, uri }, i) => {
        const author =
          shopWebsite(uri) ?? shopWebsite(google.photo?.googleMapsUri);
        return (
          <Text key={i}>
            {i ? ', ' : ' · Photo by '}
            <Text
              accessibilityRole={author ? 'link' : undefined}
              onPress={author ? () => openShopLink(author) : undefined}
            >
              {displayName || 'Google Maps contributor'}
            </Text>
          </Text>
        );
      })}
    </Text>
  );
}

function googleImage(google?: ShopGoogleDetails | null) {
  const url = shopWebsite(google?.photo?.src);
  return url?.startsWith('https://') ? url : undefined;
}

function photoSource(uri: string, live: boolean): ImageURISource {
  return live
    ? { uri, cache: 'reload', headers: { 'Cache-Control': 'no-store' } }
    : { uri };
}

export function ShopListing({
  name,
  image,
  google,
  locality,
  label,
  onPress,
  children,
  actions,
}: {
  name: string;
  image?: string | null;
  google?: ShopGoogleDetails | null;
  locality?: string;
  label: string;
  onPress: () => void;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const colors = useShopColors();
  const [failed, setFailed] = useState<string>();
  const source = image && image !== failed ? image : googleImage(google);
  const photo = !!source && source !== failed && source !== image;
  const score = googleScore(google);
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.line },
      ]}
    >
      <PressableScale
        accessibilityLabel={score ? label + ', Google Maps ' + score : label}
        onPress={onPress}
        style={styles.summary}
      >
        {source && source !== failed ? (
          <Image
            accessible={false}
            style={[styles.thumb, { backgroundColor: colors.soft }]}
            resizeMode="cover"
            source={photoSource(source, photo)}
            onError={() => setFailed(source)}
          />
        ) : (
          <View
            style={[
              styles.thumb,
              styles.placeholder,
              { backgroundColor: colors.warm },
            ]}
          >
            <AppIcon
              name="store"
              size={36}
              color={colors.link}
              strokeWidth={1.6}
            />
          </View>
        )}
        <View style={styles.copy}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={2}>
            {name}
          </Text>
          {!!score && (
            <Text style={[styles.score, { color: colors.text }]}>{score}</Text>
          )}
          {!!locality && (
            <View style={styles.place}>
              <AppIcon name="map-pin" color={colors.accent} size={14} />
              <Text
                numberOfLines={2}
                style={[styles.placeText, { color: colors.secondary }]}
              >
                {locality}
              </Text>
            </View>
          )}
          {children}
        </View>
        <AppIcon name="chevron-right" color={colors.secondary} size={17} />
      </PressableScale>
      {google && (photo || !!score) && (
        <GoogleCredit google={google} photo={photo} />
      )}
      {actions && (
        <View style={[styles.actions, { borderTopColor: colors.line }]}>
          {actions}
        </View>
      )}
    </View>
  );
}

export function ShopHero({
  name,
  artwork,
  cover,
  google,
  onPhoto,
  children,
  actions,
}: {
  name: string;
  artwork?: ImageSourcePropType;
  cover?: string | null;
  google?: ShopGoogleDetails | null;
  onPhoto?: () => void;
  children: ReactNode;
  actions: ReactNode;
}) {
  const [failed, setFailed] = useState<string>();
  const url = cover && cover !== failed ? cover : googleImage(google);
  const photo = !!url && url !== failed && url !== cover;
  const source = url && url !== failed ? photoSource(url, photo) : artwork;
  const score = googleScore(google);
  const maps = shopWebsite(
    google?.photo?.googleMapsUri ?? google?.googleMapsUri,
  );
  const view = photo ? (maps ? () => openShopLink(maps) : undefined) : onPhoto;
  return (
    <View style={styles.hero}>
      {source && (
        <Image
          accessible={false}
          style={styles.backdrop}
          source={source}
          resizeMode="cover"
          onError={() => setFailed(url)}
        />
      )}
      <View style={styles.scrim} />
      {source && url && url !== failed && view ? (
        <PressableScale
          accessibilityLabel={`View ${name} storefront photo`}
          onPress={view}
        >
          <Image source={source} style={styles.logo} accessible={false} />
        </PressableScale>
      ) : (
        <View style={styles.storeIcon}>
          <AppIcon name="store" color="#FFF" size={45} strokeWidth={1.5} />
        </View>
      )}
      <Text style={styles.heroTitle} accessibilityRole="header">
        {name}
      </Text>
      {google && (photo || !!score) && (
        <View style={styles.googleHero}>
          {!!score && (
            <Text style={[styles.score, { color: gold }]}>{score}</Text>
          )}
          <GoogleCredit google={google} photo={photo} hero />
        </View>
      )}
      {children}
      <View style={styles.heroActions}>{actions}</View>
    </View>
  );
}

export function HeroInfo({
  icon,
  children,
}: {
  icon: IconName;
  children: ReactNode;
}) {
  return (
    <View style={styles.info}>
      <AppIcon name={icon} size={16} color={gold} />
      <Text style={styles.heroInfo}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  action: {
    flexGrow: 1,
    flexBasis: 115,
    minHeight: 44,
    paddingVertical: 9,
    paddingHorizontal: 10,
    gap: 7,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
  },
  actionLabel: {
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
    flexShrink: 1,
  },
  heading: { gap: 8 },
  headingText: {
    fontSize: 21,
    lineHeight: 26,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  underline: { width: 40, height: 3, backgroundColor: gold },
  card: {
    borderRadius: 17,
    borderWidth: 1,
    shadowColor: '#172035',
    shadowOpacity: 0.07,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  summary: { flexDirection: 'row', gap: 10, alignItems: 'center', padding: 12 },
  thumb: { width: 96, height: 104, borderRadius: 12 },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  score: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  credit: {
    fontSize: 12,
    lineHeight: 18,
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  brand: { fontWeight: '600' },
  googleHero: { gap: 2, alignItems: 'center' },
  heroCredit: { paddingBottom: 0, textAlign: 'center' },
  copy: { flex: 1, gap: 5 },
  name: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  place: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  placeText: { fontSize: 13, lineHeight: 18, flexShrink: 1 },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  hero: {
    backgroundColor: '#151518',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 22,
    paddingBottom: 18,
    gap: 10,
    overflow: 'hidden',
  },
  backdrop: { ...StyleSheet.absoluteFill, width: undefined, height: undefined },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(5,7,14,0.73)' },
  storeIcon: {
    height: 72,
    width: 72,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#053F91',
  },
  logo: {
    height: 76,
    width: 76,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: '#FFFFFFC0',
  },
  heroTitle: {
    fontSize: 25,
    lineHeight: 31,
    fontWeight: '800',
    letterSpacing: -0.4,
    textAlign: 'center',
    color: '#FFF',
  },
  info: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.35)',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  heroInfo: {
    fontSize: 14,
    lineHeight: 20,
    color: '#FFF',
    flexShrink: 1,
    fontWeight: '500',
  },
  heroActions: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
});
