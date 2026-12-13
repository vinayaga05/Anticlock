import { boolean, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { ShopQuoteReplyRequest } from '@anticlock/contracts';
import { mediaAssets, mobileUsers, orders, productCategories, products, providers } from './schema.js';

export const shopQuoteEnquiries = pgTable('shop_quote_enquiries', {
  id: uuid('id').primaryKey().defaultRandom(),
  buyerUserId: uuid('buyer_user_id').notNull().references(() => mobileUsers.id, { onDelete: 'cascade' }),
  clientRequestId: uuid('client_request_id').notNull(),
  requestHash: text('request_hash').notNull(),
  categoryId: uuid('category_id').notNull().references(() => productCategories.id, { onDelete: 'cascade' }),
  description: text('description').notNull(),
  locality: text('locality').notNull(),
  budgetPaise: integer('budget_paise'),
  photoId: uuid('photo_id').references(() => mediaAssets.id, { onDelete: 'set null' }),
  selectedBusinessId: uuid('selected_business_id').references(() => providers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export const shopQuoteRecipients = pgTable('shop_quote_recipients', {
  id: uuid('id').primaryKey().defaultRandom(),
  enquiryId: uuid('enquiry_id').notNull().references(() => shopQuoteEnquiries.id, { onDelete: 'cascade' }),
  businessId: uuid('business_id').notNull().references(() => providers.id, { onDelete: 'cascade' }),
  ownerUserId: uuid('owner_user_id').notNull().references(() => mobileUsers.id, { onDelete: 'cascade' }),
  businessName: text('business_name').notNull(),
  replyId: uuid('reply_id'),
  replyPricePaise: integer('reply_price_paise'),
  replyAvailability: text('reply_availability').$type<ShopQuoteReplyRequest['availability']>(),
  replyFulfillment: text('reply_fulfillment').$type<ShopQuoteReplyRequest['fulfillment']>(),
  replyExpiresAt: timestamp('reply_expires_at', { withTimezone: true }),
  replyProductId: uuid('reply_product_id').references(() => products.id, { onDelete: 'set null' }),
  replyFirstAt: timestamp('reply_first_at', { withTimezone: true }),
});

export const shopQuoteMerchantSettings = pgTable('shop_quote_merchant_settings', {
  businessId: uuid('business_id').primaryKey().references(() => providers.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const shopQuoteOrders = pgTable('shop_quote_orders', {
  orderId: uuid('order_id').primaryKey().references(() => orders.id, { onDelete: 'cascade' }),
  recipientId: uuid('recipient_id').references(() => shopQuoteRecipients.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
