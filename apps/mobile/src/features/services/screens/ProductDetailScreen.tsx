import {
  ProductDetailText as Text,
  ProductDetailTextInput as TextInput,
} from '@/features/services/components/ProductDetailText';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  Share,
  StyleSheet,
  View,
} from 'react-native';
import { KeyboardAwareScrollView as ScrollView } from '@/shared/components/KeyboardAwareScrollView';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Info } from 'lucide-react-native';
import type { Product } from '@anticlock/contracts';
import { Disclosure } from '@/features/influencers/ui';
import { ProductDetailGallery } from '@/features/services/components/ProductDetailGallery';
import { chooseKnockShare } from '@/features/messages/shareToKnock';
import {
  ProductDetailSampleRating,
  ProductDetailSampleReviews,
} from '@/features/services/components/ProductDetailSampleReviews';
import { useProductQuery, useSaveProductMutation } from '@/shared/api';
import { useProductCategoriesQuery } from '@/shared/api/shopHooks';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { EmptyState } from '@/shared/components/EmptyState';
import { useTheme } from '@/shared/hooks/useTheme';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import type { RootStackParamList } from '@/shared/navigation/types';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useCartStore } from '@/shared/store/cartStore';
import { palette } from '@/shared/theme/colors';
import { trackShopItems } from '@/shared/analytics/shopEvents';

const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const lightSearchBackground = '#EDF1FA';
const bottleHighlights: { icon: IconName; label: string }[] = [
  { icon: 'refresh', label: 'Reusable' },
  { icon: 'calendar', label: 'Everyday use' },
  { icon: 'briefcase', label: 'Easy to carry' },
];
const bottlePhotos = [
  {
    source: require('../assets/product-demo-bottle-gym.jpg'),
    label: 'Water bottle on a gym bench',
  },
  {
    source: require('../assets/product-demo-bottle-outdoor.jpg'),
    label: 'Water bottle outdoors',
  },
  {
    source: require('../assets/product-demo-bottle-office.jpg'),
    label: 'Water bottle on an office desk',
  },
];
const bottleGallery = [
  {
    source: require('../assets/product-demo-bottle-hero.jpg'),
    label: 'Sports Water Bottle on a pale blue backdrop',
  },
  ...bottlePhotos,
];

type Navigation = NativeStackNavigationProp<
  RootStackParamList,
  'ProductDetail'
>;

