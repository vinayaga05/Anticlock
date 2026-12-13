import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  Linking,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  useBusinessProfileQuery,
  useSaveBusinessMutation,
} from '@/features/business-profile/businessProfileHooks';
import { directionsUrl } from '@/features/business-profile/businessProfileModel';
import { ShopOfferFeed } from '@/features/shop/local/ShopOffers';
import { apiRequest } from '@/shared/api/client';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { IconButton } from '@/shared/components/IconButton';
import { PhotoViewer } from '@/shared/components/PhotoViewer';
import { PressableScale } from '@/shared/components/PressableScale';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { ScrollView } from '@/shared/components/ScrollToTop';
import { SearchBar } from '@/shared/components/SearchBar';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import {
  ShopDiscoveryRow,
  ShopSection,
} from '../components/ShopDiscoveryCards';
import { ShopProductCard } from '../components/ShopProductCard';
import {
  mapApiProductToCard,
  shopAreaLabel,
  shopHours,
  shopStorefrontLink,
  useShopDiscovery,
  useShopProfile,
  useShopSearch,
} from '../shopDiscovery';

export function ShopStorefrontScreen() {
  const theme = useTheme();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { providerId, source } =
    useRoute<RouteProp<RootStackParamList, 'ShopStorefront'>>().params;
  const { viewer } = useShopProfile();
  const { width, fontScale } = useWindowDimensions();
  const businessQuery = useBusinessProfileQuery(providerId, viewer);
  const business = businessQuery.data;
  const save = useSaveBusinessMutation(providerId, viewer);
  const [catalogTerm, setCatalogTerm] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const recordedViews = useRef(new Set<string>());
  const search = useShopSearch(catalogTerm);
  const published = Boolean(
    business && business.reviewStatus !== 'pending_review',
  );
  const discovery = useShopDiscovery(
    { providerId, search: search || undefined, limit: 24 },
    viewer,
    published,
  );

  useEffect(() => {
    if (!published || !business || business.viewer.role || !viewer) return;
    const key = `${providerId}:${viewer.type}:${viewer.id}`;
    if (recordedViews.current.has(key)) return;
    recordedViews.current.add(key);
    void apiRequest(
      `/v1/shop/offers/storefront/${encodeURIComponent(providerId)}/view`,
      {
        method: 'POST',
        body: JSON.stringify({ source }),
      },
    ).catch(() => undefined);
  }, [business, providerId, published, source, viewer]);

  if (!business)
    return (
      <ScreenContainer tabAware={false}>
        {businessQuery.isLoading ? (
          <ActivityIndicator
            accessibilityLabel="Loading storefront"
            color={theme.colors.primary}
          />
        ) : (
          <EmptyState
            icon="shop"
            title="Storefront unavailable"
            description="This shop may not be available to view."
            actionLabel="Retry"
            onAction={() => void businessQuery.refetch()}
          />
        )}
      </ScreenContainer>
    );

  const openProfile = () =>
    navigation.navigate('BusinessProfile', { providerId });
  const openQuote = (term?: string, categoryId?: string) => {
    Keyboard.dismiss();
    navigation.navigate('ShopQuoteRequest', {
      providerId,
      area: business.location.area ?? business.location.city ?? undefined,
      search: term,
      categoryId,
    });
  };
  const openProduct = (id: string) => {
    Keyboard.dismiss();
    const shopArea = business.location.area ?? business.location.city;
    navigation.navigate('ProductDetail', {
      productId: id,
      ...(shopArea ? { shopArea } : {}),
    });
  };
  const onError = (error: unknown) =>
    setNotice(error instanceof Error ? error.message : 'Please try again.');
  const area = shopAreaLabel({
    area: business.location.area ?? undefined,
    city: business.location.city ?? undefined,
  });
  const hours = shopHours(
    business.availability.openingTime,
    business.availability.closingTime,
  );
  const address = business.location.address || area;
  const directions = directionsUrl(business.location);
  const cover =
    business.coverUrl ??
    business.gallery.find(item => item.kind === 'image')?.url ??
    business.avatarUrl;
  const photos = business.gallery.filter(item => item.kind === 'image');
  const products = [
    ...new Map(
      discovery.data?.pages
        .flatMap(page => page.products)
        .map(product => [product.id, product]) ?? [],
    ).values(),
  ];
  const productColumns =
    width < 350 || fontScale > 1.35 ? 1 : width >= 720 ? 3 : 2;
  const textColor = { color: theme.colors.textPrimary };
  const secondary = { color: theme.colors.textSecondary };

  return (
    <ScreenContainer tabAware={false} scrollable contentStyle={styles.content}>
      {cover ? (
        <PressableScale
          accessibilityLabel={`View ${business.name} storefront photo`}
          onPress={() => setPhoto(cover)}
        >
          <Image
            source={{ uri: cover }}
            style={[
              styles.cover,
              { backgroundColor: theme.colors.surfaceMuted },
            ]}
            resizeMode="cover"
          />
        </PressableScale>
      ) : null}
      <View style={styles.heading}>
        <View style={styles.title}>
          <Text
            accessibilityRole="header"
            style={[theme.typography.title, textColor]}
          >
            {business.name}
          </Text>
          {area ? (
            <Text style={[theme.typography.bodySmall, secondary]}>{area}</Text>
          ) : null}
        </View>
        <IconButton
          name="bookmark"
          variant="plain"
          active={business.viewer.isSaved}
          filled={business.viewer.isSaved}
          loading={save.isPending}
          accessibilityLabel={
            business.viewer.isSaved ? 'Remove from Saved' : 'Save shop'
          }
          onPress={() => {
            setNotice('');
            void save.mutateAsync(!business.viewer.isSaved).catch(onError);
          }}
        />
        <IconButton
          name="share"
          variant="plain"
          accessibilityLabel="Share storefront"
          onPress={() => {
            setNotice('');
            void Share.share({
              title: business.name,
              message: `${business.name} on Knock\n${shopStorefrontLink(
                providerId,
              )}`,
            }).catch(onError);
          }}
        />
      </View>
      {notice ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[theme.typography.bodySmall, { color: theme.colors.error }]}
        >
          {notice}
        </Text>
      ) : null}
      {business.description ? (
        <Text style={[theme.typography.body, textColor]}>
          {business.description}
        </Text>
      ) : null}
      <View style={styles.info}>
        {address ? (
          <View style={styles.infoLine}>
            <AppIcon name="map-pin" size={17} color={theme.colors.primary} />
            <Text style={[theme.typography.bodySmall, styles.title, secondary]}>
              {address}
            </Text>
          </View>
        ) : null}
        {hours ? (
          <View style={styles.infoLine}>
            <AppIcon name="clock" size={17} color={theme.colors.primary} />
            <Text style={[theme.typography.bodySmall, styles.title, secondary]}>
              {hours}
              {business.availability.workingDays.length
                ? ` · ${business.availability.workingDays.join(', ')}`
                : ''}
            </Text>
          </View>
        ) : null}
        {business.rating.count ? (
          <View style={styles.infoLine}>
            <AppIcon name="star" size={17} color={theme.colors.primary} />
            <Text style={[theme.typography.bodySmall, styles.title, secondary]}>
              {business.rating.average?.toFixed(1)} · {business.rating.count}{' '}
              {business.rating.count === 1 ? 'review' : 'reviews'}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.actions}>
        {business.viewer.canManage ? (
          <Button
            title="Manage Shop"
            icon="settings"
            variant="secondary"
            onPress={() => navigation.navigate('ShopManage', { providerId })}
          />
        ) : null}
        {published ? (
          <Button
            title="Get local quotes"
            icon="message-circle"
            onPress={() => openQuote(catalogTerm.trim() || undefined)}
          />
        ) : null}
        <Button
          title="Business profile"
          icon="store"
          variant="secondary"
          onPress={openProfile}
        />
        {directions ? (
          <Button
            title="Directions"
            icon="map-pin"
            variant="secondary"
            onPress={() => void Linking.openURL(directions).catch(onError)}
          />
        ) : null}
      </View>
      {published ? (
        <>
          <ShopSection title="Catalog">
            <SearchBar
              placeholder="Search this shop"
              emphasized={false}
              value={catalogTerm}
              showVoiceControls={false}
              onChangeText={value => setCatalogTerm(value.slice(0, 100))}
            />
            {discovery.isLoading || catalogTerm.trim() !== search ? (
              <ActivityIndicator
                accessibilityLabel="Loading catalog"
                color={theme.colors.primary}
              />
            ) : (
              <>
                {products.length ? (
                  <View style={styles.grid}>
                    {products.map(product => {
                      const canBuy =
                        product.fulfillmentType === 'physical' &&
                        product.inventory > 0 &&
                        product.metadata?.quoteOnly !== true;
                      return (
                        <View
                          key={product.id}
                          style={{
                            flexBasis: `${100 / productColumns}%`,
                            padding: 4,
                          }}
                        >
                          <ShopProductCard
                            product={mapApiProductToCard(product)}
                            onPress={() => openProduct(product.id)}
                            actionLabel={canBuy ? 'Buy' : 'Enquire'}
                            onAction={
                              canBuy
                                ? () => openProduct(product.id)
                                : () =>
                                    openQuote(product.name, product.categoryId)
                            }
                          />
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <EmptyState
                    icon="shopping-bag"
                    title={
                      discovery.error
                        ? 'Could not load catalog'
                        : 'No products found'
                    }
                    actionLabel={discovery.error ? 'Retry catalog' : undefined}
                    onAction={
                      discovery.error
                        ? () => void discovery.refetch()
                        : undefined
                    }
                  />
                )}
                {discovery.hasNextPage ? (
                  <Button
                    title="Load more products"
                    variant="secondary"
                    loading={discovery.isFetchingNextPage}
                    onPress={() => void discovery.fetchNextPage()}
                  />
                ) : null}
                {discovery.isFetchNextPageError ? (
                  <Text
                    style={{ color: theme.colors.error }}
                    accessibilityLiveRegion="polite"
                  >
                    Could not load more products. Try again.
                  </Text>
                ) : null}
              </>
            )}
          </ShopSection>
          <ShopSection title="Local offers">
            <ShopOfferFeed providerId={providerId} compact />
          </ShopSection>
          {business.services.some(service => service.available) ? (
            <ShopSection title="Services">
              {business.services
                .filter(service => service.available)
                .map(service => (
                  <ShopDiscoveryRow
                    key={service.id}
                    icon="briefcase"
                    title={service.title}
                    detail={service.description}
                    onPress={() =>
                      navigation.navigate('BusinessProfile', {
                        providerId,
                        categoryId: service.categoryId,
                      })
                    }
                  />
                ))}
            </ShopSection>
          ) : null}
        </>
      ) : null}
      {photos.length ? (
        <ShopSection title="Gallery">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.gallery}
          >
            {photos.map((item, index) => (
              <PressableScale
                key={item.id}
                accessibilityLabel={`View gallery photo ${index + 1}`}
                onPress={() => setPhoto(item.url)}
              >
                <Image
                  source={{ uri: item.url }}
                  style={[
                    styles.photo,
                    { backgroundColor: theme.colors.surfaceMuted },
                  ]}
                  resizeMode="cover"
                />
              </PressableScale>
            ))}
          </ScrollView>
        </ShopSection>
      ) : null}
      {business.reviews.length ? (
        <ShopSection title="Reviews" action="See all" onAction={openProfile}>
          {business.reviews.slice(0, 3).map(review => (
            <View
              key={review.id}
              style={[
                styles.review,
                {
                  borderColor: theme.colors.borderSoft,
                  backgroundColor: theme.colors.surface,
                },
              ]}
            >
              <Text style={[theme.typography.bodySmall, textColor]}>
                {review.author.displayName} · {review.rating} ★
              </Text>
              <Text
                style={[theme.typography.bodySmall, secondary]}
                numberOfLines={4}
              >
                {review.body}
              </Text>
            </View>
          ))}
        </ShopSection>
      ) : null}
      {photo ? (
        <PhotoViewer
          url={photo}
          imageLabel={`${business.name} photo`}
          onClose={() => setPhoto(null)}
        />
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: 16 },
  cover: { width: '100%', aspectRatio: 2.25, maxHeight: 240, borderRadius: 18 },
  heading: { flexDirection: 'row', alignItems: 'center' },
  title: { flex: 1 },
  info: { gap: 5 },
  infoLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  gallery: { gap: 8 },
  photo: { width: 132, height: 104, borderRadius: 10 },
  review: {
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    gap: 4,
  },
});
