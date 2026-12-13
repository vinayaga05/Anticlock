import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import type { CreateShopQuoteEnquiry, ShopQuoteAdminEnquiry, ShopQuoteEnquiry, ShopQuoteMerchant, ShopQuoteMerchantQuery, ShopQuoteRecipient, ShopQuoteReplyRequest, ShopQuoteSelection } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { auditLogs, mediaAssets, mobileUsers, productCategories, products, providers } from '../db/schema.js';
import { shopQuoteEnquiries, shopQuoteMerchantSettings, shopQuoteRecipients } from '../db/shopQuoteSchema.js';
import { ApiError } from '../lib/httpError.js';
import { notificationService } from '../notifications/NotificationService.js';
import { isQuoteRecipientAccessible, quoteArea, quoteCity, quoteMerchantAvailable, quoteProductVisible, shippableQuoteProduct, unblockedQuoteBuyer } from './shopQuoteAccess.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Enquiry = typeof shopQuoteEnquiries.$inferSelect;
type Recipient = typeof shopQuoteRecipients.$inferSelect;
const enquiryLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const maxPhotoBytes = 5 * 1024 * 1024;

function unavailable() {
  return new ApiError(404, 'quote_enquiry_unavailable', 'This enquiry is unavailable.');
}

async function requireAccount(userId: string) {
  const [account] = await db.select({ id: mobileUsers.id }).from(mobileUsers)
    .where(and(eq(mobileUsers.id, userId), eq(mobileUsers.isActive, true))).limit(1);
  if (!account) throw new ApiError(403, 'mobile_account_required', 'Sign in to use local quotes.');
}

function eligibleMerchantQuery(
  executor: typeof db | Transaction,
  buyerId: string,
  query: ShopQuoteMerchantQuery,
  ids?: string[],
) {
  return executor.select({
    businessId: providers.id, ownerUserId: providers.mobileUserId,
    name: providers.name, city: quoteCity, area: quoteArea,
  }).from(providers).where(and(
    quoteMerchantAvailable(), ne(providers.mobileUserId, buyerId), unblockedQuoteBuyer(buyerId),
    sql`(${providers.publicProfile} #>> '{common,availability,temporarilyUnavailable}') IS DISTINCT FROM 'true'`,
    sql`(
      lower(trim(${quoteCity})) = lower(${query.locality}) OR lower(trim(${quoteArea})) = lower(${query.locality})
      OR lower(concat_ws(', ', nullif(trim(${quoteArea}), ''), nullif(trim(${quoteCity}), ''))) = lower(${query.locality})
    )`,
    sql`EXISTS (
      SELECT 1 FROM products
      JOIN product_categories ON product_categories.id = products.category_id
      WHERE products.author_provider_id = ${providers.id}
      AND products.category_id = ${query.categoryId} AND ${quoteProductVisible()}
    )`,
    ids ? inArray(providers.id, ids) : undefined,
  ));
}

async function recipientViews(enquiries: Enquiry[], merchant?: { businessId: string; userId: string }) {
  if (!enquiries.length) return new Map<string, ShopQuoteRecipient[]>();
  const rows = await db.select({
    recipient: shopQuoteRecipients,
    availableProduct: sql<boolean>`coalesce(${products.inventory} > 0 AND ${shippableQuoteProduct()}
      AND ${products.authorProviderId} = ${providers.id} AND ${products.categoryId} = ${shopQuoteEnquiries.categoryId}
      AND NOT EXISTS (SELECT 1 FROM shop_quote_orders qo JOIN orders o ON o.id = qo.order_id
        WHERE qo.recipient_id = ${shopQuoteRecipients.id} AND o.payment_status = 'paid'), false)`,
  }).from(shopQuoteRecipients)
    .innerJoin(shopQuoteEnquiries, eq(shopQuoteEnquiries.id, shopQuoteRecipients.enquiryId))
    .innerJoin(providers, eq(providers.id, shopQuoteRecipients.businessId))
    .leftJoin(products, eq(products.id, shopQuoteRecipients.replyProductId))
    .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
    .where(and(inArray(shopQuoteEnquiries.id, enquiries.map(enquiry => enquiry.id)), isQuoteRecipientAccessible(),
      merchant ? and(eq(shopQuoteRecipients.businessId, merchant.businessId), eq(shopQuoteRecipients.ownerUserId, merchant.userId)) : undefined))
    .orderBy(asc(shopQuoteRecipients.businessName), asc(shopQuoteRecipients.id));
  const result = new Map<string, ShopQuoteRecipient[]>();
  for (const { recipient: row, availableProduct } of rows) {
    const reply = replyView(row);
    const view: ShopQuoteRecipient = {
      id: row.id, businessId: row.businessId, name: row.businessName, reply,
      checkoutEligible: !merchant && Boolean(availableProduct && reply?.availability === 'in_stock' &&
        reply.fulfillment === 'delivery' && new Date(reply.expiresAt) > new Date()),
    };
    const prior = result.get(row.enquiryId) ?? [];
    prior.push(view);
    result.set(row.enquiryId, prior);
  }
  return result;
}

