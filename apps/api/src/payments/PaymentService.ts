import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { BUSINESS_PLANS, type PaymentCheckoutRequest, type PaymentPurchase, type PaymentVerification } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { auditLogs, bookings, orders, providerApplications } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { bookingService } from '../booking/BookingService.js';
import { orderService } from '../shop/OrderService.js';
import { notificationService } from '../notifications/NotificationService.js';
import { assignSelectedBusinessOwner } from '../provider/businessOwnerAssignment.js';
import { providerApplicationService } from '../provider/ProviderApplicationService.js';
import { listingDetails, paymentStatus } from '../provider/businessPublication.js';
import { assertNewCheckoutAllowed, checkoutEnvironment, credentials, gatewayCredentials, type RazorpayEnvironment } from './paymentConfig.js';
import { attempts, checkoutKeys, checkouts, receiptOutbox, refunds, type Checkout } from './paymentSchema.js';
import { razorpay, verifyRazorpaySignature, type GatewayOrder, type GatewayPayment } from './razorpayGateway.js';
import { rememberAttribution } from '../analytics/analyticsOutbox.js';

export type PaymentTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const HOLD_MS = 15 * 60_000;
const activeStatuses = ['creating', 'pending'] as const;

function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
  })).digest('hex');
}

function purchaseKey(request: PaymentCheckoutRequest) {
  if (request.kind === 'business_publication') return request.applicationId.toLowerCase();
  if (request.kind === 'booking') {
    return hash([request.booking.providerId.toLowerCase(), new Date(request.booking.startsAt).toISOString()]);
  }
  if (request.cart.quoteRecipientId) return hash(['shop-quote', request.cart.quoteRecipientId.toLowerCase()]);
  const quantities = new Map<string, number>();
  for (const item of request.cart.items) {
    const id = item.productId.toLowerCase();
    quantities.set(id, (quantities.get(id) ?? 0) + item.quantity);
  }
  return hash([...quantities].sort(([a], [b]) => a.localeCompare(b)));
}

