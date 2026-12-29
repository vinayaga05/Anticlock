import React, { useState } from 'react';
import {
  Alert,
  Linking,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BusinessProfileHeader } from '@/features/business-profile/components/BusinessProfileHeader';
import {
  businessBrand,
  businessDistance,
  directionsUrl,
} from '@/features/business-profile/businessProfileModel';
import {
  CompactProfileBar,
  ProfileAction,
  ProfileSection,
  profileColors,
  profileStyles,
} from '@/features/business-profile/components/ProfileLayout';
import { ScrollView } from '@/shared/components/ScrollToTop';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { healthTheme } from '@/shared/theme/healthTheme';
import { UnverifiedBadge } from '../components/DirectoryDoctorCard';
import {
  DirectoryContacts,
  DirectoryRating,
  DirectorySources,
} from '../components/DirectoryListingInfo';
import { doctorPresentation } from '../doctorPresentation';

type Props = NativeStackScreenProps<
  RootStackParamList,
  'DirectoryDoctorProfile'
>;

/** A directory record has no marketplace account, booking calendar or social actions. */
export function DirectoryDoctorProfileScreen({ route, navigation }: Props) {
  const { listing } = route.params;
  const hospitalAffiliation = listing.sourceName.startsWith('Published hospital clinical affiliation');
  const theme = useTheme();
  const dark = theme.mode === 'dark';
  const colors = profileColors(dark);
  const brand = businessBrand(listing.id, healthTheme.navy, dark);
  const insets = useSafeAreaInsets();
  const [compact, setCompact] = useState(false);
  const {
    name,
    initials,
    gazette,
    registration,
    qualification,
    subtitle,
    location,
  } = doctorPresentation(listing);
  const ward = [
    listing.ward ? `Ward ${listing.ward}` : null,
    listing.wardCode ? `LGD ${listing.wardCode}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const facts = gazette
    ? [
        ['Qualification as published', qualification],
        ['Registered address district', listing.district],
      ]
    : [
        ['Address', listing.address],
        ['Ward details', ward],
      ];
  // Only a mapped practice can supply a destination. A registered district never can.
  const directions = gazette
    ? null
    : directionsUrl({
        latitude: listing.latitude,
        longitude: listing.longitude,
      });
  const hasContact = !gazette && Boolean(listing.phone || listing.email);
  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <StatusBar
        barStyle={compact && !dark ? 'dark-content' : 'light-content'}
        translucent
        backgroundColor="transparent"
      />
      <ScrollView
        showsVerticalScrollIndicator={false}
        onScroll={event => setCompact(event.nativeEvent.contentOffset.y > 8)}
        scrollEventThrottle={32}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <BusinessProfileHeader
          variant="directory"
          compact={compact}
          name={name}
          initials={initials}
          badge={<UnverifiedBadge dark={dark} />}
          category={gazette ? registration ?? 'Gazette registration' : subtitle}
          tagline={null}
          brand={brand}
          coverUrl={null}
          logoUrl={null}
          location={gazette ? '' : location}
          distance={businessDistance(route.params.distanceKm)}
          rating={listing.rating}
          reviewCount={listing.reviewCount ?? 0}
          topInset={insets.top}
          onBack={navigation.goBack}
        />
        <View style={[profileStyles.sections, styles.sections]}>
          <ProfileSection
            number="01"
            title={gazette ? 'Registration record' : hospitalAffiliation ? 'Affiliated hospital' : 'Practice details'}
            colors={colors}
          >
            <View style={[styles.notice, { backgroundColor: brand.soft }]}>
              <AppIcon name="info" size={17} color={brand.accent} />
              <Text
                style={[
                  theme.typography.bodySmall,
                  styles.explanation,
                  { color: colors.ink },
                ]}
              >
                {gazette
                  ? 'Historical Gazette registration. Current registration and practice details have not been verified.'
                  : hospitalAffiliation
                  ? 'Published hospital clinical affiliation. Confirm the doctor’s current department and outpatient availability with the hospital before visiting.'
                  : 'Knock has not verified this listing. Please confirm the details with the practice before visiting.'}
              </Text>
            </View>
            {facts.map(([label, value]) =>
              value ? (
                <View key={label} style={styles.fact}>
                  <Text
                    style={[theme.typography.caption, { color: colors.muted }]}
                  >
                    {label}
                  </Text>
                  <Text
                    selectable
                    style={[
                      theme.typography.bodySmall,
                      styles.value,
                      { color: colors.ink },
                    ]}
                  >
                    {value}
                  </Text>
                </View>
              ) : null,
            )}
            {directions ? (
              <ProfileAction
                label="Get directions"
                icon="location"
                brand={brand}
                colors={colors}
                onPress={() => {
                  void Linking.openURL(directions).catch(() =>
                    Alert.alert(
                      'Could not open directions',
                      'Please try again.',
                    ),
                  );
                }}
              />
            ) : null}
            {hasContact ? (
              <View>
                <Text
                  style={[theme.typography.caption, { color: colors.muted }]}
                >
                  Practice contact
                </Text>
                <DirectoryContacts listing={listing} />
              </View>
            ) : null}
          </ProfileSection>
          {listing.rating != null ? (
            <ProfileSection number="02" title="Customer rating" colors={colors}>
              <DirectoryRating listing={listing} />
            </ProfileSection>
          ) : null}
          <ProfileSection
            number={listing.rating != null ? '03' : '02'}
            title="Sources and licenses"
            colors={colors}
          >
            <View style={styles.fact}>
              <DirectorySources listing={listing} />
            </View>
          </ProfileSection>
        </View>
      </ScrollView>
      {compact ? (
        <CompactProfileBar
          name={name}
          ink={colors.ink}
          topInset={insets.top}
          onBack={navigation.goBack}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  sections: { paddingTop: 16 },
  notice: { flexDirection: 'row', gap: 10, borderRadius: 16, padding: 14 },
  explanation: { flex: 1, lineHeight: 20 },
  fact: { gap: 4 },
  value: { lineHeight: 21, fontWeight: '500' },
});
