import { BusinessPlanIdSchema } from './business-plans.js';
import { z } from 'zod';
import { CreateBookingRequestSchema } from './booking.js';
import { OptionalAnalyticsAttributionSchema } from './analytics.js';
import { CreateOrderRequestSchema } from './shop.js';

export const CheckoutIdSchema = z.string().uuid();
export const PaiseSchema = z.number().int().min(0).max(2_147_483_647);
export const BusinessPublicationFeeSchema = z.object({
  amountPaise: PaiseSchema.refine(amount => amount === 0 || amount >= 100, 'Set zero for free publication or enter at least ₹1.'),
  appleProductId: z.string().trim().min(1).max(200).nullable(),
  googleProductId: z.string().trim().min(1).max(200).nullable(),
}).strict();
export type BusinessPublicationFee = z.infer<typeof BusinessPublicationFeeSchema>;
const providerId = (prefix: string) => z.string().max(80).regex(new RegExp(`^${prefix}_[A-Za-z0-9]+$`));
export const RazorpayOrderIdSchema = providerId('order');
export const RazorpayPaymentIdSchema = providerId('pay');
export const RazorpayRefundIdSchema = providerId('rfnd');
export const PaymentCheckoutRequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('booking'), booking: CreateBookingRequestSchema,
    analyticsAttribution: OptionalAnalyticsAttributionSchema,
  }).strict(),
  z.object({ kind: z.literal('shop'), cart: CreateOrderRequestSchema.extend({
    items: CreateOrderRequestSchema.shape.items.max(50),
    quoteRecipientId: CheckoutIdSchema.optional(),
    quotePricePaise: PaiseSchema.min(100).optional(),
  }), analyticsAttribution: OptionalAnalyticsAttributionSchema }).strict(),
  z.object({ kind: z.literal('business_publication'), applicationId: CheckoutIdSchema, planId: BusinessPlanIdSchema.optional() }).strict(),
]);
export type PaymentCheckoutRequest = z.infer<typeof PaymentCheckoutRequestSchema>;

export const PaymentVerifySchema = z.object({
  razorpay_order_id: RazorpayOrderIdSchema,
  razorpay_payment_id: RazorpayPaymentIdSchema,
  razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/i),
}).strict();
export type PaymentVerification = z.infer<typeof PaymentVerifySchema>;

export const PaymentRefundRequestSchema = z.object({
  requestId: CheckoutIdSchema,
  amountPaise: PaiseSchema.min(100),
  reason: z.string().trim().min(3).max(500),
}).strict();

export const PaymentPurchaseSchema = z.object({
  checkoutId: CheckoutIdSchema,
  kind: z.enum(['booking', 'shop', 'business_publication']),
  purchaseId: CheckoutIdSchema,
  businessPlanId: BusinessPlanIdSchema.nullable().optional(),
  publicationSource: z.enum(['direct', 'influencer']).optional(),
  reference: z.string(),
  title: z.string(),
  merchant: z.string().nullable(),
  startsAt: z.string().nullable(),
  expiresAt: z.string(),
  status: z.enum(['creating', 'pending', 'expired', 'captured', 'free']),
  fulfillment: z.enum(['pending', 'fulfilled', 'refund_review']),
  purchaseStatus: z.string().nullable(),
  amountPaise: PaiseSchema,
  subtotalPaise: PaiseSchema,
  discountPaise: PaiseSchema,
  feesPaise: PaiseSchema,
  taxPaise: PaiseSchema,
  currency: z.literal('INR'),
  paymentReference: RazorpayPaymentIdSchema.nullable(),
  refundStatus: z.enum(['none', 'pending', 'partial', 'refunded', 'failed']),
  publicKeyId: z.string().optional(),
  orderId: RazorpayOrderIdSchema.optional(),
});
export type PaymentPurchase = z.infer<typeof PaymentPurchaseSchema>;
