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
  city: string;
  address: string;
  latitude: number;
  longitude: number;
  hours: Array<{ day: string; opensAt: string; closesAt: string; closed: boolean }>;
  sourceUrl: string;
  retrievedAt: string;
  distanceKm: number | null;
};