function replyView(row: Recipient): ShopQuoteRecipient['reply'] {
  if (!row.replyId || !row.replyPricePaise || !row.replyAvailability || !row.replyFulfillment || !row.replyExpiresAt) return null;
  return {
    id: row.replyId, pricePaise: row.replyPricePaise, availability: row.replyAvailability,
    fulfillment: row.replyFulfillment, expiresAt: row.replyExpiresAt.toISOString(), productId: row.replyProductId,
  };
}

function enquiryView(row: Enquiry, recipients: ShopQuoteRecipient[], merchantBusinessId?: string): ShopQuoteEnquiry {
  const apiUrl = (process.env.API_PUBLIC_URL ?? `http://localhost:${process.env.API_PORT ?? 4000}`).replace(/\/$/, '');
  const photoPath = merchantBusinessId ? `/merchant/${merchantBusinessId}/${row.id}/photo` : `/${row.id}/photo`;
  return {
    id: row.id, categoryId: row.categoryId, description: row.description, locality: row.locality, budgetPaise: row.budgetPaise,
    expiresAt: row.expiresAt.toISOString(), createdAt: row.createdAt.toISOString(), recipients,
    acceptingReplies: !row.selectedBusinessId && row.expiresAt > new Date(),
    photoUrl: row.photoId ? `${apiUrl}/v1/shop/quotes${photoPath}` : null,
    selectedBusinessId: merchantBusinessId && row.selectedBusinessId !== merchantBusinessId ? null : row.selectedBusinessId,
  };
}

function readyPrivatePhoto(photoId: string, buyerId: string) {
  return and(eq(mediaAssets.id, photoId), eq(mediaAssets.kind, 'image'), eq(mediaAssets.accessLevel, 'private'),
    eq(mediaAssets.bucket, 'private-documents'), inArray(mediaAssets.storageProvider, ['local', 'r2']),
    eq(mediaAssets.processingStatus, 'ready'), inArray(mediaAssets.moderationStatus, ['not_required', 'approved']),
    isNull(mediaAssets.archivedAt), isNull(mediaAssets.deletedAt), gt(mediaAssets.byteSize, 0), lte(mediaAssets.byteSize, maxPhotoBytes),
    sql`starts_with(${mediaAssets.storageKey}, ${`private/content-${buyerId}/`})`);
}

function buyerEnquiries(buyerId: string, id?: string) {
  return db.select().from(shopQuoteEnquiries).where(and(eq(shopQuoteEnquiries.buyerUserId, buyerId),
    id ? eq(shopQuoteEnquiries.id, id) : undefined)).orderBy(desc(shopQuoteEnquiries.createdAt)).limit(id ? 1 : 50);
}

async function merchantEnquiries(userId: string, businessId: string, id?: string) {
  await requireAccount(userId);
  const [business] = await db.select({ id: providers.id }).from(providers)
    .where(and(eq(providers.id, businessId), eq(providers.mobileUserId, userId), quoteMerchantAvailable())).limit(1);
  if (!business) throw unavailable();
  return db.select({ enquiry: shopQuoteEnquiries }).from(shopQuoteEnquiries)
    .innerJoin(shopQuoteRecipients, eq(shopQuoteEnquiries.id, shopQuoteRecipients.enquiryId))
    .innerJoin(providers, eq(providers.id, shopQuoteRecipients.businessId))
    .where(and(eq(shopQuoteRecipients.businessId, businessId), eq(shopQuoteRecipients.ownerUserId, userId),
      isQuoteRecipientAccessible(), id ? eq(shopQuoteEnquiries.id, id) : undefined))
    .orderBy(desc(shopQuoteEnquiries.createdAt)).limit(id ? 1 : 50);
}

async function lockBuyerEnquiry(tx: Transaction, buyerId: string, enquiryId: string) {
  const [enquiry] = await tx.select().from(shopQuoteEnquiries)
    .where(and(eq(shopQuoteEnquiries.id, enquiryId), eq(shopQuoteEnquiries.buyerUserId, buyerId))).for('update');
  if (!enquiry) throw unavailable();
  return enquiry;
}

