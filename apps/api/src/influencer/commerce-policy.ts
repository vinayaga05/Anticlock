import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const DAY_MS = 86_400_000;
export const REFERRAL_WINDOW_MS = 7 * DAY_MS;
const FIRST_MONDAY_UTC = Date.UTC(1970, 0, 5);

const reference = z.string().trim().min(1).max(200);
const amount = z.number().int().min(1).max(2_147_483_647);
const reason = z.string().trim().min(1).max(1000);
const itemIndex = z.number().int().min(0).max(2_147_483_647);

export const referralSourceSchema = z.enum(['shared_link', 'shop_button']);
export type ReferralSource = z.infer<typeof referralSourceSchema>;
export const referralTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const providerAccountReferenceSchema = reference.regex(/^[A-Za-z][A-Za-z0-9_.:-]{0,199}$/);
export const commissionAdjustmentSchema = z.object({
  eventId: reference,
  amount: z.number().int().min(-2_147_483_647).max(2_147_483_647).refine(value => value !== 0),
  reason,
}).strict();
export const payoutSetupReviewSchema = z.object({
  providerAccountReference: providerAccountReferenceSchema,
  status: z.enum(['ready', 'pending_verification']),
  reason,
}).strict();
const providerEvent = z.object({ eventId: reference, reference });
export const orderEventSchema = z.discriminatedUnion('type', [
  providerEvent.extend({ type: z.literal('payment_captured'), amount }).strict(),
  providerEvent.extend({ type: z.literal('payment_failed'), reason }).strict(),
  providerEvent.extend({ type: z.literal('delivery_confirmed'), occurredAt: z.string().datetime({ offset: true }).optional() }).strict(),
  providerEvent.extend({ type: z.literal('item_refunded'), itemIndex, amount, reason }).strict(),
  providerEvent.extend({ type: z.literal('order_reversed'), kind: z.enum(['cancellation', 'refund', 'chargeback']), reason }).strict(),
  providerEvent.extend({ type: z.literal('seller_settlement_funded'), itemIndex, amount }).strict(),
]);
export type OrderEvent = z.infer<typeof orderEventSchema>;

const payoutEvent = z.object({ eventId: reference });
export const payoutEventSchema = z.discriminatedUnion('type', [
  payoutEvent.extend({ type: z.literal('submitted'), reference }).strict(),
  payoutEvent.extend({ type: z.literal('paid'), reference, amount: z.number().int().safe().positive().optional() }).strict(),
  payoutEvent.extend({ type: z.literal('failed'), reference: reference.optional(), reason }).strict(),
  payoutEvent.extend({ type: z.literal('retry'), reason }).strict(),
]);
export type PayoutEvent = z.infer<typeof payoutEventSchema>;

function integerEnvironment(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name]?.trim() || fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function commercePolicy() {
  return {
    returnDays: integerEnvironment('SHOP_COMMISSION_RETURN_DAYS', 7, 0, 365),
    payoutMinimum: integerEnvironment('SHOP_COMMISSION_PAYOUT_MINIMUM', 50000, 1, 2_147_483_647),
    payoutCycleDays: integerEnvironment('SHOP_COMMISSION_PAYOUT_CYCLE_DAYS', 7, 1, 90),
  };
}

export function payoutCycleStart(now: Date, days: number): Date {
  const period = days * DAY_MS;
  return new Date(FIRST_MONDAY_UTC + Math.floor((now.getTime() - FIRST_MONDAY_UTC) / period) * period);
}

export function commissionAmount(eligibleAmount: number, commissionRateBps: number): number {
  return Math.round(eligibleAmount * commissionRateBps / 10_000);
}

export function calculateRefundAdjustment(
  eligibleAmount: number,
  previousRefundedAmount: number,
  refundAmount: number,
  commissionRateBps: number,
) {
  const previousAmount = commissionAmount(Math.max(0, eligibleAmount - previousRefundedAmount), commissionRateBps);
  const remaining = eligibleAmount - previousRefundedAmount - refundAmount;
  return commissionAmount(Math.max(0, remaining), commissionRateBps) - previousAmount;
}

export function digest(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest('hex');
}

export function hasValidShopEventSignature(rawBody: Uint8Array, signature: string | undefined, secret: string | undefined) {
  if (!secret || secret.length < 32 || !signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}
