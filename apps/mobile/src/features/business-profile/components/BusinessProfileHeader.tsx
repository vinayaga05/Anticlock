import { ProviderCardMedia } from '@/features/services/components/ProviderCardMedia';
import React, { useEffect, useState } from 'react';
import type { BusinessProfile, ShopGoogleDetails } from '@anticlock/contracts';
import {
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { glassTokens } from '@/shared/theme/glassTokens';
import { businessInitials, type BusinessBrand } from '../businessProfileModel';

type HeaderProps = {
  liveBadge?: React.ReactNode;
  directoryPhoto?: ShopGoogleDetails['photo'];
  onDirectoryPhotoError?: () => void;
  googleRating?: React.ReactNode;
  onCover?: () => void;
  onLogo?: () => void;
  name: string;
  category: string;
  tagline: string | null;
  providerId?: string;
  introVideoUrl?: string | null;
  mediaActive?: boolean;
  coverUrl: string | null;
  logoUrl: string | null;
  brand: BusinessBrand;
  location: string;
  distance: string | null;
  rating: number | null;
  reviewCount: number;
  topInset: number;
  onBack: () => void;
};

type Props = HeaderProps &
  (
    | {
        variant?: 'business';
        reviewStatus: BusinessProfile['reviewStatus'];
        status: string;
        hours: string | null;
        statusOpen: boolean;
        saved: boolean;
        saving: boolean;
        onShare: () => void;
        onSave: () => void;
        onMore: () => void;
      }
    | {
        variant: 'directory';
        directoryKind?: 'doctor' | 'service';
        compact: boolean;
        initials: string;
        badge: React.ReactNode;
      }
  );

function HeaderButton({
  icon,
  label,
  onPress,
  disabled = false,
  active = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  active?: boolean;
}) {
  return (
    <PressableScale
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      onPress={onPress}
      disabled={disabled}
      style={styles.headerButton}
    >
      <GlassBackdrop
        variant={active ? 'selected' : 'media'}
        radius={glassTokens.radius.pill}
      />
      <AppIcon
        name={icon}
        color="#FFFFFF"
        fill={active ? '#FFFFFF' : 'none'}
        size={20}
      />
    </PressableScale>
  );
}

export function BusinessProfileHeader(props: Props) {
  const theme = useTheme();
  const dark = theme.mode === 'dark';
  const directory = props.variant === 'directory';
  const [logoFailed, setLogoFailed] = useState(false);
  useEffect(() => setLogoFailed(false), [props.logoUrl]);
  const surface = dark ? '#171D20' : '#FFFDF9';
  const ink = dark ? '#F8F3EA' : '#232A27';
  const muted = dark ? '#B5BDB8' : '#6B746E';
  const openLogo = props.logoUrl && !logoFailed ? props.onLogo : undefined;
  const LogoFrame = openLogo ? Pressable : View;
  return (
    <View testID="business-profile-header">
      <View
        style={[
          styles.cover,
          {
            height: (directory ? 164 : 276) + props.topInset,
            backgroundColor: props.brand.deep,
          },
        ]}
      >
        <ProviderCardMedia
          key={[
            props.providerId,
            props.introVideoUrl,
            props.coverUrl,
            props.logoUrl,
          ].join(':')}
          directoryPhoto={props.directoryPhoto}
          onDirectoryPhotoError={props.onDirectoryPhotoError}
          detail
          active={props.mediaActive ?? true}
          visible={props.mediaActive ?? true}
          providerId={props.providerId}
          name={props.name}
          imageUrl={props.coverUrl ?? props.logoUrl ?? ''}
          fallbackImageUrl={props.logoUrl ?? undefined}
          videoUrl={props.introVideoUrl ?? undefined}
          onImagePress={
            props.coverUrl
              ? url =>
                  url === props.coverUrl ? props.onCover?.() : props.onLogo?.()
              : undefined
          }
          placeholder={
            <Svg
              style={StyleSheet.absoluteFill}
              width="100%"
              height="100%"
              viewBox="0 0 400 320"
              preserveAspectRatio="xMidYMid slice"
            >
              <Defs>
                <LinearGradient
                  id="businessFallbackCover"
                  x1="0"
                  y1="0"
                  x2="1"
                  y2="1"
                >
                  <Stop offset="0" stopColor={props.brand.accent} />
                  <Stop offset="1" stopColor={props.brand.deep} />
                </LinearGradient>
              </Defs>
              <Rect
                width="400"
                height="320"
                fill="url(#businessFallbackCover)"
              />
              <Circle
                cx="330"
                cy="80"
                r="150"
                fill="none"
                stroke="#F5EDD8"
                strokeOpacity="0.17"
              />
              <Circle
                cx="330"
                cy="80"
                r="115"
                fill="none"
                stroke="#F5EDD8"
                strokeOpacity="0.17"
              />
              <Path
                d="M-10 290L175 0M60 320L245 0M130 350L315 0"
                stroke="#F5EDD8"
                strokeOpacity="0.09"
              />
              <Path d="M35 250H365" stroke="#F5EDD8" strokeOpacity="0.3" />
            </Svg>
          }
        />
        <Svg
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          width="100%"
          height="100%"
        >
          <Defs>
            <LinearGradient id="businessCoverShade" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#06130D" stopOpacity="0.5" />
              <Stop offset="0.5" stopColor="#06130D" stopOpacity="0.03" />
              <Stop offset="1" stopColor="#06130D" stopOpacity="0.65" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#businessCoverShade)" />
        </Svg>
        {directory && props.compact ? null : (
          <>
            <View
              pointerEvents="box-none"
              style={[styles.topBar, { paddingTop: props.topInset + 8 }]}
            >
              <HeaderButton icon="back" label="Back" onPress={props.onBack} />
              {directory ? null : (
                <View pointerEvents="box-none" style={styles.topActions}>
                  <HeaderButton
                    icon="share"
                    label="Share business profile"
                    onPress={props.onShare}
                  />
                  <HeaderButton
                    icon="bookmark"
                    label={props.saved ? 'Unsave business' : 'Save business'}
                    onPress={props.onSave}
                    disabled={props.saving}
                    active={props.saved}
                  />
                  <HeaderButton
                    icon="more"
                    label="More business options"
                    onPress={props.onMore}
                  />
                </View>
              )}
            </View>
            <View pointerEvents="none" style={styles.coverCaption}>
              {directory ? (
                <View style={styles.doctorCaption}>
                  <AppIcon name={props.directoryKind === 'service' ? 'store' : 'doctor'} size={18} color={props.brand.light} />
                  <Text style={styles.coverEyebrow}>{props.directoryKind === 'service' ? 'PROVIDER PROFILE' : 'DOCTOR PROFILE'}</Text>
                </View>
              ) : (
                <>
                  <Text style={styles.coverEyebrow}>THE BUSINESS EDIT</Text>
                  <View style={styles.coverRule} />
                  <Text style={styles.coverCopy}>
                    Discover the people behind the craft.
                  </Text>
                </>
              )}
            </View>
          </>
        )}
        {props.coverUrl && !props.introVideoUrl ? (
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={styles.coverExpand}
          >
            <GlassBackdrop
              variant="media"
              radius={glassTokens.radius.control}
            />
            <AppIcon name="images" size={16} color="#FFFFFF" />
          </View>
        ) : null}
      </View>
      <View style={[styles.identity, { backgroundColor: surface }]}>
        {props.liveBadge}
        <View style={styles.logoRow}>
          <LogoFrame
            accessibilityRole={openLogo ? 'button' : undefined}
            accessibilityLabel={openLogo ? 'Open business logo' : undefined}
            onPress={openLogo}
            style={[styles.logoFrame, { backgroundColor: surface }]}
          >
            {props.logoUrl && !logoFailed ? (
              <Image
                testID="business-logo"
                source={{ uri: props.logoUrl }}
                onError={() => setLogoFailed(true)}
                style={styles.logo}
              />
            ) : (
              <View
                testID="business-logo-fallback"
                style={[
                  styles.logo,
                  styles.logoFallback,
                  { backgroundColor: props.brand.soft },
                ]}
              >
                <Text style={[styles.initials, { color: props.brand.accent }]}>
                  {directory ? props.initials : businessInitials(props.name)}
                </Text>
              </View>
            )}
          </LogoFrame>
          {directory ? (
            <View style={styles.directoryBadge}>{props.badge}</View>
          ) : props.reviewStatus ? (
            <View
              style={[styles.approved, { backgroundColor: props.brand.soft }]}
            >
              <AppIcon
                name={props.reviewStatus === 'approved' ? 'verified' : 'clock'}
                size={14}
                color={props.brand.accent}
              />
              <Text
                style={[styles.approvedText, { color: props.brand.accent }]}
              >
                {props.reviewStatus === 'approved'
                  ? 'Admin Approved'
                  : 'Pending admin review'}
              </Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.category, { color: props.brand.accent }]}>
          {props.category || 'INDEPENDENT BUSINESS'}
        </Text>
        <Text accessibilityRole="header" style={[styles.name, { color: ink }]}>
          {props.name}
        </Text>
        {props.tagline ? (
          <Text style={[styles.tagline, { color: muted }]}>
            {props.tagline}
          </Text>
        ) : null}
        {props.googleRating}
        {!directory || props.location || props.reviewCount > 0 ? (
          <View style={styles.facts}>
            {props.reviewCount > 0 && props.rating !== null ? (
              <View style={styles.fact}>
                <AppIcon name="star" size={14} color={props.brand.accent} />
                <Text style={[styles.factStrong, { color: ink }]}>
                  {props.rating.toFixed(1)}
                </Text>
                <Text style={[styles.factText, { color: muted }]}>
                  ({props.reviewCount})
                </Text>
              </View>
            ) : null}
            {props.location ? (
              <View style={[styles.fact, { flexShrink: 1 }]}>
                <AppIcon name="location" size={14} color={muted} />
                <Text
                  style={[styles.factText, { color: muted, flexShrink: 1 }]}
                >
                  {props.location}
                  {props.distance ? ` · ${props.distance}` : ''}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
        {directory ? null : (
          <View style={styles.hours}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: props.statusOpen ? '#3C8A64' : muted },
              ]}
            />
            <Text
              style={[
                styles.status,
                {
                  color: props.statusOpen
                    ? dark
                      ? '#94D6AD'
                      : '#34634B'
                    : muted,
                },
              ]}
            >
              {props.status}
            </Text>
            {props.hours ? (
              <Text style={[styles.factText, { color: muted, flexShrink: 1 }]}>
                {props.hours}
              </Text>
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { overflow: 'hidden' },
  topBar: {
    paddingHorizontal: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  topActions: { flexDirection: 'row', gap: 8 },
  headerButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverCaption: {
    position: 'absolute',
    left: 24,
    bottom: 48,
    right: 60,
    gap: 9,
  },
  doctorCaption: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  coverEyebrow: {
    color: '#F9F2E2',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 3,
  },
  coverRule: { width: 28, height: 1, backgroundColor: '#E3D7BB' },
  coverCopy: { color: '#FAF5E9', fontSize: 13, lineHeight: 20 },
  coverExpand: {
    position: 'absolute',
    right: 20,
    bottom: 45,
    height: 44,
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  identity: { paddingHorizontal: 24, paddingBottom: 24 },
  logoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    marginTop: -30,
    marginBottom: 14,
  },
  logoFrame: {
    padding: 5,
    borderRadius: 26,
    shadowColor: '#13251B',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.12,
    shadowRadius: 14,
    elevation: 3,
  },
  logo: { width: 82, height: 82, borderRadius: 21 },
  logoFallback: { alignItems: 'center', justifyContent: 'center' },
  initials: { fontSize: 28, fontWeight: '600', letterSpacing: -1 },
  directoryBadge: { marginTop: 34, flexShrink: 1 },
  approved: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 20,
    marginTop: 34,
    flexShrink: 1,
  },
  approvedText: { fontSize: 10, fontWeight: '600', flexShrink: 1 },
  category: {
    fontSize: 10,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 1.6,
    textTransform: 'uppercase',
    marginBottom: 7,
  },
  name: {
    fontSize: 32,
    lineHeight: 39,
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
    letterSpacing: -0.8,
  },
  tagline: { fontSize: 14, lineHeight: 22, marginTop: 10 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 16 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  factStrong: { fontSize: 12, fontWeight: '700' },
  factText: { fontSize: 12, lineHeight: 18 },
  hours: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 7,
    rowGap: 3,
    marginTop: 12,
  },
  statusDot: { height: 5, width: 5, borderRadius: 3 },
  status: { fontSize: 12, fontWeight: '600' },
});