async function findRecipient(
  executor: typeof db | Transaction,
  enquiryId: string, businessId: string, ownerId?: string,
) {
  const [row] = await executor.select({ recipient: shopQuoteRecipients, enquiry: shopQuoteEnquiries }).from(shopQuoteRecipients)
    .innerJoin(shopQuoteEnquiries, eq(shopQuoteEnquiries.id, shopQuoteRecipients.enquiryId))
    .innerJoin(providers, eq(providers.id, shopQuoteRecipients.businessId))
    .where(and(eq(shopQuoteRecipients.enquiryId, enquiryId), eq(shopQuoteRecipients.businessId, businessId),
      ownerId ? eq(shopQuoteRecipients.ownerUserId, ownerId) : undefined, isQuoteRecipientAccessible())).limit(1);
  if (!row) throw unavailable();
  return row;
}

async function quoteNotice(
  userId: string, eventKey: string, enquiryId: string, title: string, body: string, businessId?: string,
) {
  try {
    await notificationService.notifyUser(userId, {
      type: 'status_update', title, body, idempotencyKey: eventKey,
      data: { kind: 'shop_quote', enquiryId, ...(businessId ? { businessId } : {}) },
    });
  } catch (error) {
    console.error('[shop-quotes] Unable to deliver enquiry notification', { enquiryId, code: (error as { code?: unknown }).code });
  }
}

