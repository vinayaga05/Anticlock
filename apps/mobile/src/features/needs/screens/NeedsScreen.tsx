import { ScrollView } from '@/shared/components/ScrollToTop';
import { healthFeaturesEnabled } from '@/shared/config/releaseFeatures';
import { useGenieScreen } from '@/features/assistant/search/useGenieScreen';
import { navigateToProvider } from '@/shared/navigation/businessNavigation';
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppHeader } from '@/shared/components/AppHeader';
import { SearchBar } from '@/shared/components/SearchBar';
import { PromoBannerRow } from '@/shared/components/PromoBannerRow';
import { FilterPills } from '@/shared/components/FilterPills';
import { Card } from '@/shared/components/Card';
import { AppIcon } from '@/shared/components/AppIcon';
import { SectionHeader } from '@/shared/components/SectionHeader';
import { useTheme } from '@/shared/hooks/useTheme';
import { useSearchScrollRestoration } from '@/shared/hooks/useSearchScrollRestoration';
import { useCmsBannersQuery } from '@/shared/api/hooks';
import {
  marketplaceUsesApi,
  useMarketplaceProvidersQuery,
} from '@/shared/api/marketplaceHooks';
import type { MarketplaceProvider } from '@/shared/data/services/serviceTypes';
import { isEntertainmentService } from '@/shared/data/services/serviceAvailability';
import { EmptyState } from '@/shared/components/EmptyState';
import { useGenieSearch } from '@/features/assistant/search/searchState';
import { filterProviderResults } from '@/features/assistant/search/providerSearch';
import { NeedsShowcaseGrid } from '@/features/needs/components/NeedsShowcaseGrid';
import { ServiceCatalogSearchResults } from '@/features/services/components/ServiceCatalogSearchResults';
import { ProviderCard } from '@/features/services/components/ProviderCard';
import { openProviderVideo } from '@/features/services/components/providerVideoNavigation';
import { RootStackParamList } from '@/shared/navigation/types';
import { TAB_BAR_VISIBLE_HEIGHT } from '@/shared/navigation/FloatingPillTabBar';
import { softFill } from '@/shared/theme/colors';
import { useAssistantStore } from '@/features/assistant/store/assistantStore';

