import { z } from 'zod';

const id = z.string().uuid().transform(value => value.toLowerCase());
const locality = z.string().trim().min(1).max(100);

export const ShopQuoteMerchantQuerySchema = z.object({ categoryId: id, locality }).strict();
export type ShopQuoteMerchantQuery = z.infer<typeof ShopQuoteMerchantQuerySchema>;

export const CreateShopQuoteEnquirySchema = ShopQuoteMerchantQuerySchema.extend({
  requestId: id,
  description: z.string().trim().min(3).max(1500),
  budgetPaise: z.number().int().positive().max(2_147_483_647).optional(),
  photoId: id.optional(),
  businessIds: z.array(id).min(1).max(5).refine(ids => new Set(ids).size === ids.length, 'Choose each shop once.'),
}).strict();
export type CreateShopQuoteEnquiry = z.infer<typeof CreateShopQuoteEnquirySchema>;

export const ShopQuoteSelectionSchema = z.object({ businessId: id, replyId: id }).strict();
export type ShopQuoteSelection = z.infer<typeof ShopQuoteSelectionSchema>;

export const ShopQuoteReplyRequestSchema = z.object({
  pricePaise: z.number().int().min(100).max(2_147_483_647),
  availability: z.enum(['in_stock', 'on_request', 'unavailable']),
  fulfillment: z.enum(['pickup', 'delivery']),
  expiresAt: z.string().datetime({ offset: true }),
  productId: id.optional(),
}).strict();
export type ShopQuoteReplyRequest = z.infer<typeof ShopQuoteReplyRequestSchema>;

export type ShopQuoteMerchant = {
  businessId: string;
  name: string;
  locality: string;
};

export type ShopQuoteRecipient = {
  id: string;
  businessId: string;
  name: string;
  checkoutEligible: boolean;
  reply: (Omit<ShopQuoteReplyRequest, 'productId'> & { id: string; productId: string | null }) | null;
};

export type ShopQuoteEnquiry = {
  id: string;
  categoryId: string;
  description: string;
  locality: string;
  budgetPaise: number | null;
  photoUrl: string | null;
  expiresAt: string;
  createdAt: string;
  acceptingReplies: boolean;
  selectedBusinessId: string | null;
  recipients: ShopQuoteRecipient[];
};

export type ShopQuoteAdminEnquiry = Pick<ShopQuoteEnquiry, 'id' | 'categoryId' | 'locality' | 'createdAt' | 'expiresAt' | 'selectedBusinessId'> & {
  recipientCount: number;
  replyCount: number;
  firstReplyAt: string | null;
  merchants: Array<{ businessId: string; name: string; enabled: boolean }>;
};
