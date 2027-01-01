import { z } from 'zod';
import { ProductSchema } from './shop.js';

export const ShopProductConditionSchema = z.enum(['new', 'used']);

export const ShopDiscoveryShopSchema = z.object({
  businessType: z.literal('ECOMMERCE_SELLER').optional(),
  id: z.string().uuid(),
  name: z.string(),
  city: z.string().nullable(),
  area: z.string().nullable(),
  imageUrl: z.string().url().nullable(),
  workingDays: z.array(z.string()),
  openingTime: z.string().nullable(),
  closingTime: z.string().nullable(),
  rating: z.object({ average: z.number().nullable(), count: z.number().int().nonnegative() }),
  distanceKm: z.number().nonnegative().nullable(),
});
export type ShopDiscoveryShop = z.infer<typeof ShopDiscoveryShopSchema>;

export const ShopDiscoveryServiceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  categoryId: z.string(),
  treeId: z.string(),
  providerId: z.string().uuid(),
  providerName: z.string(),
});
export type ShopDiscoveryService = z.infer<typeof ShopDiscoveryServiceSchema>;

export const ShopDiscoveryResponseSchema = z.object({
  shops: z.array(ShopDiscoveryShopSchema),
  products: z.array(ProductSchema),
  services: z.array(ShopDiscoveryServiceSchema),
  hasExactProductMatch: z.boolean(),
  nextProductCursor: z.string().nullable(),
});
export type ShopDiscoveryResponse = z.infer<typeof ShopDiscoveryResponseSchema>;

export const ShopLocalitiesResponseSchema = z.object({
  localities: z.array(z.object({ city: z.string(), area: z.string().nullable() })),
});
export type ShopLocalitiesResponse = z.infer<typeof ShopLocalitiesResponseSchema>;

const stockCount = z.number().int().nonnegative().max(2_147_483_647);
const pricePaise = stockCount.positive();
export const ShopMerchantStockRequestSchema = z.object({
  inventory: stockCount,
  expectedInventory: stockCount,
  price: pricePaise,
  expectedPrice: pricePaise,
}).strict();
export type ShopMerchantStockRequest = z.infer<typeof ShopMerchantStockRequestSchema>;

export type ShopDirectoryEntry = {
  id: string;
  name: string;
  tamilName: string | null;
  category: string;
  district: string | null;
  city: string | null;
  address: string | null;
  latitude: number;
  longitude: number;
  hours: Array<{ day: string; opensAt: string; closesAt: string; closed: boolean }>;
  sourceName: string;
  sourceUrl: string;
  license: string | null;
  retrievedAt: string;
  distanceKm: number | null;
  details: {
    englishName?: string;
    phone?: string;
    email?: string;
    website?: string;
    openingHours?: string;
    districtCode?: string;
    locality?: string;
    ward?: string;
    approximate?: boolean;
    sourceUpdatedAt?: string;
    shopTag?: string;
  };
  merchantProducts: ShopDirectoryProduct[];
  googleDetails?: ShopGoogleDetails;
  googleLookupNeeded?: boolean;
  googleChecked?: boolean;
  googleMatched?: boolean;
  googleEligible?: boolean;
};

export type ShopDirectoryPage = {
  googleAvailable?: boolean;
  entries: ShopDirectoryEntry[];
  total: number;
  offset: number;
  limit: number;
};
// Google display data and credits, separate from merchant and directory source fields.
export type ShopGoogleDetails = {
  googleMapsUri: string | null;
  rating: number | null;
  userRatingCount: number | null;
  photo: {
    src: string;
    /** Opaque version for reporting an unusable temporary photo without sending its URL. */
    revision?: string;
    googleMapsUri: string | null;
    authorAttributions: Array<{ displayName?: string; uri?: string }>;
  } | null;
};
export type ShopDirectoryOptions = {
  districts: string[];
  categories: string[];
  sources: string[];
  total: number;
  withProducts: number;
  googleEligible?: number;
  googleChecked?: number;
  googleMatched?: number;
  googlePhotos?: number;
  googleRated?: number;
  googleCounts?: number;
};

const puducherryShopDistricts = new Set([
  'puducherry', 'pondicherry', 'pondichery', 'puduchery',
  'karaikal', 'mahe', 'mahé', 'yanam',
]);

export function shopMapsSearch(shop: ShopDirectoryEntry) {
  const location = shop.address || shop.city;
  const district = (shop.district || shop.city || '').trim().toLowerCase();
  const region = puducherryShopDistricts.has(district) ? 'Puducherry' : 'Tamil Nadu';
  const place = [location, shop.district];
  if (region === 'Tamil Nadu' || !place.some((part) => part?.trim().toLowerCase() === 'puducherry')) {
    place.push(region);
  }
  const query = [shop.name, ...place, 'India']
    .filter(Boolean).join(', ');
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
}

export const ShopDirectoryPriceSchema = z.object({
  paise: z.number().int().positive().max(2_147_483_647),
  observedOn: z.string().date(),
  variant: z.string().trim().min(1).max(80).optional(),
}).strict();

const merchantUrl = z.string().url().refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
});
export const ShopDirectoryProductSchema = z.object({
  name: z.string().trim().min(1),
  url: merchantUrl,
  checkedAt: z.string().date(),
  imageUrl: merchantUrl.optional(),
  unavailableOn: z.string().date().optional(),
  price: ShopDirectoryPriceSchema.optional(),
}).refine(item => !(item.unavailableOn && item.price));
export type ShopDirectoryProduct = z.infer<typeof ShopDirectoryProductSchema>;

const wholeRupees = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0,
});
const withPaise = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 2,
});

export function shopDirectoryAmount(product: ShopDirectoryProduct) {
  const value = product.price?.paise;
  if (!value || !Number.isSafeInteger(value) || value < 0) return null;
  return (value % 100 ? withPaise : wholeRupees).format(value / 100);
}

export function shopDirectoryPriceLabel(product: ShopDirectoryProduct) {
  const price = product.price;
  const amount = shopDirectoryAmount(product);
  if (!price || !amount) return null;
  return [amount, price.variant, 'Merchant price', price.observedOn]
    .filter(Boolean).join(' · ');
}
