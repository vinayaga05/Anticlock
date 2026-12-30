import { useIsFocused } from '@react-navigation/native';
import { useDirectoryGoogle } from '@/features/services/components/ProviderGoogle';
import { GoogleRating } from '@/shared/components/GoogleRating';
import { MerchantProduct } from '@/features/shop/components/MerchantProduct';
import { shopWebsite } from '@/features/shop/shopPresentation';
import { ProviderPin } from '../components/ProviderMap';
import React, { useState } from 'react';
import { Linking, Alert, Text, View, StatusBar } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  directoryAvailabilityNote,
  directoryRecordLabel,
  type ServiceDirectoryRecord,
} from '@anticlock/contracts';
import { apiRequest } from '@/shared/api/client';
import { RootStackParamList } from '@/shared/navigation/types';
import { BusinessProfileHeader } from '@/features/business-profile/components/BusinessProfileHeader';
import {
  CompactProfileBar,
  ProfileSection,
  ProfileAction,
  profileColors,
  profileStyles,
} from '@/features/business-profile/components/ProfileLayout';
import { businessBrand } from '@/features/business-profile/businessProfileModel';
import { ScrollView } from '@/shared/components/ScrollToTop';
import { useTheme } from '@/shared/hooks/useTheme';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { EmptyState } from '@/shared/components/EmptyState';
import { Button } from '@/shared/components/Button';
import {
  DirectoryContacts,
  DirectoryRating,
} from '../components/DirectoryListingInfo';

type Props = NativeStackScreenProps<
  RootStackParamList,
  'DirectoryServiceProfile'
