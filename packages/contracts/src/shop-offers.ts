import { z } from 'zod';

export const ShopOfferKindSchema = z.enum(['online', 'in_store']);
export const ShopOfferStatusSchema = z.enum(['pending_review', 'active', 'rejected', 'disabled']);
const instant = z.string().datetime({ offset: true });
const id = z.string().uuid();
const coordinates = {
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
};

export const ShopBranchInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  address: z.string().trim().min(1).max(300),
  city: z.string().trim().min(1).max(100),
  area: z.string().trim().min(1).max(100).optional(),
  ...coordinates,
}).strict();
export type ShopBranch = {
  id: string;
  name: string;
  address: string;
  city: string;
  area: string | null;
};

const offerFields = {
  title: z.string().trim().min(3).max(120),
  terms: z.string().trim().min(3).max(2000),
  branchId: id,
  startsAt: instant,
  endsAt: instant,
};
export const CreateShopOfferSchema = z.discriminatedUnion('kind', [
  z.object({ ...offerFields, kind: z.literal('online'), productId: id }).strict(),
  z.object({ ...offerFields, kind: z.literal('in_store'), quantity: z.number().int().min(1).max(10000) }).strict(),
]).refine(input => Date.parse(input.endsAt) > Date.parse(input.startsAt), {
  path: ['endsAt'],
  message: 'Offer end must come after its start.',
});
export type CreateShopOffer = z.infer<typeof CreateShopOfferSchema>;

export const ShopOfferLocationSchema = z.object({
  ...coordinates,
  accuracy: z.number().min(0).max(10_000),
}).strict();
export const ShopOfferCodeSchema = z.string().trim().toUpperCase().regex(/^[A-F0-9]{12}$/);
export type ShopOfferKind = z.infer<typeof ShopOfferKindSchema>;
export type ShopOfferStatus = z.infer<typeof ShopOfferStatusSchema>;

export type ShopOffer = {
  id: string;
  providerId: string;
  shopName: string;
  branch: ShopBranch;
  title: string;
  terms: string;
  kind: ShopOfferKind;
  status: ShopOfferStatus;
  startsAt: string;
  endsAt: string;
  productId: string | null;
  quantity: number | null;
  remaining: number | null;
  viewerClaim: 'active' | 'redeemed' | null;
};
export type ShopOfferClaim = { code: string; expiresAt: string };
export type ManagedShopOffer = ShopOffer & {
  claimCount: number;
  redemptionCount: number;
  reportCount: number;
  reviewNote: string | null;
};

export type ShopMerchantMetrics = {
  storefrontViews: number;
  searchViews: number;
  enquiries: number;
  replies: number;
  averageReplyMinutes: number | null;
  paidOrders: number;
  claims: number;
  redemptions: number;
};
