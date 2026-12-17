import { and, eq, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { db } from '../db/client.js';
import { orders, productCategories, products, providers } from '../db/schema.js';
import { shopQuoteEnquiries, shopQuoteOrders, shopQuoteRecipients } from '../db/shopQuoteSchema.js';
import type { CommerceTransaction } from '../influencer/commerce-referrals.js';
import { ApiError } from '../lib/httpError.js';
import { unblockedBusiness } from '../provider/businessProfileAccess.js';

export const quoteCity = sql<string | null>`${providers.publicProfile} #>> '{common,location,city}'`;
export const quoteArea = sql<string | null>`${providers.publicProfile} #>> '{common,location,area}'`;

export function quoteMerchantAvailable() {
  return and(
    eq(providers.status, 'active'),
    eq(providers.businessType, 'ECOMMERCE_SELLER'),
    eq(providers.listingReviewStatus, 'approved'),
    eq(providers.providerKind, 'business'),
    eq(providers.isPrivate, false),
    sql`EXISTS (SELECT 1 FROM mobile_users owner WHERE owner.id = ${providers.mobileUserId} AND owner.is_active)`,
    sql`(${providers.sourceApplicationId} IS NULL OR EXISTS (
      SELECT 1 FROM provider_applications a WHERE a.id = ${providers.sourceApplicationId}
        AND a.mobile_user_id = ${providers.mobileUserId} AND a.status = 'approved' AND a.publication_visibility = 'public'
    ))`,
    sql`NOT EXISTS (SELECT 1 FROM shop_quote_merchant_settings s WHERE s.business_id = ${providers.id} AND NOT s.enabled)`,
  );
}

export function unblockedQuoteBuyer(buyer: string | SQL) {
  return unblockedBusiness(sql`${providers.id}`, sql`${providers.mobileUserId}`, buyer, { id: buyer, type: 'personal' });
}

export function isQuoteRecipientAccessible() {
  return and(
    eq(shopQuoteRecipients.ownerUserId, providers.mobileUserId),
    quoteMerchantAvailable(),
    unblockedQuoteBuyer(sql`${shopQuoteEnquiries.buyerUserId}`),
    sql`EXISTS (SELECT 1 FROM mobile_users buyer WHERE buyer.id = ${shopQuoteEnquiries.buyerUserId} AND buyer.is_active)`,
  );
}

export function quoteProductVisible() {
  return and(
    eq(products.status, 'published'), eq(products.reviewStatus, 'approved'),
    eq(products.requestedVisibility, 'public'), eq(productCategories.status, 'published'),
  );
}

export function shippableQuoteProduct() {
  return and(
    quoteProductVisible(), eq(products.fulfillmentType, 'physical'),
    sql`(jsonb_typeof(${products.metadata}->'deliveryMethods') IS DISTINCT FROM 'array' OR (${products.metadata}->'deliveryMethods') ? 'shipping')`,
  );
}

export async function hasSelectedQuoteConversation(buyer: string, business: string) {
  const [row] = await db.select({ id: shopQuoteRecipients.id }).from(shopQuoteRecipients)
    .innerJoin(shopQuoteEnquiries, eq(shopQuoteEnquiries.id, shopQuoteRecipients.enquiryId))
    .innerJoin(providers, eq(providers.id, shopQuoteRecipients.businessId))
    .where(and(
      eq(shopQuoteEnquiries.buyerUserId, buyer), eq(shopQuoteEnquiries.selectedBusinessId, business),
      eq(shopQuoteRecipients.businessId, business), ne(shopQuoteRecipients.replyAvailability, 'unavailable'),
      isQuoteRecipientAccessible(),
    )).limit(1);
  return Boolean(row);
}

export async function reserveQuotePrice(
  tx: CommerceTransaction, buyerId: string, recipientId: string, productId: string, expectedPrice: number,
) {
  const [selected] = await tx.select({ businessId: shopQuoteRecipients.businessId }).from(shopQuoteRecipients)
    .innerJoin(shopQuoteEnquiries, eq(shopQuoteEnquiries.id, shopQuoteRecipients.enquiryId))
    .where(and(eq(shopQuoteRecipients.id, recipientId), eq(shopQuoteEnquiries.buyerUserId, buyerId)))
    .for('update', { of: shopQuoteEnquiries });
  if (selected) await tx.select({ id: providers.id }).from(providers).where(eq(providers.id, selected.businessId)).for('share');
  const [quote] = await tx.select({ price: shopQuoteRecipients.replyPricePaise, expiresAt: shopQuoteRecipients.replyExpiresAt })
    .from(shopQuoteRecipients)
    .innerJoin(shopQuoteEnquiries, eq(shopQuoteEnquiries.id, shopQuoteRecipients.enquiryId))
    .innerJoin(providers, eq(providers.id, shopQuoteRecipients.businessId))
    .innerJoin(products, eq(products.id, shopQuoteRecipients.replyProductId))
    .innerJoin(productCategories, eq(productCategories.id, products.categoryId))
    .where(and(
      eq(shopQuoteRecipients.id, recipientId), eq(shopQuoteEnquiries.buyerUserId, buyerId),
      eq(shopQuoteEnquiries.selectedBusinessId, providers.id), eq(products.id, productId),
      eq(products.authorProviderId, providers.id), eq(products.categoryId, shopQuoteEnquiries.categoryId),
      eq(shopQuoteRecipients.replyAvailability, 'in_stock'), eq(shopQuoteRecipients.replyFulfillment, 'delivery'),
      isQuoteRecipientAccessible(), shippableQuoteProduct(),
    ));
  if (!quote || quote.price !== expectedPrice || !quote.expiresAt || quote.expiresAt <= new Date()) {
    throw new ApiError(409, 'quote_checkout_unavailable', 'Review the quote before starting checkout. The price or availability may have changed.');
  }
  const [activeOrder] = await tx.select({ id: orders.id }).from(shopQuoteOrders)
    .innerJoin(orders, eq(orders.id, shopQuoteOrders.orderId))
    .where(and(eq(shopQuoteOrders.recipientId, recipientId), or(
      eq(orders.paymentStatus, 'paid'), inArray(orders.status, ['confirmed', 'processing', 'shipped', 'delivered']),
      and(eq(orders.status, 'awaiting_payment'), sql`${orders.paymentHoldUntil} IS NOT NULL`),
    ))).limit(1);
  if (activeOrder) throw new ApiError(409, 'quote_checkout_in_progress', 'This quote already has an order or pending checkout.');
  return quote.price;
}

export async function canFulfillQuoteOrder(tx: CommerceTransaction, orderId: string) {
  const [record] = await tx.select({ recipientId: shopQuoteOrders.recipientId, businessId: shopQuoteRecipients.businessId }).from(shopQuoteOrders)
    .leftJoin(shopQuoteRecipients, eq(shopQuoteRecipients.id, shopQuoteOrders.recipientId))
    .where(eq(shopQuoteOrders.orderId, orderId));
  if (!record) return true;
  if (!record.recipientId || !record.businessId) return false;
  await tx.select({ id: providers.id }).from(providers).where(eq(providers.id, record.businessId)).for('share');
  const [recipient] = await tx.select({ id: shopQuoteRecipients.id }).from(shopQuoteRecipients)
    .innerJoin(shopQuoteEnquiries, eq(shopQuoteEnquiries.id, shopQuoteRecipients.enquiryId))
    .innerJoin(providers, eq(providers.id, shopQuoteRecipients.businessId))
    .innerJoin(products, eq(products.id, shopQuoteRecipients.replyProductId))
    .innerJoin(productCategories, eq(productCategories.id, products.categoryId))
    .where(and(eq(shopQuoteRecipients.id, record.recipientId), eq(shopQuoteEnquiries.selectedBusinessId, providers.id),
      eq(products.authorProviderId, providers.id), eq(products.categoryId, shopQuoteEnquiries.categoryId),
      isQuoteRecipientAccessible(), shippableQuoteProduct())).limit(1);
  return Boolean(recipient);
}