export function NeedsScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [filter, setFilter] = useState('all');
  const { searchQuery, onChangeText, scrollRef, onScroll } =
    useSearchScrollRestoration();
  const browsing = !searchQuery.trim();
  const position = useGenieSearch(state => state.position);
  const enabled = browsing && marketplaceUsesApi;
  const bannersQuery = useCmsBannersQuery();
  const providersQuery = useMarketplaceProvidersQuery(
    { limit: 50 },
    { enabled },
  );
  const doctorsQuery = useMarketplaceProvidersQuery(
    { categoryId: 'health.doctors', limit: 10 },
    { enabled: enabled && healthFeaturesEnabled },
  );
  const fitnessQuery = useMarketplaceProvidersQuery(
    { treeId: 'fitness', limit: 10 },
    { enabled: enabled && healthFeaturesEnabled },
  );
  const eligibleProviders = (providersQuery.data ?? []).filter(
    provider =>
      !provider.categoryIds.some(categoryId =>
        isEntertainmentService(categoryId),
      ),
  );
  const visibleProviders = eligibleProviders.filter(provider => {
    if (filter === 'online') return provider.modes?.includes('online');
    if (filter === 'rated') return provider.reviewCount > 0;
    return true;
  });
  const providers = filterProviderResults(
    visibleProviders,
    { sort: filter === 'rated' ? 'rating' : position ? 'closest' : undefined },
    position,
  ).slice(0, 3);
  const doctors = (doctorsQuery.data ?? []).slice(0, 1);
  const fitness = (fitnessQuery.data ?? []).slice(0, 1);
  const renderProviders = (rows: MarketplaceProvider[]) =>
    rows.map(provider => (
      <ProviderCard
        key={provider.id}
        provider={provider}
        onPlayVideo={id => openProviderVideo(navigation, rows, id)}
        onPress={() =>
          navigateToProvider(
            navigation,
            provider.id,
            provider.matchedCategoryId ?? provider.categoryIds[0],
            'needs',
          )
        }
      />
    ));
  useGenieScreen(
    {
      domain: 'needs',
      filters: {},
      status: providersQuery.isLoading
        ? 'loading'
        : providersQuery.isError
        ? 'error'
        : 'ready',
      rows: providers.map(provider => ({
        id: provider.id,
        name: provider.name,
        detail: provider.subtitle,
        open: () =>
          navigateToProvider(
            navigation,
            provider.id,
            provider.matchedCategoryId ?? provider.categoryIds[0],
            'needs',
          ),
      })),
    },
    next => onChangeText(next.q ?? ''),
    !searchQuery.trim(),
  );

  const bottomPad =
    TAB_BAR_VISIBLE_HEIGHT + Math.max(insets.bottom, 8) + 8 + 24;

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: insets.top + 10,
            paddingBottom: bottomPad,
            gap: theme.spacing.lg,
          },
        ]}
      >
        <View style={styles.padded}>
          <AppHeader title="Needs" />
          <SearchBar
            value={searchQuery}
            onChangeText={onChangeText}
            onVoicePress={() =>
              useAssistantStore.getState().openAssistant({ voiceMode: true })
            }
          />
          <SectionHeader title="Explore Services" />
        </View>

        {searchQuery.trim() ? (
          <View style={styles.padded}>
            <ServiceCatalogSearchResults
              query={searchQuery}
              onGenieQuery={onChangeText}
            />
          </View>
        ) : (
          <>
            <NeedsShowcaseGrid />

            <View style={styles.padded}>
              {bannersQuery.data?.some(banner => banner.imageUrl) ? (
                <PromoBannerRow
                  banners={bannersQuery.data
                    .flatMap(banner =>
                      banner.imageUrl
                        ? [
                            {
                              id: banner.id,
                              title: banner.title,
                              imageUrl: banner.imageUrl,
                            },
                          ]
                        : [],
                    )
                    .slice(0, 2)}
                />
              ) : null}

              <SectionHeader title="Service providers" />
              <FilterPills
                activeId={filter}
                onChange={id => {
                  if (id === 'bookings') navigation.navigate('MyBookings');
                  else setFilter(id);
                }}
                pills={[
                  { id: 'all', label: 'All' },
                  { id: 'bookings', label: 'My Booking' },
                  { id: 'online', label: 'Online' },
                  { id: 'rated', label: 'Top rated' },
                ]}
              />
              {providers.length ? (
                renderProviders(providers)
              ) : providersQuery.isLoading ? (
                <ActivityIndicator
                  accessibilityLabel="Loading providers"
                  color={theme.colors.primary}
                />
              ) : providersQuery.isError ? (
                <EmptyState
                  title="Could not load providers"
                  actionLabel="Retry"
                  onAction={() => {
                    void providersQuery.refetch();
                  }}
                />
              ) : (
                <EmptyState
                  title={
                    !marketplaceUsesApi
                      ? 'Provider listings are unavailable'
                      : filter === 'online'
                      ? 'No online providers found'
                      : filter === 'rated'
                      ? 'No rated providers found'
                      : 'No providers listed yet'
                  }
                />
              )}

              {doctors.length ? (
                <>
                  <SectionHeader
                    title="Doctors"
                    actionLabel="See all"
                    onAction={() =>
                      navigation.navigate('ServiceCategory', {
                        treeId: 'health',
                        categoryId: 'health.doctors',
                      })
                    }
                  />
                  {renderProviders(doctors)}
                </>
              ) : null}

              <Card
                onPress={() =>
                  navigation.navigate('Main', { screen: 'Community' })
                }
                tint={softFill(theme.colors.wellness, 0.12)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
              >
                <View
                  style={[
                    styles.communityIcon,
                    {
                      backgroundColor: softFill(theme.colors.wellness, 0.22),
                      borderRadius: theme.radius.md,
                    },
                  ]}
                >
                  <AppIcon
                    name="community"
                    size={22}
                    color={theme.colors.wellness}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      theme.typography.section,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    Communities
                  </Text>
                  <Text
                    style={[
                      theme.typography.bodySmall,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    Teams, challenges, and friends
                  </Text>
                </View>
                <AppIcon
                  name="chevron-right"
                  size={18}
                  color={theme.colors.textTertiary}
                />
              </Card>

              {fitness.length ? (
                <>
                  <SectionHeader
                    title="Fitness services"
                    actionLabel="See all"
                    onAction={() =>
                      navigation.navigate('ServiceTree', { treeId: 'fitness' })
                    }
                  />
                  {renderProviders(fitness)}
                </>
              ) : null}
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {},
  padded: {
    paddingHorizontal: 12,
    gap: 16,
  },
  communityIcon: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
