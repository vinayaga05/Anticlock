import React, { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import {
  shopDirectoryAmount,
  shopDirectoryPriceLabel,
  type ShopDirectoryProduct,
} from '@anticlock/contracts';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { openShopLink, shopWebsite, useShopColors } from '../shopPresentation';

export function MerchantProduct({
  product,
}: {
  product: ShopDirectoryProduct;
}) {
  const colors = useShopColors();
  const [failed, setFailed] = useState<string>();
  if (!shopWebsite(product.url)?.startsWith('https://')) return null;
  const image = shopWebsite(product.imageUrl);
  const price = shopDirectoryAmount(product);
  const unavailable = product.unavailableOn && !price;
  const label = unavailable ? 'Unavailable online' : 'Price on merchant site';
  const description = shopDirectoryPriceLabel(product) ?? label;
  return (
    <PressableScale
      accessibilityRole="link"
      accessibilityLabel={`View ${product.name} on merchant site, ${description}`}
      onPress={() => openShopLink(product.url)}
      style={[
        styles.product,
        { borderColor: colors.line, backgroundColor: colors.surface },
      ]}
    >
      {image?.startsWith('https://') && failed !== image ? (
        <Image
          accessible={false}
          style={[styles.productImage, { backgroundColor: colors.soft }]}
          source={{ uri: image }}
          resizeMode="contain"
          onError={() => setFailed(image)}
        />
      ) : (
        <View
          style={[
            styles.productImage,
            styles.bag,
            { backgroundColor: colors.warm },
          ]}
        >
          <AppIcon name="shopping-bag" size={32} color={colors.link} />
        </View>
      )}
      <View style={styles.productInfo}>
        <Text style={[styles.name, { color: colors.text }]}>
          {product.name}
        </Text>
        {price && product.price ? (
          <>
            <View style={styles.priceRow}>
              <Text style={[styles.price, { color: colors.text }]}>
                {price}
              </Text>
              {!!product.price.variant && (
                <Text style={[styles.variant, { color: colors.secondary }]}>
                  {product.price.variant}
                </Text>
              )}
            </View>
            <Text style={[styles.caption, { color: colors.secondary }]}>
              Merchant price · {product.price.observedOn}
            </Text>
          </>
        ) : (
          <Text style={[styles.variant, { color: colors.secondary }]}>
            {label}
            {unavailable ? ' · ' + product.unavailableOn : ''}
          </Text>
        )}
        <View style={styles.buy}>
          <Text style={[styles.buyLabel, { color: colors.link }]}>
            View on merchant site
          </Text>
          <AppIcon name="arrow-right" color={colors.link} size={16} />
        </View>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  caption: { fontSize: 12, lineHeight: 17 },
  name: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  product: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    gap: 12,
    flexDirection: 'row',
    alignItems: 'center',
    elevation: 2,
    shadowColor: '#111827',
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
    shadowOpacity: 0.08,
  },
  productImage: { width: '31%', aspectRatio: 1, borderRadius: 12 },
  bag: { alignItems: 'center', justifyContent: 'center' },
  productInfo: { flex: 1, gap: 4 },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  price: { fontSize: 20, lineHeight: 25, fontWeight: '800' },
  variant: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  buy: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingTop: 4 },
  buyLabel: { fontWeight: '700', fontSize: 13, flexShrink: 1 },
});
