import { and, asc, desc, eq, gte, inArray, lt, lte, ne, sql } from 'drizzle-orm';
import type {
  Order,
  OrderAdminListItem,
  OrderStatus,
  CreateOrderRequest,
  UpdateOrderRequest,
  OrderItem,
} from '@anticlock/contracts';
import { db } from '../db/client.js';
import { orders, mobileUsers, products, providers } from '../db/schema.js';
import { productService } from './ProductService.js';
import { parseCursorDate } from '../lib/cursor.js';
import { ApiError } from '../lib/httpError.js';
import { digest } from '../influencer/commerce-policy.js';
import { snapshotOrderAttribution, type CommerceTransaction } from '../influencer/commerce-referrals.js';
import { hasOrderAttribution, publishCommerceNotices, reverseCancelledOrder, recordVerifiedShopCapture } from '../influencer/commerce-ledger.js';
import { checkouts } from '../payments/paymentSchema.js';
import { hasAcceptedFollow, profilesAreBlocked } from '../social/ProfileFollowService.js';
import { shopQuoteOrders } from '../db/shopQuoteSchema.js';
import { canFulfillQuoteOrder, reserveQuotePrice } from './shopQuoteAccess.js';

const FREE_SHIPPING_THRESHOLD = 50000;
const FLAT_SHIPPING_RATE = 500;
const TAX_RATE = 0.18;

async function existingCheckout(
  executor: typeof db | CommerceTransaction,
  mobileUserId: string,
  idempotencyKey: string,
  requestHash: string,
) {
  const [existing] = await executor.execute<{ orderId: string; requestHash: string }>(sql`
    SELECT order_id AS "orderId", request_hash AS "requestHash"
    FROM shop_checkout_requests WHERE buyer_id = ${mobileUserId} AND idempotency_key = ${idempotencyKey}
  `);
  if (!existing) return undefined;
  if (existing.requestHash !== requestHash) {
    throw new ApiError(409, 'checkout_conflict', 'This checkout key was used for a different purchase');
  }
  const [existingOrder] = await executor.select().from(orders).where(eq(orders.id, existing.orderId));
  return existingOrder;
}

