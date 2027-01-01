import { integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { RazorpayEnvironment } from './paymentConfig.js';

const date = (name: string) => timestamp(name, { withTimezone: true });

export const businessPublicationFee = pgTable('business_publication_fee', {
  id: text('id').primaryKey(),
  amountPaise: integer('amount_paise').notNull(),
  appleProductId: text('apple_product_id'),
  googleProductId: text('google_product_id'),
  updatedAt: date('updated_at').defaultNow().notNull(),
});

export const checkouts = pgTable('razorpay_checkouts', {
  id: uuid('id').primaryKey(),
  customerId: uuid('customer_id').notNull(),
  environment: text('environment').$type<RazorpayEnvironment>().notNull(),
  kind: text('kind').$type<'booking' | 'shop' | 'business_publication'>().notNull(),
  businessPlanId: text('business_plan_id').$type<import('@anticlock/contracts').BusinessPlanId>(),
  purchaseId: uuid('purchase_id').notNull(),
  purchaseKey: text('purchase_key').notNull(),
  receipt: text('receipt').notNull(),
  orderId: text('order_id'),
  amountPaise: integer('amount_paise').notNull(),
  subtotalPaise: integer('subtotal_paise').notNull(),
  discountPaise: integer('discount_paise').notNull(),
  feesPaise: integer('fees_paise').notNull(),
  taxPaise: integer('tax_paise').notNull(),
  status: text('status').$type<'creating' | 'pending' | 'expired' | 'captured' | 'free'>().notNull(),
  fulfillment: text('fulfillment').$type<'pending' | 'fulfilled' | 'refund_review'>().notNull().default('pending'),
  captureId: text('capture_id'),
  issue: text('issue'),
  expiresAt: date('expires_at').notNull(),
  createdAt: date('created_at').defaultNow().notNull(),
  nextCheckAt: date('next_check_at').defaultNow().notNull(),
  failures: integer('failures').default(0).notNull(),
});
export type Checkout = typeof checkouts.$inferSelect;

export const checkoutKeys = pgTable('razorpay_checkout_keys', {
  customerId: uuid('customer_id').notNull(),
  idempotencyKey: uuid('idempotency_key').notNull(),
  requestHash: text('request_hash').notNull(),
  checkoutId: uuid('checkout_id').notNull(),
}, t => [primaryKey({ columns: [t.customerId, t.idempotencyKey] })]);

export const attempts = pgTable('razorpay_attempts', {
  environment: text('environment').$type<RazorpayEnvironment>().notNull(),
  paymentId: text('payment_id').notNull(),
  checkoutId: uuid('checkout_id').notNull(),
  amountPaise: integer('amount_paise').notNull(),
  status: text('status').notNull(),
  capturedAt: date('captured_at'),
  disposition: text('disposition').$type<'fulfilled' | 'refund_review'>(),
  updatedAt: date('updated_at').defaultNow().notNull(),
}, t => [primaryKey({ columns: [t.environment, t.paymentId] })]);
export type PaymentAttempt = typeof attempts.$inferSelect;

export const refunds = pgTable('razorpay_refunds', {
  id: uuid('id').primaryKey(),
  environment: text('environment').$type<RazorpayEnvironment>().notNull(),
  paymentId: text('payment_id').notNull(),
  providerId: text('provider_id'),
  actorId: uuid('actor_id'),
  amountPaise: integer('amount_paise').notNull(),
  reason: text('reason').notNull(),
  status: text('status').$type<'requested' | 'pending' | 'processed' | 'failed'>().notNull(),
  createdAt: date('created_at').defaultNow().notNull(),
  updatedAt: date('updated_at').defaultNow().notNull(),
  nextCheckAt: date('next_check_at').defaultNow().notNull(),
  failures: integer('failures').default(0).notNull(),
});
export type Refund = typeof refunds.$inferSelect;

export const inbox = pgTable('razorpay_inbox', {
  environment: text('environment').$type<RazorpayEnvironment>().notNull(),
  eventId: text('event_id').notNull(),
  event: text('event').notNull(),
  orderId: text('order_id'),
  paymentId: text('payment_id'),
  refundId: text('refund_id'),
  createdAt: date('created_at').defaultNow().notNull(),
  processedAt: date('processed_at'),
  nextCheckAt: date('next_check_at').defaultNow().notNull(),
  failures: integer('failures').default(0).notNull(),
}, t => [primaryKey({ columns: [t.environment, t.eventId] })]);

export const receiptOutbox = pgTable('razorpay_receipt_outbox', {
  checkoutId: uuid('checkout_id').primaryKey(),
  sentAt: date('sent_at'),
  nextCheckAt: date('next_check_at').defaultNow().notNull(),
  failures: integer('failures').default(0).notNull(),
});