export function ProductDetailScreen() {
  const theme = useTheme();
  const navigation = useNavigation<Navigation>();
  const {
    params: { productId, promotionId, shopArea },
  } = useRoute<RouteProp<RootStackParamList, 'ProductDetail'>>();
  const add = useCartStore(state => state.addProduct);
  const count = useCartStore(state => state.count);
  const { active } = useActiveProfile();
  const viewer = active
    ? { id: active.id, type: identityProfileType(active) }
    : undefined;
  const query = useProductQuery(productId, viewer);
  const save = useSaveProductMutation(viewer);
  const product = query.error ? undefined : query.data;
  const { data: categories } = useProductCategoriesQuery({
    enabled: !!product,
  });
  const [search, setSearch] = useState('');
  const isTestProduct = product?.metadata?.isTestProduct === true;
  const showBottleSample =
    isTestProduct && product?.slug === 'knock-test-sports-water-bottle';
  const name =
    (isTestProduct ? product?.name.replace(/^\[TEST\]\s*/i, '') : undefined) ||
    product?.name;
  const outOfStock = product?.inventory === 0;
  const canPurchase =
    product?.status === 'published' && product.reviewStatus === 'approved';
  const viewed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!product || !canPurchase || isTestProduct || viewed.current === product.id) return;
    viewed.current = product.id;
    trackShopItems('view_item', [{ productId: product.id, pricePaise: product.price, quantity: 1 }]);
  }, [canPurchase, isTestProduct, product]);
  const accent = theme.mode === 'dark' ? '#9ABEFF' : theme.colors.primary;

  const openShop = (q: string) =>
    navigation.navigate('Main', {
      screen: 'Shop',
      params: { q, categoryId: '' },
    });
  const submitSearch = () => {
    Keyboard.dismiss();
    openShop(search.trim());
  };
  const returnToPromotion = promotionId
    ? () => {
        navigation.popTo('InfluencerPromotion', {
          promotionId,
          browseVideo: true,
        });
      }
    : undefined;
  const addToCart = (checkout: boolean) => {
    if (!product || !canPurchase || outOfStock) return;
    const imageUrl =
      product.images.find(image => image.kind !== 'video')?.url ??
      product.images[0]?.thumbnailUrl ??
      undefined;
    add(product.id, product.name, product.price / 100, imageUrl, isTestProduct);
    if (checkout) {
      navigation.navigate('Checkout');
    } else {
      Alert.alert(
        'Added to cart',
        isTestProduct
          ? `Added ${name} for checkout preview. This demo listing has no fulfillment.`
          : `${name} added to your cart.`,
      );
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.screen, { backgroundColor: theme.colors.surface }]}
    >
      <View style={[styles.header, styles.frame]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() =>
            navigation.canGoBack() ? navigation.goBack() : openShop('')
          }
          style={({ pressed }) => [
            styles.iconButton,
            pressed && styles.pressed,
          ]}
        >
          <AppIcon name="back" size={26} color={theme.colors.textPrimary} />
        </Pressable>
        <View
          style={[
            styles.search,
            {
              backgroundColor:
                theme.mode === 'dark'
                  ? theme.colors.surfaceSecondary
                  : lightSearchBackground,
            },
          ]}
        >
          <AppIcon name="search" size={18} color={theme.colors.textSecondary} />
          <TextInput
            accessibilityLabel="Search products"
            placeholder="Search products"
            placeholderTextColor={theme.colors.textSecondary}
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={submitSearch}
            returnKeyType="search"
            style={[
              theme.typography.body,
              styles.searchInput,
              { color: theme.colors.textPrimary },
            ]}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Cart, ${count} ${
            count === 1 ? 'item' : 'items'
          }`}
          onPress={() => navigation.navigate('Checkout')}
          style={({ pressed }) => [
            styles.iconButton,
            pressed && styles.pressed,
          ]}
        >
          <AppIcon name="cart" size={24} color={theme.colors.textPrimary} />
          {count > 0 ? (
            <View
              pointerEvents="none"
              style={[
                styles.cartBadge,
                { backgroundColor: theme.colors.primary },
              ]}
            >
              <Text style={styles.cartCount}>{count > 99 ? '99+' : count}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {query.isLoading ? (
        <View style={styles.loading}>
          <ActivityIndicator
            size="large"
            color={accent}
            accessibilityLabel="Loading product"
          />
        </View>
      ) : (
        <ScrollView
          style={styles.screen}
          contentContainerStyle={[styles.frame, styles.scrollContent]}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          {product && name ? (
            <React.Fragment key={product.id}>
              {promotionId ? <Disclosure /> : null}
              <ProductDetailGallery
                media={product.images}
                productName={name}
                isTestProduct={isTestProduct}
                sampleMedia={showBottleSample ? bottleGallery : undefined}
                saved={product.viewerHasSaved}
                savePending={save.isPending}
                onSave={() =>
                  save.mutate({ id: product.id, saved: !product.viewerHasSaved }, {
                    onError: error =>
                      Alert.alert(
                        'Could not update saved products',
                        error instanceof Error
                          ? error.message
                          : 'Please try again.',
                      ),
                  })
                }
                onShare={() => {
                  const link = `https://anticlock.online/product/${encodeURIComponent(
                    product.id,
                  )}`;
                  chooseKnockShare(navigation, { kind: 'product', id: product.id }, async () => {
                    try {
                      await Share.share({ title: product.name, message: `${product.name}\n${link}` });
                    } catch {
                      Alert.alert('Could not share product', 'Please try again.');
                    }
                  });
                }}
              />
              <ProductDetailContent
                product={product}
                name={name}
                category={
                  categories?.find(
                    category => category.id === product.categoryId,
                  )?.name
                }
                isTestProduct={isTestProduct}
                showBottleSample={showBottleSample}
                onOpenTestCatalog={() => openShop('[TEST]')}
                onOpenSeller={
                  product.publisherProfileId && product.publisherProfileType
                    ? () => {
                        const {
                          publisherProfileId: id,
                          publisherProfileType: type,
                        } = product;
                        if (id && type === 'business') {
                          navigation.navigate('ShopStorefront', { providerId: id });
                        } else if (id && type) {
                          navigateToProfile(navigation, { id, type });
                        }
                      }
                    : undefined
                }
                accent={accent}
              />
              {canPurchase && !isTestProduct ? (
                <View style={[styles.section, { borderColor: theme.colors.borderStrong }]}>
                  <DetailButton label="Get local quotes" icon="message-circle" accent={accent} link onPress={() => navigation.navigate('ShopQuoteRequest', {
                    area: shopArea,
                    search: product.name,
                    categoryId: product.categoryId,
                    providerId: product.publisherProfileType === 'business' ? product.publisherProfileId ?? undefined : undefined,
                  })} />
                </View>
              ) : null}
            </React.Fragment>
          ) : (
            <EmptyState
              icon="shopping-bag"
              title={
                query.error ? 'Error loading product' : 'Product not found'
              }
              description={query.error?.message}
              actionLabel={query.error ? 'Retry' : 'Browse Shop'}
              onAction={
                query.error
                  ? () => {
                      query.refetch();
                    }
                  : () => openShop('')
              }
            />
          )}
          {returnToPromotion ? (
            <DetailButton
              label="Back to promotion video"
              accent={accent}
              onPress={returnToPromotion}
            />
          ) : null}
        </ScrollView>
      )}

      {product && !query.isLoading ? (
        <View
          style={[
            styles.footer,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.borderStrong,
            },
          ]}
        >
          <View style={[styles.frame, styles.footerActions]}>
            <DetailButton
              label="Add to cart"
              icon="cart"
              accent={accent}
              disabled={!canPurchase || outOfStock}
              wide
              onPress={() => addToCart(false)}
            />
            <DetailButton
              label="Buy now"
              accent={theme.colors.primary}
              disabled={!canPurchase || outOfStock}
              filled
              wide
              onPress={() => addToCart(true)}
            />
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

export function ProductDetailContent({
  product,
  name,
  category,
  isTestProduct = false,
  showBottleSample = false,
  onOpenTestCatalog,
  onOpenSeller,
  accent,
  listingStatus,
}: {
  product: Product;
  name: string;
  category?: string;
  isTestProduct?: boolean;
  showBottleSample?: boolean;
  onOpenTestCatalog?: () => void;
  onOpenSeller?: () => void;
  accent: string;
  listingStatus?: React.ReactNode;
}) {
  const theme = useTheme();
  const metadata = product.metadata;
  const openSeller = onOpenSeller ?? onOpenTestCatalog;
  const seller =
    product.publisher?.displayName ||
    (typeof metadata?.seller === 'string' ? metadata.seller.trim() : '') ||
    (!product.publisherProfileId ? 'Knock Shop' : 'Seller profile');
  const description = isTestProduct
    ? product.description?.replace(
        /^TEST PRODUCT\s*[—–-]\s*catalog and checkout UI testing only\. No fulfillment is offered\.\s*/i,
        '',
      )
    : product.description;
  const tags = Array.isArray(metadata?.tags)
    ? metadata.tags.filter(
        (tag): tag is string => typeof tag === 'string' && !!tag.trim(),
      )
    : [];
  const section = [styles.section, { borderColor: theme.colors.borderStrong }];
  const heading = [
    theme.typography.section,
    styles.heading,
    { color: theme.colors.textPrimary },
  ];
  const body = [theme.typography.body, { color: theme.colors.textSecondary }];
  const label = [
    theme.typography.body,
    styles.strong,
    { color: theme.colors.textPrimary },
  ];
  const rows = [
    { label: 'Product', value: name },
    { label: 'Category', value: category },
    ...(showBottleSample
      ? [
          { label: 'Recommended use', value: 'Workouts, travel & office' },
          { label: 'Pack contents', value: '1 bottle' },
        ]
      : []),
  ];

  return (
    <View style={styles.details}>
      <View style={styles.summary}>
        <Text
          accessibilityRole="header"
          style={[
            theme.typography.largeTitle,
            styles.strong,
            { color: theme.colors.textPrimary },
          ]}
        >
          {name}
        </Text>
        {showBottleSample || description ? (
          <Text style={body}>
            {showBottleSample
              ? 'Reusable bottle for everyday use.'
              : description}
          </Text>
        ) : null}
        {showBottleSample ? <ProductDetailSampleRating /> : null}
        <View style={styles.priceRow}>
          <Text
            style={[theme.typography.display, styles.strong, { color: accent }]}
          >
            {currency.format(product.price / 100)}
          </Text>
          <Text
            style={[
              body,
              styles.priceUnit,
              { borderColor: theme.colors.borderStrong },
            ]}
          >
            Price per item
          </Text>
        </View>
        {product.inventory === 0 ? (
          <Text style={[body, styles.strong, { color: theme.colors.error }]}>
            Out of stock
          </Text>
        ) : null}
        {listingStatus ?? (product.status !== 'published' ||
        product.reviewStatus !== 'approved' ? (
          <Text style={body}>
            This followers-only listing is awaiting public approval. Contact the
            seller for details.
          </Text>
        ) : null)}
      </View>

      {isTestProduct ? (
        <View
          style={[styles.demoNotice, { backgroundColor: palette.amberSoft }]}
        >
          <Info size={22} color={accent} />
          <View style={styles.fill}>
            <Text style={label}>Demo listing · No fulfillment</Text>
            <Text style={body}>
              {showBottleSample
                ? 'Ratings and reviews shown are sample data.'
                : 'Available for cart and checkout preview.'}
            </Text>
          </View>
        </View>
      ) : null}

      <View style={section}>
        <ProductDelivery
          metadata={metadata}
          isTestProduct={isTestProduct}
          accent={accent}
        />
      </View>

      {showBottleSample || tags.length > 0 ? (
        <View style={section}>
          <Text accessibilityRole="header" style={heading}>
            Product highlights
          </Text>
          {showBottleSample ? (
            <>
              <View style={styles.highlights}>
                {bottleHighlights.map(({ icon, label: title }, index) => (
                  <View
                    key={title}
                    style={[
                      styles.highlight,
                      index > 0 && styles.highlightDivider,
                      { borderColor: theme.colors.borderStrong },
                    ]}
                  >
                    <AppIcon name={icon} size={23} color={accent} />
                    <Text style={[label, styles.centered]}>{title}</Text>
                  </View>
                ))}
              </View>
              <Text style={body}>{description}</Text>
            </>
          ) : (
            <View style={styles.tags}>
              {tags.map((tag, index) => (
                <Text
                  key={`${tag}-${index}`}
                  style={[
                    body,
                    styles.tag,
                    { backgroundColor: theme.colors.surfaceSecondary },
                  ]}
                >
                  {tag}
                </Text>
              ))}
            </View>
          )}
        </View>
      ) : null}

      <View style={section}>
        <Text accessibilityRole="header" style={heading}>
          Product information
        </Text>
        {rows.map(row =>
          row.value ? (
            <View
              key={row.label}
              style={[
                styles.infoRow,
                { borderColor: theme.colors.borderStrong },
              ]}
            >
              <Text style={[body, styles.infoLabel]}>{row.label}</Text>
              <Text
                style={[
                  theme.typography.body,
                  styles.infoValue,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {row.value}
              </Text>
            </View>
          ) : null,
        )}
      </View>

      <View style={[...section, styles.sellerRow]}>
        <View
          style={[
            styles.sellerIcon,
            { backgroundColor: theme.colors.primarySoft },
          ]}
        >
          <AppIcon name="store" size={22} color={accent} />
        </View>
        <View style={styles.fill}>
          <Text style={body}>Sold by</Text>
          <Text style={label}>{seller}</Text>
          {isTestProduct ? <Text style={body}>Test seller</Text> : null}
        </View>
        {openSeller && (onOpenSeller || isTestProduct) ? (
          <DetailButton
            label={
              isTestProduct
                ? 'Test catalog'
                : product.publisherProfileType === 'business'
                ? 'View store'
                : 'View profile'
            }
            accent={accent}
            link
            onPress={openSeller}
          />
        ) : null}
      </View>

      {showBottleSample ? (
        <View style={section}>
          <ProductDetailSampleReviews photos={bottlePhotos} />
        </View>
      ) : null}

      {onOpenSeller || showBottleSample ? (
        <View style={[...section, styles.sellerRow]}>
          <View style={styles.fill}>
            <Text accessibilityRole="header" style={heading}>
              Questions &amp; answers
            </Text>
            <Text style={body}>
              {showBottleSample
                ? 'Learn about this demo listing.'
                : 'Ask the seller about this product.'}
            </Text>
          </View>
          <DetailButton
            label={showBottleSample ? 'FAQ' : 'Ask'}
            accent={theme.colors.primary}
            filled
            onPress={
              onOpenSeller ??
              (() =>
                Alert.alert(
                  'Demo listing FAQ',
                  'Can this item be delivered?\nThis listing is for Shop testing and has no fulfillment.\n\nAre the reviews real?\nThe ratings, reviews and example photos are illustrative sample data.',
                ))
            }
          />
        </View>
      ) : null}
    </View>
  );
}

function ProductDelivery({
  metadata,
  isTestProduct,
  accent,
}: {
  metadata: Product['metadata'];
  isTestProduct: boolean;
  accent: string;
}) {
  const theme = useTheme();
  const [checking, setChecking] = useState(false);
  const [pincode, setPincode] = useState('');
  const [result, setResult] = useState('');
  const methods = Array.isArray(metadata?.deliveryMethods)
    ? metadata.deliveryMethods
    : [];
  const shipping = methods.includes('shipping');
  const pickup = methods.includes('pickup');
  const pickupDetails =
    typeof metadata?.pickupDetails === 'string'
      ? metadata.pickupDetails.trim()
      : '';
  const body = [theme.typography.body, { color: theme.colors.textSecondary }];
  const demoAvailability = 'Delivery unavailable for this test listing.';
  const checkDelivery = () => {
    if (!/^[1-9]\d{5}$/.test(pincode.trim())) {
      setResult('Enter a valid 6-digit pincode.');
      return;
    }
    Keyboard.dismiss();
    setResult(demoAvailability);
  };

  return (
    <View style={styles.delivery}>
      <AppIcon name="map-pin" size={23} color={accent} />
      <View style={styles.deliveryDetails}>
        <View style={styles.deliveryHeader}>
          <View style={styles.fill}>
            <Text
              accessibilityRole="header"
              style={[
                theme.typography.section,
                styles.heading,
                { color: theme.colors.textPrimary },
              ]}
            >
              Delivery details
            </Text>
            <Text style={body}>
              {isTestProduct
                ? 'Enter pincode to check availability'
                : shipping && pickup
                ? 'Shipping and pickup offered by seller'
                : shipping
                ? 'Shipping offered by seller'
                : pickup
                ? 'Pickup offered by seller'
                : 'Delivery details are unavailable.'}
            </Text>
          </View>
          {isTestProduct && !checking ? (
            <DetailButton
              label="Check"
              accent={accent}
              onPress={() => setChecking(true)}
            />
          ) : null}
        </View>
        {isTestProduct && checking ? (
          <View style={styles.pincodeRow}>
            <TextInput
              autoFocus
              accessibilityLabel="Pincode"
              keyboardType="number-pad"
              maxLength={6}
              placeholder="6-digit pincode"
              placeholderTextColor={theme.colors.textSecondary}
              value={pincode}
              onChangeText={value => {
                setPincode(value.replace(/\D/g, ''));
                setResult('');
              }}
              onSubmitEditing={checkDelivery}
              style={[
                theme.typography.body,
                styles.pincode,
                { color: theme.colors.textPrimary, borderColor: accent },
              ]}
            />
            <DetailButton
              label="Check"
              accent={accent}
              onPress={checkDelivery}
            />
          </View>
        ) : null}
        {isTestProduct ? (
          <Text accessibilityLiveRegion="polite" style={body}>
            {result || demoAvailability}
          </Text>
        ) : null}
        {!isTestProduct && pickup && pickupDetails ? (
          <Text style={body}>{pickupDetails}</Text>
        ) : null}
      </View>
    </View>
  );
}

export function DetailButton({
  label,
  icon,
  accent,
  onPress,
  filled,
  link,
  wide,
  disabled,
}: {
  label: string;
  icon?: IconName;
  accent: string;
  onPress: () => void;
  filled?: boolean;
  link?: boolean;
  wide?: boolean;
  disabled?: boolean;
}) {
  const color = filled ? palette.white : accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        wide && styles.wideButton,
        {
          borderColor: accent,
          backgroundColor: filled ? accent : 'transparent',
          borderWidth: link || filled ? 0 : 1,
        },
        (pressed || disabled) && styles.pressed,
      ]}
    >
      {icon ? <AppIcon name={icon} size={19} color={color} /> : null}
      <Text style={[styles.buttonLabel, wide && styles.wideLabel, { color }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  frame: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingBottom: 8,
  },
  iconButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  search: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 18,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, paddingVertical: 8 },
  cartBadge: {
    position: 'absolute',
    top: 0,
    right: 0,
    borderRadius: 10,
    paddingHorizontal: 4,
    minWidth: 17,
    alignItems: 'center',
  },
  cartCount: {
    color: palette.white,
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 16,
  },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scrollContent: { paddingHorizontal: 8, paddingBottom: 12, gap: 8 },
  details: { paddingHorizontal: 6 },
  summary: { paddingHorizontal: 2, paddingTop: 2, paddingBottom: 10, gap: 3 },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  priceUnit: { paddingLeft: 10, borderLeftWidth: 1 },
  demoNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 12,
    marginBottom: 11,
  },
  fill: { flex: 1 },
  strong: { fontWeight: '700' },
  section: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 2,
    paddingVertical: 10,
    gap: 6,
  },
  heading: { fontWeight: '700' },
  delivery: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  deliveryDetails: { flex: 1, gap: 6 },
  deliveryHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pincodeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  pincode: {
    flex: 1,
    minWidth: 130,
    minHeight: 48,
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  highlights: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginVertical: 3,
  },
  highlight: { flex: 1, alignItems: 'center', gap: 5, paddingHorizontal: 4 },
  highlightDivider: { borderLeftWidth: StyleSheet.hairlineWidth },
  centered: { textAlign: 'center' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  infoRow: {
    flexDirection: 'row',
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 5,
  },
  infoLabel: { flex: 2 },
  infoValue: { flex: 3 },
  sellerRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  sellerIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: { borderTopWidth: StyleSheet.hairlineWidth },
  footerActions: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  button: {
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
  },
  wideButton: { flex: 1 },
  buttonLabel: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '700',
  },
  wideLabel: { fontSize: 16 },
  pressed: { opacity: 0.55 },
});