export class OrderService {
  async createOrder(
    mobileUserId: string,
    request: CreateOrderRequest,
    idempotencyKey?: string,
  ): Promise<Order> {
    const { referralTokens = [], items, ...checkout } = request;
    const cart = items.map(item => ({ ...item, productId: item.productId.toLowerCase() }));
    const requestHash = digest(JSON.stringify({ ...checkout, items: cart }, (_key, value: unknown) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
      return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)));
    }));
    if (idempotencyKey) {
      const existing = await existingCheckout(db, mobileUserId, idempotencyKey, requestHash);
      if (existing) return this.mapOrderRow(existing);
    }
    const productIds = [...new Set(cart.map(item => item.productId))];
    const imageResults = await Promise.allSettled(productIds.map(async productId => {
      const product = await productService.getProduct(productId);
      return [productId, product?.images[0]?.url] as const;
    }));
    const images = new Map(imageResults.flatMap(result => result.status === 'fulfilled' ? [result.value] : []));

    const row = await db.transaction(tx => this.reserveOrder(tx, mobileUserId, request, {
      images, legacyKey: idempotencyKey, requestHash,
    }));
    return this.mapOrderRow(row);
  }

  async reserveOrder(tx: CommerceTransaction, mobileUserId: string, request: CreateOrderRequest & {
    quoteRecipientId?: string;
    quotePricePaise?: number;
  }, options: {
    holdUntil?: Date;
    images?: Map<string, string | undefined>;
    legacyKey?: string;
    requestHash?: string;
  }) {
    const { holdUntil, images, legacyKey: idempotencyKey, requestHash = '' } = options;
    const { items, referralTokens = [], quoteRecipientId, quotePricePaise } = request;
    const cart = items.map(item => ({ ...item, productId: item.productId.toLowerCase() }));
    const productIds = [...new Set(cart.map(item => item.productId))];
    if (!holdUntil) {
      throw new ApiError(409, 'payment_required', 'Review and pay for this order through Checkout.');
    }
    if (idempotencyKey) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`shop-checkout:${mobileUserId}:${idempotencyKey}`}, 0))`);
      const existing = await existingCheckout(tx, mobileUserId, idempotencyKey, requestHash);
      if (existing) return existing;
    }
    let quotePrice: number | undefined;
    if (quoteRecipientId || quotePricePaise !== undefined) {
      const [quotedItem] = cart;
      if (!quoteRecipientId || quotePricePaise === undefined || !quotedItem || cart.length !== 1 || quotedItem.quantity !== 1) {
        throw new ApiError(400, 'invalid_quote_checkout', 'Checkout can contain only the selected quote item.');
      }
      quotePrice = await reserveQuotePrice(tx, mobileUserId, quoteRecipientId, quotedItem.productId, quotePricePaise);
    }
    // Lock the current catalog rows in a consistent order while preserving the cart line order.
    const catalog = await tx.select().from(products).where(inArray(products.id, productIds))
      .orderBy(asc(products.id)).for('update');
    const catalogById = new Map(catalog.map(product => [product.id, product]));
    const orderItems: OrderItem[] = [];
    let subtotal = 0;
    for (const cartItem of cart) {
      const product = catalogById.get(cartItem.productId);

      if (!product) {
        throw new ApiError(404, 'product_not_found', `Product ${cartItem.productId} not found`);
      }

      if (product.status !== 'published') {
        throw new ApiError(400, 'product_unavailable', `Product ${product.name} is not available`);
      }
      if (holdUntil && !isPhysicalProduct(product)) {
        throw new ApiError(400, 'payment_ineligible', 'Only approved physical products can be paid here. Separate other items from this cart.');
      }
      const sellerName = holdUntil ? await this.physicalSeller(tx, product, mobileUserId) : undefined;
      if (holdUntil && !sellerName) throw new ApiError(404, 'product_not_found', 'A product in this cart is unavailable.');

      if (product.inventory < cartItem.quantity) {
        throw new ApiError(409, 'insufficient_inventory', `Insufficient inventory for ${product.name}`);
      }

      await productService.decrementInventory(cartItem.productId, cartItem.quantity, tx);
      product.inventory -= cartItem.quantity;

      const unitPrice = quotePrice ?? product.price;
      const itemTotal = unitPrice * cartItem.quantity;
      subtotal += itemTotal;

      orderItems.push({
        productId: product.id,
        productName: product.name,
        productSlug: product.slug,
        quantity: cartItem.quantity,
        price: unitPrice,
        sellerName,
        imageUrl: images?.get(product.id),
      });
    }

    const shipping = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : FLAT_SHIPPING_RATE;
    const tax = Math.round(subtotal * TAX_RATE);
    const total = subtotal + shipping + tax;
    if (total > 2_147_483_647) throw new ApiError(400, 'order_total_limit', 'Order total exceeds the supported amount');
    const createdAt = new Date();
    const orderNumber = this.generateOrderNumber();

    const [row] = await tx
      .insert(orders)
      .values({
        orderNumber,
        mobileUserId,
        items: orderItems as unknown as Record<string, unknown>[],
        subtotal,
        shipping,
        tax,
        total,
        shippingAddress: request.shippingAddress as Record<string, unknown>,
        status: holdUntil ? 'awaiting_payment' : 'pending',
        paymentHoldUntil: holdUntil,
        paymentStatus: 'pending',
        metadata: request.metadata ?? null,
        createdAt,
        updatedAt: createdAt,
      })
      .returning();
    if (quoteRecipientId) await tx.insert(shopQuoteOrders).values({ orderId: row!.id, recipientId: quoteRecipientId });
    await snapshotOrderAttribution(tx, row!, orderItems, referralTokens);
    if (idempotencyKey) {
      await tx.execute(sql`
        INSERT INTO shop_checkout_requests (buyer_id, idempotency_key, request_hash, order_id)
        VALUES (${mobileUserId}, ${idempotencyKey}, ${requestHash}, ${row!.id})
      `);
    }
    return row!;
  }

  async finalizeHeldOrder(tx: CommerceTransaction, orderId: string, paymentReference: string) {
    const [row] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!row || row.status !== 'awaiting_payment') return false;
    if (!await canFulfillQuoteOrder(tx, orderId)) return false;
    const stock = await this.lockOrderProducts(tx, row);
    if (stock.some(item => !item.product || !isPhysicalProduct(item.product) || item.product.status !== 'published' ||
        (!row.paymentHoldUntil && item.product.inventory < item.quantity))) return false;
    for (const item of stock) {
      if (!await this.physicalSeller(tx, item.product!, row.mobileUserId)) return false;
    }
    if (!row.paymentHoldUntil) {
      for (const item of stock) await productService.decrementInventory(item.id, item.quantity, tx);
    }
    await recordVerifiedShopCapture(tx, row, paymentReference);
    return true;
  }

  async expireHeldOrder(tx: CommerceTransaction, orderId: string) {
    const [row] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (row?.status !== 'awaiting_payment' || !row.paymentHoldUntil) return;
    for (const item of await this.lockOrderProducts(tx, row)) {
      if (item.product) await tx.update(products).set({
        inventory: sql`${products.inventory} + ${item.quantity}`,
      }).where(eq(products.id, item.id));
    }
    await tx.update(orders).set({ paymentHoldUntil: null }).where(eq(orders.id, row.id));
  }

  private async lockOrderProducts(tx: CommerceTransaction, order: typeof orders.$inferSelect) {
    const quantities = new Map<string, number>();
    for (const item of order.items as unknown as OrderItem[]) {
      quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
    }
    const catalog = await tx.select().from(products).where(inArray(products.id, [...quantities.keys()]))
      .orderBy(asc(products.id)).for('update');
    return [...quantities].map(([id, quantity]) => ({ id, quantity, product: catalog.find(product => product.id === id) }));
  }

  private async physicalSeller(tx: CommerceTransaction, product: typeof products.$inferSelect, customerId: string) {
    const personalId = product.authorMobileUserId ?? product.ownerMobileUserId;
    const seller = product.authorProviderId ? { id: product.authorProviderId, type: 'business' as const }
      : personalId ? { id: personalId, type: 'personal' as const } : null;
    if (!seller) return product.requestedVisibility === 'public' ? 'Knock Shop' : undefined;
    const buyer = { id: customerId, type: 'personal' as const };
    if (product.ownerMobileUserId !== customerId && (
      await profilesAreBlocked(buyer, seller, tx) ||
      (product.requestedVisibility !== 'public' && !await hasAcceptedFollow(buyer, seller, tx))
    )) return undefined;
    if (seller.type === 'business') {
      const [provider] = await tx.select({ name: providers.name }).from(providers)
        .where(and(eq(providers.id, seller.id), eq(providers.status, 'active')));
      return provider?.name;
    }
    const [user] = await tx.select({ name: mobileUsers.displayName }).from(mobileUsers)
      .where(and(eq(mobileUsers.id, seller.id), eq(mobileUsers.isActive, true)));
    return user?.name;
  }

  async getOrder(orderId: string, mobileUserId: string): Promise<Order | null> {
    const [row] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.mobileUserId, mobileUserId), ne(orders.status, 'awaiting_payment')));

    return row ? this.mapOrderRow(row) : null;
  }

  async listOrders(
    mobileUserId: string,
    options: {
      status?: OrderStatus;
      limit?: number;
      cursor?: string;
    } = {},
  ): Promise<{ orders: Order[]; nextCursor: string | null }> {
    const limit = Math.min(options.limit ?? 20, 100);

    const conditions = [eq(orders.mobileUserId, mobileUserId), ne(orders.status, 'awaiting_payment')];

    if (options.cursor) {
      conditions.push(lt(orders.createdAt, parseCursorDate(options.cursor)));
    }

    if (options.status) {
      conditions.push(eq(orders.status, options.status));
    }

    const rows = await db
      .select()
      .from(orders)
      .where(and(...conditions))
      .orderBy(desc(orders.createdAt))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;

    return {
      orders: items.map((row) => this.mapOrderRow(row)),
      nextCursor: hasMore ? items[items.length - 1]!.createdAt.toISOString() : null,
    };
  }

  async cancelOrder(
    orderId: string,
    mobileUserId: string,
    reason?: string,
  ): Promise<Order> {
    const { updated, notices } = await db.transaction(async tx => {
      const [row] = await tx.select().from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.mobileUserId, mobileUserId))).for('update');
      if (!row) throw new ApiError(404, 'not_found', 'Order not found');
      if (!['pending', 'confirmed'].includes(row.status)) {
        throw new ApiError(400, 'cannot_cancel', 'Order cannot be cancelled');
      }

      const now = new Date();
      const [updated] = await tx.update(orders)
        .set({
          status: 'cancelled',
          cancelledAt: now,
          updatedAt: now,
          metadata: { ...row.metadata, cancelReason: reason },
        }).where(eq(orders.id, orderId)).returning();
      const notices = await reverseCancelledOrder(tx, orderId, 'The buyer cancelled the order.', mobileUserId, now);
      return { updated: updated!, notices };
    });
    publishCommerceNotices(notices);
    return this.mapOrderRow(updated);
  }

  async listAdminOrders(options: {
    userId?: string;
    status?: OrderStatus;
    from?: string;
    to?: string;
    limit?: number;
    cursor?: string;
  } = {}): Promise<{ orders: OrderAdminListItem[]; nextCursor: string | null }> {
    const limit = Math.min(options.limit ?? 50, 100);

    const conditions = [ne(orders.status, 'awaiting_payment')];

    if (options.cursor) {
      conditions.push(lt(orders.createdAt, parseCursorDate(options.cursor)));
    }

    if (options.userId) {
      conditions.push(eq(orders.mobileUserId, options.userId));
    }

    if (options.status) {
      conditions.push(eq(orders.status, options.status));
    }

    if (options.from) {
      conditions.push(gte(orders.createdAt, new Date(options.from)));
    }

    if (options.to) {
      conditions.push(lte(orders.createdAt, new Date(options.to)));
    }

    const rows = await db
      .select({
        order: orders,
        userName: mobileUsers.displayName,
        userPhone: mobileUsers.phone,
      })
      .from(orders)
      .innerJoin(mobileUsers, eq(orders.mobileUserId, mobileUsers.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(orders.createdAt))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;

    return {
      orders: items.map((row) => ({
        ...this.mapOrderRow(row.order),
        userName: row.userName,
        userPhone: row.userPhone,
      })),
      nextCursor: hasMore
        ? items[items.length - 1]!.order.createdAt.toISOString()
        : null,
    };
  }

  async getAdminOrder(orderId: string): Promise<OrderAdminListItem | null> {
    const [row] = await db
      .select({
        order: orders,
        userName: mobileUsers.displayName,
        userPhone: mobileUsers.phone,
      })
      .from(orders)
      .innerJoin(mobileUsers, eq(orders.mobileUserId, mobileUsers.id))
      .where(and(eq(orders.id, orderId), ne(orders.status, 'awaiting_payment')));

    if (!row) return null;

    return {
      ...this.mapOrderRow(row.order),
      userName: row.userName,
      userPhone: row.userPhone,
    };
  }

  async updateAdminOrder(
    orderId: string,
    request: UpdateOrderRequest,
  ): Promise<Order> {
    const row = await db.transaction(async tx => {
      const [existing] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
      if (!existing) throw new ApiError(404, 'not_found', 'Order not found');
      const [gateway] = await tx.select({ id: checkouts.id }).from(checkouts).where(eq(checkouts.purchaseId, orderId));
      if (existing.status === 'awaiting_payment' || (gateway && request.paymentStatus !== undefined)) {
        throw new ApiError(409, 'gateway_managed', 'Use Payments to reconcile Razorpay orders.');
      }
      const statusChanged = request.status !== undefined && request.status !== existing.status;
      const paymentChanged = request.paymentStatus !== undefined && request.paymentStatus !== existing.paymentStatus;
      const affectsCommission = paymentChanged || (statusChanged && (
        request.status === 'delivered' || request.status === 'cancelled' ||
        existing.status === 'delivered' || existing.status === 'cancelled'
      ));
      if (affectsCommission && await hasOrderAttribution(tx, orderId)) {
        throw new ApiError(409, 'trusted_event_required', 'Reconcile payment, delivery or reversal in Influencer commerce');
      }
      const now = new Date();
      const [updated] = await tx.update(orders).set({
        ...request,
        ...(request.status === 'delivered' ? { completedAt: existing.completedAt ?? now } : {}),
        updatedAt: now,
      }).where(eq(orders.id, orderId)).returning();
      return updated!;
    });
    return this.mapOrderRow(row);
  }

  private mapOrderRow(row: typeof orders.$inferSelect): Order {
    return {
      id: row.id,
      orderNumber: row.orderNumber,
      mobileUserId: row.mobileUserId,
      items: row.items as unknown as OrderItem[],
      subtotal: row.subtotal,
      shipping: row.shipping,
      tax: row.tax,
      total: row.total,
      shippingAddress: row.shippingAddress as any,
      status: row.status as OrderStatus,
      paymentStatus: row.paymentStatus as
        | 'pending'
        | 'paid'
        | 'refunded'
        | 'failed',
      metadata: row.metadata as Record<string, unknown> | undefined,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
    };
  }

  private generateOrderNumber(): string {
    const timestamp = Date.now();
    const random = Math.floor(Math.random() * 10000)
      .toString()
      .padStart(4, '0');
    return `ORD-${timestamp}-${random}`;
  }
}

export const orderService = new OrderService();

function isPhysicalProduct(product: typeof products.$inferSelect) {
  return product.reviewStatus === 'approved' && product.fulfillmentType === 'physical';
}
