import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { PaiseSchema, RazorpayOrderIdSchema, RazorpayPaymentIdSchema, RazorpayRefundIdSchema } from '@anticlock/contracts';
import { ApiError } from '../lib/httpError.js';
import { gatewayCredentials, type RazorpayEnvironment } from './paymentConfig.js';

export function verifyRazorpaySignature(message: Uint8Array | string, signature: string | undefined, secret: string) {
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  return timingSafeEqual(
    Buffer.from(signature, 'hex'),
    createHmac('sha256', secret).update(message).digest(),
  );
}

const orderSchema = z.object({
  id: RazorpayOrderIdSchema, receipt: z.string().nullable(), amount: PaiseSchema,
  currency: z.string(), created_at: z.number().int(),
});
const paymentSchema = z.object({
  id: RazorpayPaymentIdSchema, order_id: RazorpayOrderIdSchema.nullable(),
  amount: PaiseSchema, currency: z.string(), captured: z.boolean(),
  status: z.enum(['created', 'authorized', 'captured', 'failed', 'refunded']),
  amount_refunded: PaiseSchema.default(0),
});
const refundSchema = z.object({
  id: RazorpayRefundIdSchema, payment_id: RazorpayPaymentIdSchema,
  amount: PaiseSchema.min(1), currency: z.string(), status: z.enum(['pending', 'processed', 'failed']),
  receipt: z.string().nullable().optional(),
});
export type GatewayOrder = z.infer<typeof orderSchema>;
export type GatewayPayment = z.infer<typeof paymentSchema>;
export type GatewayRefund = z.infer<typeof refundSchema>;

async function request<T, Input>(environment: RazorpayEnvironment, path: string, schema: z.ZodType<T, z.ZodTypeDef, Input>, body?: object, refundKey?: string): Promise<T> {
  const { keyId, keySecret } = gatewayCredentials(environment);
  try {
    const response = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(refundKey ? { 'X-Refund-Idempotency': refundKey } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(7_000),
    });
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        throw new ApiError(503, 'gateway_request_rejected', 'Razorpay could not complete the request.');
      }
      throw new Error();
    }
    return schema.parse(await response.json());
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // Gateway responses and transport exceptions may contain customer data.
    throw new ApiError(503, 'gateway_unavailable', 'Razorpay is temporarily unavailable. Check status again shortly.');
  }
}

const collection = <T extends z.ZodTypeAny>(item: T) => z.object({ items: z.array(item) });

export const razorpay = {
  createOrder: (environment: RazorpayEnvironment, receipt: string, amount: number) =>
    request(environment, '/orders', orderSchema, { receipt, amount, currency: 'INR', partial_payment: false }),
  order: (environment: RazorpayEnvironment, id: string) =>
    request(environment, `/orders/${id}`, orderSchema),
  async ordersByReceipt(environment: RazorpayEnvironment, receipt: string, since: Date) {
    // Check the returned receipt even when the gateway applies the receipt filter.
    for (let skip = 0; skip <= 200; skip += 100) {
      const params = new URLSearchParams({
        receipt, from: String(Math.floor(since.getTime() / 1000) - 60), count: '100', skip: String(skip),
      });
      const { items } = await request(environment, `/orders?${params}`, collection(orderSchema));
      const matches = items.filter(item => item.receipt === receipt);
      if (matches.length > 1) throw new ApiError(503, 'ambiguous_gateway_order', 'The gateway order requires payment support.');
      if (matches.length || items.length < 100) return matches[0];
    }
    throw new ApiError(503, 'order_lookup_incomplete', 'The gateway order requires payment support.');
  },
  payment: (environment: RazorpayEnvironment, id: string) =>
    request(environment, `/payments/${id}`, paymentSchema),
  payments: (environment: RazorpayEnvironment, orderId: string) =>
    request(environment, `/orders/${orderId}/payments`, collection(paymentSchema)),
  refund: (environment: RazorpayEnvironment, paymentId: string, refundId: string) =>
    request(environment, `/payments/${paymentId}/refunds/${refundId}`, refundSchema),
  refunds: (environment: RazorpayEnvironment, paymentId: string, skip: number) =>
    request(environment, `/payments/${paymentId}/refunds?count=100&skip=${skip}`, collection(refundSchema)),
  createRefund: (environment: RazorpayEnvironment, paymentId: string, id: string, amount: number) =>
    request(environment, `/payments/${paymentId}/refund`, refundSchema, { amount, receipt: id, speed: 'normal' }, id),
};