async function lockCustomer(tx: PaymentTransaction, customerId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`razorpay:${customerId}`}, 0))`);
}

async function readCheckout(id: string, customerId?: string) {
  const [checkout] = await db.select().from(checkouts).where(and(
    eq(checkouts.id, id), customerId ? eq(checkouts.customerId, customerId) : undefined,
  ));
  if (!checkout) throw new ApiError(404, 'not_found', 'Payment checkout not found.');
  return checkout;
}

async function releaseHold(tx: PaymentTransaction, checkout: Checkout) {
  if (checkout.kind === 'booking') await bookingService.expireHeldBooking(tx, checkout.purchaseId);
  else if (checkout.kind === 'shop') await orderService.expireHeldOrder(tx, checkout.purchaseId);
}

async function expireIfDue(tx: PaymentTransaction, checkout: Checkout) {
  if (checkout.status !== 'creating' && checkout.status !== 'pending') return checkout;
  if (checkout.expiresAt > new Date()) return checkout;
  await releaseHold(tx, checkout);
  const [expired] = await tx.update(checkouts).set({ status: 'expired' })
    .where(eq(checkouts.id, checkout.id)).returning();
  return expired!;
}

async function createSession(customerId: string, idempotencyKey: string, request: PaymentCheckoutRequest) {
  if (request.kind === 'booking' && (request.booking.serviceMode === 'online' ||
      request.booking.bookingType === 'course' || request.booking.category === 'event' || request.booking.bookingType === 'event')) {
    throw new ApiError(400, 'payment_ineligible', 'This purchase is not eligible for Razorpay.');
  }
  const requestHash = request.kind === 'shop'
    ? hash({ kind: request.kind, cart: { ...request.cart, referralTokens: undefined } })
    : request.kind === 'booking' ? hash({ kind: request.kind, booking: { ...request.booking, amount: undefined } })
      : hash(request);
  const key = purchaseKey(request);
  return db.transaction(async tx => {
    await lockCustomer(tx, customerId);
    const [prior] = await tx.select().from(checkoutKeys).where(and(
      eq(checkoutKeys.customerId, customerId), eq(checkoutKeys.idempotencyKey, idempotencyKey),
    ));
    if (prior) {
      if (prior.requestHash !== requestHash) throw new ApiError(409, 'checkout_conflict', 'This checkout key belongs to a different purchase.');
      const [session] = await tx.select().from(checkouts).where(eq(checkouts.id, prior.checkoutId));
      return { checkout: session!, created: false };
    }
    const [active] = await tx.select().from(checkouts).where(and(
      eq(checkouts.customerId, customerId), eq(checkouts.kind, request.kind), eq(checkouts.purchaseKey, key),
      inArray(checkouts.status, activeStatuses),
    )).for('update');
    if (active && (await expireIfDue(tx, active)).status !== 'expired') {
      const [original] = await tx.select().from(checkoutKeys).where(eq(checkoutKeys.checkoutId, active.id)).limit(1);
      if (original?.requestHash !== requestHash) {
        throw new ApiError(409, 'checkout_in_progress', 'A checkout already holds this purchase. Resume it from your payment history.');
      }
      await tx.insert(checkoutKeys).values({ customerId, idempotencyKey, requestHash, checkoutId: active.id });
      return { checkout: active, created: false };
    }
    assertNewCheckoutAllowed(request.kind);
    const id = randomUUID();
    const receipt = `knk_${id.replaceAll('-', '')}`;
    const environment = checkoutEnvironment();
    const expiresAt = new Date(Math.min(
      Date.now() + HOLD_MS,
      request.kind === 'booking' ? new Date(request.booking.startsAt).getTime() : Infinity,
    ));
    const [session] = request.kind === 'business_publication'
      ? await (async () => {
        const [application] = await tx.select().from(providerApplications)
          .where(eq(providerApplications.id, request.applicationId)).for('update');
        if (!application || application.mobileUserId !== customerId || paymentStatus(application) !== 'required') {
          throw new ApiError(409, 'publication_unavailable', 'This business is not awaiting your payment.');
        }
        const referral = application.submissionSource === 'influencer';
        if (referral && (application.referrerId !== customerId || application.status !== 'draft' ||
            !application.intendedOwnerId || application.ownerInviteState === 'accepted')) {
          throw new ApiError(409, 'owner_selection_required', 'Select a business owner before payment.');
        }
        if (!referral && !['draft', 'changes_requested', 'more_info_requested', 'pending_review', 'under_review', 'submitted'].includes(application.status)) {
          throw new ApiError(409, 'publication_unavailable', 'This application cannot take a payment.');
        }
        // Only previously quoted influencer drafts can resume their legacy fee.
        const legacyAmount = referral && !application.businessPlanId ? application.publicationAmountPaise : null;
        const amountPaise = request.planId ? BUSINESS_PLANS[request.planId].amountPaise : legacyAmount;
        if (!amountPaise) throw new ApiError(400, 'plan_required', 'Choose a business plan.');
        const readiness = await providerApplicationService.applicationReadiness(tx, application);
        if (!readiness.complete) {
          throw new ApiError(409, 'application_incomplete', readiness.missing.map(item => item.message).join(' '));
        }
        const businessPlanId = request.planId ?? null;
        await tx.update(providerApplications).set({
          businessPlanId, publicationAmountPaise: amountPaise, updatedAt: new Date(),
        }).where(eq(providerApplications.id, application.id));
        const [created] = await tx.insert(checkouts).values({
          id, customerId, environment, kind: request.kind, purchaseId: application.id, purchaseKey: key, receipt,
          expiresAt, businessPlanId, subtotalPaise: amountPaise, discountPaise: 0,
          amountPaise, feesPaise: 0, taxPaise: 0, status: 'creating',
        }).returning();
        await tx.insert(auditLogs).values({
          actorId: customerId, action: referral ? 'business_referral.payment_started' : 'business.payment_started',
          entityType: 'provider_application', entityId: application.id,
          metadata: { checkoutId: id, businessPlanId, amountPaise },
        });
        return [created!];
      })()
      : request.kind === 'booking'
      ? await (async () => {
        const row = await bookingService.reserveBooking(tx, customerId, request.booking, expiresAt);
        const subtotalPaise = row.amount! * 100;
        if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise > 2_147_483_647) {
          throw new ApiError(400, 'amount_limit', 'This booking exceeds the supported payment amount.');
        }
        const discountPaise = row.creditDiscountPaise ?? 0;
        const amountPaise = subtotalPaise - discountPaise;
        if (amountPaise > 0 && amountPaise < 100) {
          throw new ApiError(400, 'payment_below_minimum', 'Razorpay requires at least ₹1. Review the credit selection or contact the provider.');
        }
        return tx.insert(checkouts).values({
          id, customerId, environment, kind: request.kind, purchaseId: row.id, purchaseKey: key, receipt,
          expiresAt, subtotalPaise, discountPaise, amountPaise, feesPaise: 0, taxPaise: 0,
          status: amountPaise ? 'creating' : 'free',
        }).returning();
      })()
      : await (async () => {
        const row = await orderService.reserveOrder(tx, customerId, request.cart, { holdUntil: expiresAt });
        return tx.insert(checkouts).values({
          id, customerId, environment, kind: request.kind, purchaseId: row.id, purchaseKey: key, receipt,
          expiresAt, subtotalPaise: row.subtotal, discountPaise: 0, feesPaise: row.shipping, taxPaise: row.tax,
          amountPaise: row.total, status: row.total ? 'creating' : 'free',
        }).returning();
      })();
    if (!session) throw new Error('Failed to persist payment checkout');
    await tx.insert(checkoutKeys).values({ customerId, idempotencyKey, requestHash, checkoutId: id });
    if (session.status === 'free') {
      const fulfilled = session.kind === 'booking'
        ? await bookingService.finalizeHeldBooking(tx, session.purchaseId)
        : session.kind === 'shop' ? await orderService.finalizeHeldOrder(tx, session.purchaseId, receipt) : false;
      if (!fulfilled) throw new ApiError(409, 'purchase_unavailable', 'This purchase is no longer available.');
      await tx.insert(receiptOutbox).values({ checkoutId: id });
      await tx.update(checkouts).set({ fulfillment: 'fulfilled' }).where(eq(checkouts.id, id));
      return { checkout: { ...session, fulfillment: 'fulfilled' as const }, created: true };
    }
    return { checkout: session, created: true };
  });
}

function assertOrderMatches(checkout: Checkout, order: GatewayOrder) {
  if (order.receipt !== checkout.receipt || order.amount !== checkout.amountPaise || order.currency !== 'INR' ||
      (checkout.orderId && order.id !== checkout.orderId)) {
    throw new ApiError(409, 'gateway_order_mismatch', 'The Razorpay order does not match this checkout.');
  }
}

// Hold a row lock only during bounded provider order resolution. The reservation
// and receipt are already committed, including if the API is interrupted.
export async function resolveGatewayOrder(id: string) {
  await db.transaction(async tx => {
    const [current] = await tx.select().from(checkouts).where(eq(checkouts.id, id)).for('update');
    if (current) await expireIfDue(tx, current);
  });
  return db.transaction(async tx => {
    const [current] = await tx.select().from(checkouts).where(eq(checkouts.id, id)).for('update');
    if (!current) throw new ApiError(404, 'not_found', 'Payment checkout not found.');
    const checkout = await expireIfDue(tx, current);
    if (checkout.orderId || checkout.status === 'free') return checkout;

    // After expiry recover a possibly-created order but do not create a new one.
    let order = await razorpay.ordersByReceipt(checkout.environment, checkout.receipt, checkout.createdAt);
    if (!order && checkout.status === 'creating') {
      try {
        order = await razorpay.createOrder(checkout.environment, checkout.receipt, checkout.amountPaise);
      } catch (error) {
        order = await razorpay.ordersByReceipt(checkout.environment, checkout.receipt, checkout.createdAt);
        if (!order) throw error;
      }
    }
    if (!order) return checkout;
    assertOrderMatches(checkout, order);
    const [updated] = await tx.update(checkouts).set({
      orderId: order.id, status: checkout.status === 'expired' ? 'expired' : 'pending',
    }).where(eq(checkouts.id, id)).returning();
    return updated!;
  });
}

export async function checkoutForOrder(environment: RazorpayEnvironment, orderId: string) {
  const [linked] = await db.select().from(checkouts).where(and(
    eq(checkouts.environment, environment), eq(checkouts.orderId, orderId),
  ));
  if (linked) return linked;
  const order = await razorpay.order(environment, orderId);
  if (!order.receipt) return undefined;
  const [owned] = await db.select().from(checkouts).where(and(
    eq(checkouts.environment, environment), eq(checkouts.receipt, order.receipt),
  ));
  if (!owned) return undefined;
  assertOrderMatches(owned, order);
  const [updated] = await db.update(checkouts).set({
    orderId, status: sql`case when ${checkouts.status} = 'creating' then 'pending' else ${checkouts.status} end`,
  }).where(and(eq(checkouts.id, owned.id), sql`(${checkouts.orderId} is null or ${checkouts.orderId} = ${orderId})`)).returning();
  return updated;
}

export async function recordPayment(checkout: Checkout, payment: GatewayPayment) {
  if (payment.order_id !== checkout.orderId || !checkout.orderId || checkout.amountPaise === 0) {
    throw new ApiError(409, 'payment_order_mismatch', 'Payment is for a different order.');
  }
  if (payment.currency !== 'INR') {
    await db.update(checkouts).set({ issue: 'payment_currency_mismatch' }).where(eq(checkouts.id, checkout.id));
    throw new ApiError(409, 'payment_currency_mismatch', 'Payment currency does not match the checkout.');
  }
  await db.transaction(async tx => {
    await lockCustomer(tx, checkout.customerId);
    const [current] = await tx.select().from(checkouts).where(eq(checkouts.id, checkout.id)).for('update');
    if (!current) return;
    const session = await expireIfDue(tx, current);
    const identity = and(eq(attempts.environment, session.environment), eq(attempts.paymentId, payment.id));
    const [previous] = await tx.select().from(attempts).where(identity).for('update');
    if (previous && previous.checkoutId !== session.id) {
      throw new ApiError(409, 'payment_reference_conflict', 'Payment reference is already linked to a different checkout.');
    }
    if (previous?.capturedAt) return;
    const captured = payment.captured && (payment.status === 'captured' || payment.status === 'refunded');
    const now = new Date();
    let issue: string | undefined;
    let disposition: 'fulfilled' | 'refund_review' | undefined;
    if (captured) {
      const [successor] = session.status === 'expired' || session.fulfillment === 'refund_review'
        ? await tx.select({ id: checkouts.id }).from(checkouts).where(and(
        eq(checkouts.customerId, session.customerId), eq(checkouts.kind, session.kind), eq(checkouts.purchaseKey, session.purchaseKey),
        gt(checkouts.createdAt, sql`(select created_at from razorpay_checkouts where id = ${session.id})`),
        inArray(checkouts.status, ['creating', 'pending', 'captured', 'free']),
      )).limit(1) : [];
      const hasPrimaryCapture = Boolean(session.captureId &&
        !(session.fulfillment === 'refund_review' && session.issue === 'payment_amount_mismatch'));
      if (hasPrimaryCapture) issue = 'duplicate_capture';
      else if (payment.amount !== session.amountPaise) issue = 'payment_amount_mismatch';
      else if (payment.amount_refunded) issue = 'already_refunded';
      else if (successor) issue = 'replacement_checkout_exists';
      else {
        const fulfilled = session.kind === 'business_publication'
          ? await (async () => {
            const [application] = await tx.select().from(providerApplications)
              .where(eq(providerApplications.id, session.purchaseId)).for('update');
            if (!application || application.mobileUserId !== session.customerId || application.publicationPaymentVerifiedAt ||
                application.businessPlanId !== session.businessPlanId || application.publicationAmountPaise !== payment.amount) return false;
            if (application.submissionSource === 'direct') {
              if (!session.businessPlanId) return false;
              await tx.update(providerApplications).set({ publicationPaymentVerifiedAt: now, updatedAt: now })
                .where(eq(providerApplications.id, application.id));
              await tx.insert(auditLogs).values({
                actorId: session.customerId, action: 'business.payment_verified',
                entityType: 'provider_application', entityId: application.id,
                metadata: { checkoutId: session.id, businessPlanId: session.businessPlanId, amountPaise: payment.amount },
              });
              return true;
            }
            try {
              await assignSelectedBusinessOwner(tx, application, `razorpay:${session.environment}:${payment.id}`);
              return true;
            } catch (error) {
              if (error instanceof ApiError && ['owner_assignment_unavailable', 'owner_unavailable', 'influencer_approval_required'].includes(error.code)) return false;
              throw error;
            }
          })()
          : session.kind === 'booking'
          ? await bookingService.finalizeHeldBooking(tx, session.purchaseId, {
            reference: `razorpay:${session.environment}:${payment.id}`, amountPaise: payment.amount,
          })
          : await orderService.finalizeHeldOrder(tx, session.purchaseId, `${session.environment}:${payment.id}`);
        if (!fulfilled) issue = 'purchase_unavailable_after_capture';
      }
      disposition = issue ? 'refund_review' : 'fulfilled';
      if (!hasPrimaryCapture && (!session.captureId || !issue)) {
        if (issue) await releaseHold(tx, session);
        await tx.update(checkouts).set({
          captureId: payment.id, status: 'captured', fulfillment: disposition,
          issue: !issue && session.captureId ? 'other_capture_needs_review' : issue,
        }).where(eq(checkouts.id, session.id));
        if (!issue) await tx.insert(receiptOutbox).values({ checkoutId: session.id }).onConflictDoNothing();
      } else if (session.issue !== 'payment_amount_mismatch') {
        await tx.update(checkouts).set({ issue }).where(eq(checkouts.id, session.id));
      }
    }
    const values = { amountPaise: payment.amount, status: payment.status, capturedAt: captured ? now : null, disposition };
    await tx.insert(attempts).values({
      checkoutId: session.id, paymentId: payment.id, environment: session.environment, ...values,
    }).onConflictDoUpdate({ target: [attempts.environment, attempts.paymentId], set: { ...values, updatedAt: now } });
  });
}

export async function reconcileCheckout(id: string) {
  const checkout = await resolveGatewayOrder(id);
  if (!checkout.orderId) return checkout;
  const { items } = await razorpay.payments(checkout.environment, checkout.orderId);
  for (const payment of items) await recordPayment(checkout, payment);
  return readCheckout(id);
}

async function purchaseRows(checkout: Checkout) {
  if (checkout.kind === 'business_publication') {
    const [application] = await db.select().from(providerApplications).where(eq(providerApplications.id, checkout.purchaseId));
    const label = checkout.businessPlanId ? BUSINESS_PLANS[checkout.businessPlanId].name + ' plan' : 'Business publication';
    return {
      businessPlanId: checkout.businessPlanId, publicationSource: application?.submissionSource,
      reference: checkout.purchaseId, title: application ? `${listingDetails(application).name} · ${label}` : label,
      merchant: 'Knock', startsAt: null, purchaseStatus: application?.status ?? null,
    };
  }
  if (checkout.kind === 'booking') {
    const [booking] = await db.select().from(bookings).where(eq(bookings.id, checkout.purchaseId));
    const title = booking?.detail.serviceTitle;
    const merchant = booking?.detail.providerName;
    return {
      reference: checkout.purchaseId,
      title: typeof title === 'string' ? title : 'Service booking',
      merchant: typeof merchant === 'string' ? merchant : null,
      startsAt: booking?.startsAt.toISOString() ?? null,
      purchaseStatus: booking?.status ?? null,
    };
  }
  const [order] = await db.select().from(orders).where(eq(orders.id, checkout.purchaseId));
  const sellers = new Set(order?.items.flatMap(item => typeof item.sellerName === 'string' ? [item.sellerName] : []));
  return {
    reference: order?.orderNumber ?? checkout.purchaseId,
    title: order?.items.map(item => `${String(item.productName)} × ${String(item.quantity)}`).join(', ') || 'Shop order',
    merchant: sellers.size ? [...sellers].join(', ') : 'Knock Shop',
    startsAt: null,
    purchaseStatus: order?.status ?? null,
  };
}

export async function purchaseStatus(checkout: Checkout, includeGateway = false): Promise<PaymentPurchase> {
  const paidRefunds = checkout.captureId
    ? await db.select().from(refunds).where(and(eq(refunds.environment, checkout.environment), eq(refunds.paymentId, checkout.captureId)))
    : [];
  const refunded = paidRefunds.filter(row => row.status === 'processed').reduce((sum, row) => sum + row.amountPaise, 0);
  const pending = paidRefunds.some(row => row.status === 'requested' || row.status === 'pending');
  const [capture] = checkout.captureId ? await db.select({ amount: attempts.amountPaise }).from(attempts)
    .where(and(eq(attempts.environment, checkout.environment), eq(attempts.paymentId, checkout.captureId))) : [];
  const [authorization] = checkout.orderId ? await db.select({ id: attempts.paymentId }).from(attempts)
    .where(and(eq(attempts.checkoutId, checkout.id), eq(attempts.status, 'authorized'))).limit(1) : [];
  const canPay = includeGateway && !authorization && checkout.status === 'pending' && checkout.orderId && checkout.expiresAt > new Date();
  return {
    ...await purchaseRows(checkout),
    checkoutId: checkout.id, kind: checkout.kind, purchaseId: checkout.purchaseId,
    status: checkout.status, fulfillment: checkout.fulfillment, expiresAt: checkout.expiresAt.toISOString(),
    amountPaise: checkout.amountPaise, currency: 'INR', subtotalPaise: checkout.subtotalPaise,
    discountPaise: checkout.discountPaise, feesPaise: checkout.feesPaise, taxPaise: checkout.taxPaise,
    paymentReference: checkout.captureId,
    refundStatus: pending ? 'pending' : refunded ? (refunded >= (capture?.amount ?? checkout.amountPaise) ? 'refunded' : 'partial')
      : paidRefunds.some(row => row.status === 'failed') ? 'failed' : 'none',
    ...(canPay ? { orderId: checkout.orderId!, publicKeyId: credentials(checkout.environment)?.keyId } : {}),
  };
}

export async function createCheckout(customerId: string, idempotencyKey: string, request: PaymentCheckoutRequest) {
  const requestStartedAt = new Date();
  const { checkout, created } = await createSession(customerId, idempotencyKey, request);
  if (checkout.status === 'free' || checkout.status === 'captured') return purchaseStatus(checkout);
  if (created && request.kind !== 'business_publication') {
    await rememberAttribution(customerId, 'checkout', checkout.id, request.analyticsAttribution, {
      environment: checkout.environment, requestStartedAt,
    });
  }
  // Persisted checkout IDs are returned even if the provider is temporarily down.
  try { return purchaseStatus(await reconcileCheckout(checkout.id), true); }
  catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return purchaseStatus(await readCheckout(checkout.id));
  }
}

export async function verifyCheckout(customerId: string, id: string, callback: PaymentVerification) {
  const checkout = await readCheckout(id, customerId);
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = callback;
  if (!checkout.orderId || checkout.orderId !== orderId ||
      !verifyRazorpaySignature(`${checkout.orderId}|${paymentId}`, signature, gatewayCredentials(checkout.environment).keySecret)) {
    throw new ApiError(400, 'invalid_payment_signature', 'Could not verify the payment response.');
  }
  const payment = await razorpay.payment(checkout.environment, paymentId);
  if (payment.id !== paymentId) throw new ApiError(409, 'payment_reference_mismatch', 'Payment reference does not match.');
  await recordPayment(checkout, payment);
  return purchaseStatus(await readCheckout(checkout.id), true);
}

export async function getCheckout(customerId: string, id: string, recheck = false) {
  const checkout = await readCheckout(id, customerId);
  return purchaseStatus(recheck && checkout.status !== 'free' ? await reconcileCheckout(id) : checkout, true);
}

export async function listCustomerPayments(customerId: string, kind: Checkout['kind'], purchaseId?: string) {
  const rows = await db.select().from(checkouts).where(and(
    eq(checkouts.customerId, customerId), eq(checkouts.kind, kind),
    purchaseId ? eq(checkouts.purchaseId, purchaseId) : undefined,
  )).orderBy(desc(checkouts.createdAt)).limit(purchaseId ? 1 : 20);
  return Promise.all(rows.map(row => purchaseStatus(row)));
}

export async function deliverPaymentReceipt(id: string) {
  const checkout = await readCheckout(id);
  const booking = checkout.kind === 'booking';
  const publication = checkout.kind === 'business_publication';
  const summary = await purchaseRows(checkout);
  const direct = summary.publicationSource === 'direct';
  if (booking) {
    const [row] = await db.select().from(bookings).where(eq(bookings.id, checkout.purchaseId));
    if (row) await bookingService.publishBookingCreated(row, `razorpay:${id}:provider`);
  }
  await notificationService.notifyUser(checkout.customerId, {
    idempotencyKey: `razorpay:${id}:customer`,
    type: 'status_update',
    title: checkout.status === 'free' ? 'Checkout complete' : 'Payment received',
    body: booking ? 'Your booking is awaiting provider confirmation.'
      : direct ? `${summary.title} paid. Open My businesses to check your application.`
      : publication
      ? 'Your selected Knock account can now complete the business profile.' : `Your Shop order ${summary.reference} is confirmed.`,
    data: booking ? { kind: 'booking', bookingId: checkout.purchaseId, screen: 'BookingDetail' }
      : direct ? { kind: 'provider_application', applicationId: checkout.purchaseId, screen: 'ProviderApplicationStatus' }
      : publication ? { kind: 'business_referral', applicationId: checkout.purchaseId }
        : { kind: 'shop_order', orderId: checkout.purchaseId, screen: 'MyOrders' },
  });
  if (checkout.kind === 'shop' && checkout.fulfillment === 'fulfilled') {
    const merchants = await db.execute<{ provider_id: string; owner_id: string }>(sql`
      SELECT DISTINCT p.id AS provider_id, owner.id AS owner_id
      FROM orders o
      CROSS JOIN LATERAL jsonb_array_elements(o.items) AS line(item)
      JOIN products item ON item.id::text = line.item->>'productId'
      JOIN providers p ON p.id = item.author_provider_id
      JOIN mobile_users owner ON owner.id = p.mobile_user_id AND owner.is_active
      WHERE o.id = ${checkout.purchaseId} AND o.payment_status = 'paid'
    `);
    for (const merchant of merchants) {
      await notificationService.notifyUser(merchant.owner_id, {
        idempotencyKey: `razorpay:${id}:shop:${merchant.provider_id}`,
        type: 'status_update',
        title: 'Paid Shop order',
        body: `Your shop received order ${summary.reference}.`,
        data: { kind: 'shop_order', orderId: checkout.purchaseId, businessId: merchant.provider_id },
      });
    }
  }
  if (publication && checkout.fulfillment === 'fulfilled') {
    const [application] = await db.select().from(providerApplications).where(eq(providerApplications.id, checkout.purchaseId));
    if (application?.intendedOwnerId) await notificationService.notifyUser(application.intendedOwnerId, {
      idempotencyKey: `business-publication:${id}:owner`, type: 'status_update',
      title: 'Business profile ready', body: `Complete ${listingDetails(application).name} in My Businesses.`,
      data: { kind: 'business_owner_update', applicationId: application.id },
    });
  }
}