export const shopQuoteService = {
  async merchants(buyerId: string, query: ShopQuoteMerchantQuery): Promise<ShopQuoteMerchant[]> {
    await requireAccount(buyerId);
    const rows = await eligibleMerchantQuery(db, buyerId, query)
      .orderBy(asc(providers.name), asc(providers.id)).limit(10);
    return rows.map(row => ({
      businessId: row.businessId, name: row.name, locality: [...new Set([row.area?.trim(), row.city?.trim()].filter(Boolean))].join(', '),
    }));
  },

  async create(buyerId: string, input: CreateShopQuoteEnquiry) {
    await requireAccount(buyerId);
    const hash = createHash('sha256').update(JSON.stringify({ ...input, businessIds: [...input.businessIds].sort() })).digest('hex');
    const { enquiry, recipients } = await db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`shop-quote:${buyerId}:${input.requestId}`}, 0))`);
      const [prior] = await tx.select().from(shopQuoteEnquiries).where(and(
        eq(shopQuoteEnquiries.buyerUserId, buyerId), eq(shopQuoteEnquiries.clientRequestId, input.requestId),
      ));
      if (prior) {
        if (prior.requestHash !== hash) throw new ApiError(409, 'quote_request_conflict', 'This request ID belongs to a different enquiry.');
        const recipients = await tx.select({ businessId: shopQuoteRecipients.businessId, ownerUserId: shopQuoteRecipients.ownerUserId })
          .from(shopQuoteRecipients).innerJoin(shopQuoteEnquiries, eq(shopQuoteEnquiries.id, shopQuoteRecipients.enquiryId))
          .innerJoin(providers, eq(providers.id, shopQuoteRecipients.businessId))
          .where(and(eq(shopQuoteRecipients.enquiryId, prior.id), isQuoteRecipientAccessible()));
        return { enquiry: prior, recipients };
      }
      await tx.select({ id: providers.id }).from(providers).where(inArray(providers.id, input.businessIds))
        .orderBy(asc(providers.id)).for('share');
      const merchants = await eligibleMerchantQuery(tx, buyerId, input, input.businessIds);
      if (merchants.length !== input.businessIds.length) {
        throw new ApiError(409, 'quote_recipients_changed', 'A selected shop is no longer eligible. Refresh the nearby shops and choose again.');
      }
      if (input.photoId) {
        const [photo] = await tx.select({ id: mediaAssets.id }).from(mediaAssets).where(readyPrivatePhoto(input.photoId, buyerId)).limit(1);
        if (!photo) throw new ApiError(400, 'quote_photo_unavailable', 'Choose your own ready private photo up to 5 MB.');
      }
      const [enquiry] = await tx.insert(shopQuoteEnquiries).values({
        buyerUserId: buyerId, clientRequestId: input.requestId, requestHash: hash, categoryId: input.categoryId,
        description: input.description, locality: input.locality, budgetPaise: input.budgetPaise, photoId: input.photoId,
        expiresAt: new Date(Date.now() + enquiryLifetimeMs),
      }).returning();
      await tx.insert(shopQuoteRecipients).values(merchants.map(merchant => ({
        enquiryId: enquiry!.id, businessId: merchant.businessId,
        ownerUserId: merchant.ownerUserId, businessName: merchant.name,
      })));
      return { enquiry: enquiry!, recipients: merchants };
    });
    await Promise.all(recipients.map(recipient => quoteNotice(recipient.ownerUserId,
      `shop-quote:${enquiry.id}:${recipient.businessId}`, enquiry.id, 'New local enquiry',
      'A customer asked your shop for a quote.', recipient.businessId)));
    const views = await recipientViews([enquiry]);
    return enquiryView(enquiry, views.get(enquiry.id) ?? []);
  },

  async list(buyerId: string, id?: string) {
    await requireAccount(buyerId);
    const rows = await buyerEnquiries(buyerId, id);
    if (id && !rows.length) throw unavailable();
    const views = await recipientViews(rows);
    return rows.map(row => enquiryView(row, views.get(row.id) ?? []));
  },

  async merchantList(userId: string, businessId: string, id?: string) {
    const rows = (await merchantEnquiries(userId, businessId, id)).map(row => row.enquiry);
    if (id && !rows.length) throw unavailable();
    const views = await recipientViews(rows, { businessId, userId });
    return rows.flatMap(row => {
      const scoped = views.get(row.id);
      return scoped?.length ? [enquiryView(row, scoped, businessId)] : [];
    });
  },

  async reply(userId: string, businessId: string, enquiryId: string, input: ShopQuoteReplyRequest) {
    await requireAccount(userId);
    const result = await db.transaction(async tx => {
      const [enquiry] = await tx.select().from(shopQuoteEnquiries)
        .where(eq(shopQuoteEnquiries.id, enquiryId)).for('update');
      if (!enquiry) throw unavailable();
      await tx.select({ id: providers.id }).from(providers).where(eq(providers.id, businessId)).for('share');
      const { recipient } = await findRecipient(tx, enquiryId, businessId, userId);
      const expiry = new Date(input.expiresAt);
      const current = replyView(recipient);
      if (current && current.pricePaise === input.pricePaise && current.availability === input.availability &&
          current.fulfillment === input.fulfillment && current.productId === (input.productId ?? null) &&
          current.expiresAt === expiry.toISOString()) return { enquiry, replyId: current.id };
      if (enquiry.selectedBusinessId || enquiry.expiresAt <= new Date()) {
        throw new ApiError(409, 'quote_closed', 'This enquiry has closed.');
      }
      if (expiry <= new Date() || expiry > enquiry.expiresAt) {
        throw new ApiError(400, 'quote_reply_expiry', 'Choose a future expiry within the enquiry window.');
      }
      if (input.productId) {
        const [product] = await tx.select({ id: products.id }).from(products)
          .innerJoin(productCategories, eq(productCategories.id, products.categoryId))
          .where(and(eq(products.id, input.productId), eq(products.authorProviderId, businessId),
            eq(products.categoryId, enquiry.categoryId), quoteProductVisible())).limit(1);
        if (!product) throw new ApiError(400, 'quote_product_unavailable', 'Choose an approved product from your shop in this category.');
      }
      const replyId = randomUUID();
      await tx.update(shopQuoteRecipients).set({
        replyId, replyPricePaise: input.pricePaise, replyAvailability: input.availability, replyFulfillment: input.fulfillment,
        replyExpiresAt: expiry, replyProductId: input.productId ?? null,
        replyFirstAt: sql`coalesce(${shopQuoteRecipients.replyFirstAt}, now())`,
      }).where(eq(shopQuoteRecipients.id, recipient.id));
      return { enquiry, replyId };
    });
    await quoteNotice(result.enquiry.buyerUserId, `shop-quote-reply:${result.replyId}`, enquiryId,
      'Local quote reply', 'A shop replied to your local enquiry.');
    const [view] = await this.merchantList(userId, businessId, enquiryId);
    if (!view) throw unavailable();
    return view;
  },

  async select(buyerId: string, enquiryId: string, input: ShopQuoteSelection) {
    await requireAccount(buyerId);
    const result = await db.transaction(async tx => {
      const enquiry = await lockBuyerEnquiry(tx, buyerId, enquiryId);
      await tx.select({ id: providers.id }).from(providers).where(eq(providers.id, input.businessId)).for('share');
      const { recipient } = await findRecipient(tx, enquiryId, input.businessId);
      if (enquiry.selectedBusinessId === input.businessId && recipient.replyId === input.replyId) return recipient;
      if (enquiry.selectedBusinessId || enquiry.expiresAt <= new Date()) {
        throw new ApiError(409, 'quote_closed', 'This enquiry has closed.');
      }
      if (recipient.replyId !== input.replyId || !recipient.replyExpiresAt || recipient.replyExpiresAt <= new Date() ||
          recipient.replyAvailability === 'unavailable') {
        throw new ApiError(409, 'quote_reply_unavailable', 'This reply changed or expired. Refresh to review the latest replies.');
      }
      await tx.update(shopQuoteEnquiries).set({ selectedBusinessId: input.businessId })
        .where(eq(shopQuoteEnquiries.id, enquiryId));
      return recipient;
    });
    await quoteNotice(result.ownerUserId, `shop-quote-selected:${result.id}`, enquiryId,
      'Your quote was selected', 'A customer selected your quote in Knock.', result.businessId);
    const [view] = await this.list(buyerId, enquiryId);
    if (!view) throw unavailable();
    return view;
  },

  async selectedBuyer(buyerId: string, enquiryId: string, businessId: string) {
    await requireAccount(buyerId);
    const [enquiry] = await buyerEnquiries(buyerId, enquiryId);
    if (!enquiry || enquiry.selectedBusinessId !== businessId) throw unavailable();
    await findRecipient(db, enquiryId, businessId);
  },

  async photo(userId: string, enquiryId: string, businessId?: string) {
    await requireAccount(userId);
    const enquiry = businessId ? (await findRecipient(db, enquiryId, businessId, userId)).enquiry
      : (await buyerEnquiries(userId, enquiryId))[0];
    if (!enquiry?.photoId) throw unavailable();
    const [asset] = await db.select({ key: mediaAssets.storageKey }).from(mediaAssets)
      .where(readyPrivatePhoto(enquiry.photoId, enquiry.buyerUserId)).limit(1);
    if (!asset) throw unavailable();
    return asset;
  },

  async adminList(): Promise<ShopQuoteAdminEnquiry[]> {
    const rows = await db.select().from(shopQuoteEnquiries).orderBy(desc(shopQuoteEnquiries.createdAt)).limit(50);
    if (!rows.length) return [];
    const recipients = await db.select({
      enquiryId: shopQuoteRecipients.enquiryId, businessId: shopQuoteRecipients.businessId,
      name: shopQuoteRecipients.businessName, replied: sql<boolean>`${shopQuoteRecipients.replyId} IS NOT NULL`,
      firstAt: shopQuoteRecipients.replyFirstAt,
      enabled: sql<boolean>`coalesce(${shopQuoteMerchantSettings.enabled}, true)`,
    }).from(shopQuoteRecipients)
      .leftJoin(shopQuoteMerchantSettings, eq(shopQuoteMerchantSettings.businessId, shopQuoteRecipients.businessId))
      .where(inArray(shopQuoteRecipients.enquiryId, rows.map(row => row.id)));
    return rows.map(row => {
      const recipientsForEnquiry = recipients.filter(recipient => recipient.enquiryId === row.id);
      const firstReplyAt = recipientsForEnquiry.flatMap(recipient => recipient.firstAt ? [recipient.firstAt.toISOString()] : []).sort()[0] ?? null;
      return {
        id: row.id, categoryId: row.categoryId, locality: row.locality, createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(), selectedBusinessId: row.selectedBusinessId,
        recipientCount: recipientsForEnquiry.length, replyCount: recipientsForEnquiry.filter(recipient => recipient.replied).length,
        firstReplyAt,
        merchants: recipientsForEnquiry.map(({ businessId, name, enabled }) => ({ businessId, name, enabled })),
      };
    });
  },

  async setMerchantEnabled(adminId: string, businessId: string, enabled: boolean) {
    return db.transaction(async tx => {
      const [business] = await tx.select({ id: providers.id }).from(providers).where(eq(providers.id, businessId)).for('update');
      if (!business) throw new ApiError(404, 'not_found', 'Shop not found.');
      const [previous] = await tx.select({ enabled: shopQuoteMerchantSettings.enabled }).from(shopQuoteMerchantSettings)
        .where(eq(shopQuoteMerchantSettings.businessId, businessId));
      if ((previous?.enabled ?? true) !== enabled) {
        await tx.insert(shopQuoteMerchantSettings).values({ businessId, enabled }).onConflictDoUpdate({
          target: shopQuoteMerchantSettings.businessId, set: { enabled, updatedAt: new Date() },
        });
        await tx.insert(auditLogs).values({
          actorId: adminId, action: 'shop.quote_merchant_access_updated', entityType: 'provider', entityId: businessId, metadata: { enabled },
        });
      }
      return { businessId, enabled };
    });
  },
};