>;
export function DirectoryServiceProfileScreen({ route, navigation }: Props) {
  const theme = useTheme(),
    insets = useSafeAreaInsets(),
    [compact, setCompact] = useState(false);
  const colors = profileColors(theme.mode === 'dark');
  const record = useQuery({
    queryKey: ['service-directory', 'detail', route.params.id],
    queryFn: ({ signal }) =>
      apiRequest<ServiceDirectoryRecord>(
        '/v1/service-directory/' + encodeURIComponent(route.params.id),
        { signal },
      ),
    staleTime: 60_000,
  });
  const listing = record.data;
  const focused = useIsFocused();
  const google = useDirectoryGoogle(
    route.params.id,
    focused &&
      !!listing?.googleAvailable &&
      listing.latitude != null &&
      listing.longitude != null,
  );
  const products =
    listing?.merchantProducts?.filter(p =>
      shopWebsite(p.url)?.startsWith('https://'),
    ) ?? [];
  if (!listing)
    return (
      <ScreenContainer>
        <Button title="Back" variant="ghost" onPress={navigation.goBack} />
        {record.isPending ? (
          <Text>Loading provider…</Text>
        ) : (
          <EmptyState
            title="Could not load this directory record"
            actionLabel="Retry"
            onAction={() => void record.refetch()}
          />
        )}
      </ScreenContainer>
    );
  const details = listing.details,
    brand = businessBrand(
      listing.id,
      theme.colors.primary,
      theme.mode === 'dark',
    );

  const open = (url: string) => {
    void Linking.openURL(url).catch(() =>
      Alert.alert('Could not open', 'Please try again.'),
    );
  };
  const facts = [
    ['Record type', directoryRecordLabel(details)],
    ['Category', listing.category],
    ['Address', listing.address],
    ['District', listing.district],
    ['Locality', listing.searchArea],
    ['Ward', listing.ward],
    [
      'Local body',
      listing.localBody !== listing.searchArea ? listing.localBody : null,
    ],
    ['Opening hours', details?.openingHours],
    ['Cuisine', details?.cuisine],
    ['Dietary tags', details?.dietary],
    ['Wheelchair access', details?.wheelchair],
  ];
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar
        barStyle={
          compact && theme.mode !== 'dark' ? 'dark-content' : 'light-content'
        }
        translucent
        backgroundColor="transparent"
      />
      <ScrollView
        onScroll={e => setCompact(e.nativeEvent.contentOffset.y > 8)}
        scrollEventThrottle={32}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <BusinessProfileHeader
          variant="directory"
          directoryKind="service"
          compact={compact}
          name={listing.name}
          initials={listing.name
            .split(/\s+/)
            .slice(0, 2)
            .map(x => x[0])
            .join('')}
          category={directoryRecordLabel(details)}
          tagline={null}
          brand={brand}
          coverUrl={details?.image?.url ?? null}
          directoryPhoto={google?.photo}
          googleRating={<GoogleRating google={google} color={colors.ink} />}
          logoUrl={null}
          location={listing.district}
          distance={null}
          rating={listing.rating}
          reviewCount={listing.reviewCount ?? 0}
          badge={
            <Text
              style={{
                color: colors.ink,
                backgroundColor: brand.soft,
                padding: 8,
                borderRadius: 12,
              }}
            >
              Unverified
            </Text>
          }
          topInset={insets.top}
          onBack={navigation.goBack}
        />
        <View style={[profileStyles.sections, { paddingTop: 16 }]}>
          {products.length > 0 && (
            <ProfileSection number="01" title="Online products" colors={colors}>
              {products.map(product => (
                <MerchantProduct key={product.url} product={product} />
              ))}
              <Text style={[theme.typography.caption, { color: colors.muted }]}>
                Confirm current prices and branch stock with the merchant.
              </Text>
            </ProfileSection>
          )}
          <ProfileSection
            number={products.length ? '02' : '01'}
            title="Provider details"
            colors={colors}
          >
            <Text
              style={[
                theme.typography.bodySmall,
                { color: colors.ink, lineHeight: 21 },
              ]}
            >
              {directoryAvailabilityNote(details)} Knock has not verified this
              record.
            </Text>
            {facts.map(([label, value]) =>
              value ? (
                <View key={label} style={{ gap: 4 }}>
                  <Text
                    style={[theme.typography.caption, { color: colors.muted }]}
                  >
                    {label}
                  </Text>
                  <Text
                    selectable
                    style={[theme.typography.bodySmall, { color: colors.ink }]}
                  >
                    {value}
                  </Text>
                </View>
              ) : null,
            )}
            <DirectoryContacts listing={listing} />
            {!listing.phone && !listing.email && (
              <Text style={{ color: colors.muted }}>
                Public contact not recorded.
              </Text>
            )}
            {details?.website && (
              <ProfileAction
                label="Business website"
                icon="globe"
                brand={brand}
                colors={colors}
                onPress={() => open(details.website!)}
              />
            )}
            <ProviderPin name={listing.name} location={listing} />
            {listing.license === 'ODbL-1.0' &&
              listing.sourceName.includes('OpenStreetMap') && (
                <Text
                  style={{ color: colors.muted }}
                  onPress={() =>
                    open('https://www.openstreetmap.org/copyright')
                  }
                >
                  © OpenStreetMap contributors · ODbL
                </Text>
              )}
          </ProfileSection>
          {listing.rating != null && (
            <ProfileSection
              number={products.length ? '03' : '02'}
              title="Customer rating"
              colors={colors}
            >
              <DirectoryRating listing={listing} />
            </ProfileSection>
          )}
          {details?.image && (
            <>
              <Text style={{ color: colors.muted }}>
                Photo: {details.image.caption} · {details.image.author} ·{' '}
                {details.image.license}
              </Text>
              <ProfileAction
                label="Photo source and attribution"
                icon="globe"
                brand={brand}
                colors={colors}
                onPress={() => open(details.image!.sourceUrl)}
              />
              <ProfileAction
                label={details.image.license}
                icon="globe"
                brand={brand}
                colors={colors}
                onPress={() => open(details.image!.licenseUrl)}
              />
            </>
          )}
        </View>
      </ScrollView>
      {compact && (
        <CompactProfileBar
          name={listing.name}
          ink={colors.ink}
          topInset={insets.top}
          onBack={navigation.goBack}
        />
      )}
    </View>
  );
}
