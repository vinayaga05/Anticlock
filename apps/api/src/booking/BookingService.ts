import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type {
  Booking,
  BookingAdminListItem,
  BookingCreditPreview,
  BookingCreditPreviewRequest,
  BookingListFilter,
  BookingStatus,
  CreateBookingRequest,
  CustomerRescheduleBookingRequest,
  CustomerUpdateBookingRequest,
  ProviderBookingActionRequest,
  UpdateBookingRequest,
} from '@anticlock/contracts';
import {
  previewCheckoutCredits,
  referralsEnabled,
  reserveCheckoutCredits,
  finalizeCheckoutCredits,
  releaseCheckoutCredits,
} from '../referrals/ReferralService.js';
import { bookingSettlementHistory, bookingSettlementsEnabled, syncBookingSettlement } from './BookingSettlementService.js';
import { db } from '../db/client.js';
import {
  bookings,
  mobileUsers,
  providerMemberships,
  providerServiceOfferings,
  providers,
  serviceCategories,
} from '../db/schema.js';
import { parseCursorDate } from '../lib/cursor.js';
import { ApiError } from '../lib/httpError.js';
import { notificationService } from '../notifications/NotificationService.js';
import { businessProfileService, businessPublicFields } from '../provider/BusinessProfileService.js';
import { businessSlots, configuredServiceDuration, istDate } from '../provider/businessAvailability.js';
import { serviceOfferingView } from '../provider/serviceOfferingView.js';
import { checkouts } from '../payments/paymentSchema.js';
import { bookingSettlements } from './bookingSettlementSchema.js';
import {
  bookingChangedEvent,
  publishBookingEvent,
} from '../realtime/bookingEvents.js';

import { ACTIVE_STATUSES, bookingOccupiesSlot } from './bookingOccupancy.js';
const PROVIDER_ROLES = ['owner', 'admin'];
type BookingTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function appError(message: string, code: string, status: 400 | 403 | 404 | 409) {
  return new ApiError(status, code, message);
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function bookingEnd(start: Date, request: Pick<CreateBookingRequest, 'endsAt' | 'durationMinutes'>) {
  if (request.endsAt) return new Date(request.endsAt);
  return new Date(start.getTime() + (request.durationMinutes ?? 60) * 60_000);
}

function assertWithinProviderHours(
  provider: typeof providers.$inferSelect,
  startsAt: Date,
  endsAt: Date,
) {
  const common = object(provider.publicProfile).common;
  const availability = object(object(common).availability);
  const workingDays = Array.isArray(availability.workingDays)
    ? availability.workingDays.filter((day): day is string => typeof day === 'string')
    : [];
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const local = (date: Date) => {
    const parts = formatter.formatToParts(date);
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find(part => part.type === type)?.value ?? '';
    return {
      date: `${value('year')}-${value('month')}-${value('day')}`,
      day: value('weekday').slice(0, 3).toLowerCase(),
      time: `${value('hour')}:${value('minute')}`,
    };
  };
  const start = local(startsAt);
  const end = local(endsAt);
  if (workingDays.length && !workingDays.map(item => item.slice(0, 3).toLowerCase()).includes(start.day)) {
    throw appError('The provider is not available on this day', 'outside_availability', 409);
  }
  const openingTime = typeof availability.openingTime === 'string' ? availability.openingTime : null;
  const closingTime = typeof availability.closingTime === 'string' ? availability.closingTime : null;
  if (
    (openingTime && start.time < openingTime) ||
    (closingTime && (start.time >= closingTime || end.date !== start.date || end.time > closingTime))
  ) {
    throw appError('Choose a time within the provider’s operating hours', 'outside_availability', 409);
  }
}

export class BookingService {
  private async providerIdsForUser(mobileUserId: string) {
    const rows = await db
      .select({ providerId: providerMemberships.providerId })
      .from(providerMemberships)
      .where(and(
        eq(providerMemberships.mobileUserId, mobileUserId),
        inArray(providerMemberships.role, PROVIDER_ROLES),
      ));
    return [...new Set(rows.map(row => row.providerId))];
  }

  private async providerOwnerIds(providerId: string) {
    const rows = await db
      .select({ mobileUserId: providerMemberships.mobileUserId })
      .from(providerMemberships)
      .where(and(
        eq(providerMemberships.providerId, providerId),
        inArray(providerMemberships.role, PROVIDER_ROLES),
      ));
    return [...new Set(rows.map(row => row.mobileUserId))];
  }

  private async notifyProviderOwners(
    providerId: string,
    payload: Parameters<typeof notificationService.notifyUser>[1],
  ) {
    const owners = await this.providerOwnerIds(providerId);
    await Promise.allSettled(owners.map(userId => notificationService.notifyUser(userId, payload)));
    return owners;
  }

  async publishChange(
    row: typeof bookings.$inferSelect,
    additionalUserIds: string[] = [],
  ) {
    const owners = row.providerId ? await this.providerOwnerIds(row.providerId) : [];
    await publishBookingEvent(bookingChangedEvent({
      id: row.id,
      status: (this.mapBookingRow(row).status),
      userIds: [row.mobileUserId, ...owners, ...additionalUserIds],
    }));
  }

  private async assertProviderCanBook(
    providerId: string,
    categoryId: string | null | undefined,
    mode: CreateBookingRequest['serviceMode'],
    executor: typeof db | BookingTransaction = db,
  ) {
    const [row] = await executor
      .select({ provider: providers, offering: providerServiceOfferings, actionType: serviceCategories.actionType, categoryName: serviceCategories.name })
      .from(providers)
      .innerJoin(providerServiceOfferings, eq(providerServiceOfferings.providerId, providers.id))
      .innerJoin(serviceCategories, eq(providerServiceOfferings.categoryId, serviceCategories.id))
      .where(and(
        eq(providers.id, providerId),
        eq(providers.status, 'active'),
        eq(serviceCategories.status, 'published'),
        categoryId ? eq(providerServiceOfferings.categoryId, categoryId) : undefined,
      ))
      .orderBy(sql`coalesce(${providerServiceOfferings.metadata}, '{}'::jsonb) ? 'serviceDetails'`, asc(providerServiceOfferings.createdAt), asc(providerServiceOfferings.categoryId))
      .limit(1);
    if (!row) {
      throw appError('This approved provider does not offer the selected service', 'provider_unavailable', 400);
    }

    const common = object(object(row.provider.publicProfile).common);
    const services = object(common.services);
    const availability = object(common.availability);
    const offering = object(row.offering.metadata);
    const terms = serviceOfferingView(row.offering, []);
    if (terms.typed && !categoryId) {
      throw appError('Choose the service you would like to book', 'service_required', 400);
    }
    if (availability.temporarilyUnavailable === true || offering.available === false) {
      throw appError('This service is currently unavailable', 'service_unavailable', 409);
    }
    if (terms.typed && !terms.publicTerms.available) {
      throw appError('This service is currently unavailable', 'service_unavailable', 409);
    }
    if (!terms.bookable) {
      throw appError('Contact the business for this service', 'service_requires_contact', 400);
    }
    const allowed = terms.typed ? terms.publicTerms.modes.includes(mode) : Array.isArray(offering.modes) ? offering.modes.includes(mode) :
      (mode === 'online' && services.online === true) ||
      (mode === 'home' && services.homeVisit === true) ||
      (mode === 'center' && services.atLocation === true);
    if (!allowed) {
      throw appError(`This provider does not offer ${mode} bookings`, 'service_mode_unavailable', 400);
    }
    return { ...row, terms };
  }

  private async assertNoConflict(
    tx: BookingTransaction,
    providerId: string,
    customerId: string,
    startsAt: Date,
    endsAt: Date,
    excludeBookingId?: string,
  ) {
    // Serialize scheduling for this provider so two simultaneous requests
    // cannot both pass the overlap check.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${providerId}))`);
    const [conflict] = await tx
      .select({ id: bookings.id, mobileUserId: bookings.mobileUserId })
      .from(bookings)
      .where(and(
        eq(bookings.providerId, providerId),
        bookingOccupiesSlot,
        excludeBookingId ? ne(bookings.id, excludeBookingId) : undefined,
        lt(bookings.startsAt, endsAt),
        sql`COALESCE(${bookings.endsAt}, ${bookings.startsAt} + COALESCE(${bookings.durationMinutes}, 60) * interval '1 minute') > ${startsAt.toISOString()}::timestamptz`,
      ))
      .limit(1);
    if (conflict) {
      throw appError(
        conflict.mobileUserId === customerId
          ? 'You already have a booking that overlaps this time'
          : 'This time is no longer available. Choose another slot.',
        conflict.mobileUserId === customerId ? 'duplicate_booking' : 'booking_conflict',
        409,
      );
    }
  }

  async createBooking(mobileUserId: string, request: CreateBookingRequest): Promise<Booking> {
    const row = await db.transaction(tx => this.reserveBooking(tx, mobileUserId, request));
    await this.publishBookingCreated(row);
    return this.mapBookingRow(row, 'customer');
  }

  async reserveBooking(tx: BookingTransaction, mobileUserId: string, request: CreateBookingRequest, holdUntil?: Date) {
    if (!request.providerId) {
      throw appError('Choose an approved service provider', 'provider_required', 400);
    }
    const startsAt = new Date(request.startsAt);
    if (startsAt.getTime() <= Date.now()) {
      throw appError('Choose a future date and time', 'invalid_schedule', 400);
    }
    // Service edits share this lock, so booking cannot accept an old mode,
    // duration or price while an owner changes the offering.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${request.providerId!}))`);
    const providerData = await this.assertProviderCanBook(request.providerId!, request.categoryId, request.serviceMode, tx);
    await businessProfileService.assertBookingAccess(providerData.provider, mobileUserId, tx);
    const configuredDuration = configuredServiceDuration(object(providerData.offering.metadata).durationMinutes);
    const effectiveDuration = configuredDuration ?? request.durationMinutes ?? 60;
    const endsAt = bookingEnd(startsAt, { ...request, durationMinutes: request.durationMinutes ?? effectiveDuration });
    if (endsAt <= startsAt) throw appError('End time must be after start time', 'invalid_schedule', 400);
    const actualDuration = (endsAt.getTime() - startsAt.getTime()) / 60_000;
    if (!Number.isInteger(actualDuration) || actualDuration > 2147483647) throw appError('Choose a duration in whole minutes', 'invalid_duration', 400);
    if (configuredDuration !== null && actualDuration !== configuredDuration) throw appError('Use the duration configured for this service', 'invalid_duration', 400);
    if (providerData.terms.typed) {
      const fields = businessPublicFields(providerData.provider);
      const { publicTerms } = providerData.terms;
      const available = businessSlots({
        ...fields,
        date: istDate(startsAt),
        categoryId: providerData.offering.categoryId,
        serviceMode: request.serviceMode,
        durationMinutes: effectiveDuration,
        serviceAvailable: publicTerms.available,
        allowedModes: publicTerms.modes,
        bookings: [],
        now: new Date(),
      }).slots.some(slot => slot.available && slot.startsAt === startsAt.toISOString());
      if (!available) throw appError('Choose an available start time', 'outside_availability', 409);
    } else {
      assertWithinProviderHours(providerData.provider, startsAt, endsAt);
    }
    // A missing business price remains unquoted; the customer cannot invent
    // a payable amount for an offering by supplying one in the request.
    const amount = providerData.offering.pricingStartsAt ?? null;
    const action = providerData.actionType ?? '';
    const physicalService = providerData.terms.typed || [
      'appointment', 'home_service', 'class_booking', 'lab_booking', 'hospital_booking', 'transport_booking',
    ].includes(action);
    if (holdUntil && (request.serviceMode === 'online' || amount === null || !physicalService ||
        ['course_enrollment', 'event_booking', 'ticket_purchase'].includes(action))) {
      throw appError('This purchase is not eligible for Razorpay.', 'payment_ineligible', 400);
    }
    if (!holdUntil && request.serviceMode !== 'online' && amount !== null && amount > 0) {
      throw appError('Review and pay for this booking through Checkout.', 'payment_required', 409);
    }
    await this.assertNoConflict(tx, request.providerId!, mobileUserId, startsAt, endsAt);
    const [created] = await tx
      .insert(bookings)
      .values({
        mobileUserId,
        providerId: request.providerId,
        categoryId: providerData.offering.categoryId,
        category: providerData.terms.typed ? (request.serviceMode === 'home' ? 'home_service' : 'appointment') : request.category,
        status: holdUntil ? 'awaiting_payment' : 'pending',
        paymentHoldUntil: holdUntil,
        serviceMode: request.serviceMode,
        startsAt,
        endsAt,
        durationMinutes: actualDuration,
        amount,
        paymentStatus: 'pending',
        detail: {
          ...request.detail,
          providerName: providerData.provider.name,
          serviceTitle: providerData.categoryName,
        },
        metadata: {
          ...(request.metadata ?? {}),
          bookingType: request.bookingType ?? request.category,
          // This will become provider-configurable; clients cannot weaken it.
          cancellationWindowHours: 2,
        },
      })
      .returning();
    if (!request.creditQuote) return created!;
    const amountPaise = this.creditQuoteAmountPaise(providerData);
    if (!bookingSettlementsEnabled() || amountPaise === null) {
      throw appError('Knock Credits are unavailable for this booking.', 'credit_quote_changed', 409);
    }
    const credit = await reserveCheckoutCredits(tx, {
      userId: mobileUserId,
      bookingId: created!.id,
      categoryId: providerData.offering.categoryId,
      amountPaise,
    });
    if (credit.discountPaise !== request.creditQuote.discountPaise ||
        credit.payablePaise !== request.creditQuote.payablePaise) {
      throw appError('Your credit or booking total changed. Review the updated price.', 'credit_quote_changed', 409);
    }
    const [reserved] = await tx.update(bookings).set({
      creditDiscountPaise: credit.discountPaise,
      creditPayablePaise: credit.payablePaise,
      creditStatus: 'reserved',
      creditReservationExpiresAt: credit.expiresAt,
    }).where(eq(bookings.id, created!.id)).returning();
    return reserved!;
  }

  async publishBookingCreated(row: typeof bookings.$inferSelect, receiptKey?: string) {
    const booking = this.mapBookingRow(row, 'customer');
    const providerId = row.providerId;
    if (!providerId) return;
    const notify = {
      type: 'booking_created' as const,
      title: 'New booking request',
      body: `${booking.detail.serviceTitle} was requested for ${row.startsAt.toLocaleString('en-IN')}.`,
      data: { kind: 'booking', bookingId: row.id, providerId, screen: 'BookingDetail' },
      idempotencyKey: receiptKey,
    };
    if (receiptKey) {
      for (const userId of await this.providerOwnerIds(providerId)) {
        await notificationService.notifyUser(userId, notify);
      }
    } else {
      await this.notifyProviderOwners(providerId, notify);
    }
    await this.publishChange(row);
  }

  async finalizeHeldBooking(tx: BookingTransaction, bookingId: string, capture?: { reference: string; amountPaise: number }) {
    const [draft] = await tx.select().from(bookings).where(eq(bookings.id, bookingId));
    if (!draft?.providerId) return false;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${draft.providerId}))`);
    const [row] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for('update');
    if (!row || row.status !== 'awaiting_payment' || row.startsAt <= new Date() || row.providerId !== draft.providerId) return false;
    try {
      const data = await this.assertProviderCanBook(draft.providerId, row.categoryId, row.serviceMode as CreateBookingRequest['serviceMode'], tx);
      await businessProfileService.assertBookingAccess(data.provider, row.mobileUserId, tx);
      const endsAt = row.endsAt ?? bookingEnd(row.startsAt, { durationMinutes: row.durationMinutes });
      if (data.terms.typed) {
        const fields = businessPublicFields(data.provider);
        const terms = data.terms.publicTerms;
        const duration = configuredServiceDuration(object(data.offering.metadata).durationMinutes) ?? row.durationMinutes ?? 60;
        if (duration !== row.durationMinutes || !businessSlots({
          ...fields, date: istDate(row.startsAt), categoryId: data.offering.categoryId,
          serviceMode: row.serviceMode as CreateBookingRequest['serviceMode'], durationMinutes: duration,
          serviceAvailable: terms.available, allowedModes: terms.modes, bookings: [], now: new Date(),
        }).slots.some(slot => slot.available && slot.startsAt === row.startsAt.toISOString())) return false;
      } else {
        assertWithinProviderHours(data.provider, row.startsAt, endsAt);
      }
      await this.assertNoConflict(tx, draft.providerId, row.mobileUserId, row.startsAt, endsAt, row.id);
    } catch (error) {
      if (typeof (error as { status?: unknown }).status === 'number' && Number((error as { status: number }).status) < 500) return false;
      throw error;
    }
    if (row.creditDiscountPaise && (row.creditStatus !== 'reserved' ||
        !row.creditReservationExpiresAt || row.creditReservationExpiresAt <= new Date())) return false;
    if (capture) {
      await tx.insert(bookingSettlements).values({
        bookingId: row.id, reference: capture.reference, type: 'payment',
        amountPaise: capture.amountPaise, occurredAt: new Date(), reason: 'Verified Razorpay capture',
      });
    }
    const [updated] = await tx.update(bookings).set({
      status: 'pending', paymentStatus: 'paid', paymentHoldUntil: null, updatedAt: new Date(),
    }).where(eq(bookings.id, row.id)).returning();
    if (!capture && row.creditStatus === 'reserved') {
      if (await finalizeCheckoutCredits(tx, row.id) !== row.creditDiscountPaise) {
        throw appError('Your booking credits changed. Review the new total.', 'credit_quote_changed', 409);
      }
      await tx.update(bookings).set({ creditStatus: 'applied' }).where(eq(bookings.id, row.id));
    } else if (updated && capture) {
      await syncBookingSettlement(tx, updated, undefined, true);
    }
    return true;
  }

  async expireHeldBooking(tx: BookingTransaction, bookingId: string) {
    const [row] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for('update');
    if (row?.status !== 'awaiting_payment') return;
    if (row.creditStatus === 'reserved') {
      await releaseCheckoutCredits(tx, row.id);
    }
    await tx.update(bookings).set({
      paymentHoldUntil: null,
      ...(row.creditStatus === 'reserved' ? { creditStatus: 'released' } : {}),
    }).where(eq(bookings.id, row.id));
  }

  private creditQuoteAmountPaise(data: Awaited<ReturnType<BookingService['assertProviderCanBook']>>) {
    const price = data.offering.pricingStartsAt;
    if (price === null || price <= 0 || price * 100 > 2_147_483_647) return null;
    return price * 100;
  }

  async previewCredits(mobileUserId: string, request: BookingCreditPreviewRequest): Promise<BookingCreditPreview> {
    const settlementEnabled = bookingSettlementsEnabled();
    const enabled = referralsEnabled();
    const unavailable = {
      enabled, eligible: false, availablePaise: 0, discountPaise: 0,
      amountPaise: null, payablePaise: null,
    };
    if (!settlementEnabled) return {
      ...unavailable, reason: enabled ? 'Credit payments are currently unavailable.' : null,
    };
    const data = await this.assertProviderCanBook(request.providerId, request.categoryId, request.serviceMode);
    await businessProfileService.assertBookingAccess(data.provider, mobileUserId, db);
    const amountPaise = this.creditQuoteAmountPaise(data);
    if (amountPaise === null) return {
      ...unavailable, reason: 'Knock Credits require a quoted booking price.',
    };
    const preview = await previewCheckoutCredits({
      userId: mobileUserId,
      categoryId: data.offering.categoryId,
      amountPaise,
    });
    return { amountPaise, ...preview, enabled: enabled || preview.availablePaise > 0 };
  }

  async getBooking(bookingId: string, mobileUserId: string): Promise<Booking | null> {
    const providerIds = await this.providerIdsForUser(mobileUserId);
    const access = providerIds.length
      ? or(eq(bookings.mobileUserId, mobileUserId), inArray(bookings.providerId, providerIds))
      : eq(bookings.mobileUserId, mobileUserId);
    const [row] = await db
      .select({ booking: bookings, customerName: mobileUsers.displayName })
      .from(bookings)
      .innerJoin(mobileUsers, eq(bookings.mobileUserId, mobileUsers.id))
      .where(and(eq(bookings.id, bookingId), ne(bookings.status, 'awaiting_payment'), access));
    return row
      ? this.mapBookingRow(
          row.booking,
          row.booking.mobileUserId === mobileUserId ? 'customer' : 'provider',
          row.customerName,
        )
      : null;
  }

  async listBookings(
    mobileUserId: string,
    options: {
      status?: BookingStatus | 'upcoming' | 'past';
      category?: Booking['category'];
      filter?: BookingListFilter;
      limit?: number;
      cursor?: string;
    } = {},
  ) {
    const limit = Math.min(options.limit ?? 20, 100);
    const now = new Date();
    const providerIds = await this.providerIdsForUser(mobileUserId);
    const access = providerIds.length
      ? or(eq(bookings.mobileUserId, mobileUserId), inArray(bookings.providerId, providerIds))!
      : eq(bookings.mobileUserId, mobileUserId);
    const conditions = [access, ne(bookings.status, 'awaiting_payment')];
    if (options.cursor) conditions.push(lt(bookings.startsAt, parseCursorDate(options.cursor)));
    if (options.category) conditions.push(eq(bookings.category, options.category));
    if (options.status === 'upcoming') {
      conditions.push(and(gte(bookings.startsAt, now), inArray(bookings.status, ACTIVE_STATUSES))!);
    } else if (options.status === 'past') {
      conditions.push(or(
        lt(bookings.startsAt, now),
        inArray(bookings.status, ['completed', 'cancelled', 'rejected', 'no_show']),
      )!);
    } else if (options.status) conditions.push(eq(bookings.status, options.status));

    if (options.filter === 'online') {
      conditions.push(eq(bookings.serviceMode, 'online'));
    } else if (options.filter === 'on_site') {
      conditions.push(inArray(bookings.serviceMode, ['center', 'home']));
    } else if (options.filter === 'classes') {
      conditions.push(or(
        eq(bookings.category, 'class'),
        sql`${bookings.metadata}->>'bookingType' IN ('class', 'group_session', 'course', 'workshop')`,
      )!);
    }

    const rows = await db
      .select({ booking: bookings, customerName: mobileUsers.displayName })
      .from(bookings)
      .innerJoin(mobileUsers, eq(bookings.mobileUserId, mobileUsers.id))
      .where(and(...conditions))
      .orderBy(desc(bookings.startsAt)).limit(limit + 1);
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);
    const [counts] = await db.select({
      all: sql<number>`count(*)::int`,
      onSite: sql<number>`count(*) filter (where ${bookings.serviceMode} in ('center', 'home'))::int`,
      online: sql<number>`count(*) filter (where ${bookings.serviceMode} = 'online')::int`,
      classes: sql<number>`count(*) filter (where ${bookings.category} = 'class' or ${bookings.metadata}->>'bookingType' in ('class', 'group_session', 'course', 'workshop'))::int`,
    }).from(bookings).where(access);
    return {
      bookings: items.map(({ booking, customerName }) => this.mapBookingRow(
        booking,
        booking.mobileUserId === mobileUserId ? 'customer' : 'provider',
        customerName,
      )),
      nextCursor: hasMore ? items.at(-1)!.booking.startsAt.toISOString() : null,
      counts: counts ?? { all: 0, onSite: 0, online: 0, classes: 0 },
    };
  }

  async updateCustomerDetails(
    bookingId: string,
    mobileUserId: string,
    update: CustomerUpdateBookingRequest,
  ): Promise<Booking | null> {
    const [existing] = await db.select().from(bookings).where(and(
      eq(bookings.id, bookingId),
      eq(bookings.mobileUserId, mobileUserId),
    ));
    if (!existing) return null;
    if (!ACTIVE_STATUSES.includes(existing.status)) {
      throw appError('This booking can no longer be edited', 'invalid_transition', 409);
    }
    const [row] = await db.update(bookings).set({
      detail: { ...existing.detail, ...update.detail },
      updatedAt: new Date(),
    }).where(eq(bookings.id, bookingId)).returning();
    await this.publishChange(row!);
    return this.mapBookingRow(row!, 'customer');
  }

  async cancelBooking(bookingId: string, mobileUserId: string, reason?: string) {
    const row = await db.transaction(async tx => {
      const [existing] = await tx.select().from(bookings).where(and(
        eq(bookings.id, bookingId),
        eq(bookings.mobileUserId, mobileUserId),
      )).for('update');
      if (!existing) return null;
      if (!ACTIVE_STATUSES.includes(existing.status)) {
        throw appError('This booking can no longer be cancelled', 'invalid_transition', 409);
      }
      const cancellationHours = Number(object(existing.metadata).cancellationWindowHours ?? 2);
      if (existing.status !== 'pending' && existing.startsAt.getTime() - Date.now() < cancellationHours * 3_600_000) {
        throw appError(`Confirmed bookings must be cancelled at least ${cancellationHours} hours before they start`, 'cancellation_window_closed', 409);
      }
      const [cancelled] = await tx.update(bookings).set({
        status: 'cancelled',
        cancelledAt: new Date(),
        updatedAt: new Date(),
        metadata: { ...object(existing.metadata), ...(reason ? { cancellationReason: reason } : {}) },
      }).where(eq(bookings.id, bookingId)).returning();
      return syncBookingSettlement(tx, cancelled!);
    });
    if (row?.providerId) {
      await this.notifyProviderOwners(row.providerId, {
        type: 'booking_cancelled',
        title: 'Booking cancelled',
        body: `${object(row.detail).serviceTitle ?? 'A booking'} was cancelled by the customer.`,
        data: { kind: 'booking', bookingId: row.id, providerId: row.providerId, screen: 'BookingDetail' },
      });
    }
    if (row) await this.publishChange(row);
    return row ? this.mapBookingRow(row, 'customer') : null;
  }

  async requestCustomerReschedule(
    bookingId: string,
    mobileUserId: string,
    request: CustomerRescheduleBookingRequest,
  ): Promise<Booking | null> {
    const result = await db.transaction(async tx => {
      const [existing] = await tx.select().from(bookings).where(and(
        eq(bookings.id, bookingId),
        eq(bookings.mobileUserId, mobileUserId),
      )).for('update');
      if (!existing) return null;
      if (!['pending', 'confirmed', 'reschedule_requested'].includes(existing.status)) {
        throw appError('This booking cannot be rescheduled', 'invalid_transition', 409);
      }
      if (!existing.providerId) {
        throw appError('This provider is unavailable', 'provider_unavailable', 409);
      }
      const startsAt = new Date(request.startsAt);
      const endsAt = request.endsAt !== undefined
        ? request.endsAt ? new Date(request.endsAt) : null
        : new Date(startsAt.getTime() + (existing.durationMinutes ?? 60) * 60_000);
      if (startsAt <= new Date() || (endsAt && endsAt <= startsAt)) {
        throw appError('Choose a valid future date and time', 'invalid_schedule', 400);
      }
      const [provider] = await tx.select().from(providers).where(and(
        eq(providers.id, existing.providerId),
        eq(providers.status, 'active'),
      ));
      if (!provider) throw appError('This provider is unavailable', 'provider_unavailable', 409);
      assertWithinProviderHours(
        provider,
        startsAt,
        endsAt ?? new Date(startsAt.getTime() + 60 * 60_000),
      );
      await this.assertNoConflict(
        tx,
        existing.providerId,
        mobileUserId,
        startsAt,
        endsAt ?? new Date(startsAt.getTime() + 60 * 60_000),
        existing.id,
      );
      const [row] = await tx.update(bookings).set({
        status: 'reschedule_requested',
        startsAt,
        endsAt,
        updatedAt: new Date(),
        metadata: {
          ...object(existing.metadata),
          rescheduleRequestedBy: 'customer',
          ...(request.reason ? { customerRescheduleReason: request.reason } : {}),
        },
      }).where(eq(bookings.id, bookingId)).returning();
      return row!;
    });
    if (!result) return null;
    if (result.providerId) {
      await this.notifyProviderOwners(result.providerId, {
        type: 'booking_rescheduled',
        title: 'Customer requested a new time',
        body: `${object(result.detail).serviceTitle ?? 'A booking'} was moved to ${result.startsAt.toLocaleString('en-IN')}.`,
        data: {
          kind: 'booking',
          bookingId: result.id,
          providerId: result.providerId,
          screen: 'BookingDetail',
        },
      });
    }
    await this.publishChange(result);
    return this.mapBookingRow(result, 'customer');
  }

  async actOnProviderBooking(
    mobileUserId: string,
    providerId: string,
    bookingId: string,
    request: ProviderBookingActionRequest,
  ): Promise<Booking> {
    const [membership] = await db.select({ role: providerMemberships.role })
      .from(providerMemberships)
      .where(and(
        eq(providerMemberships.mobileUserId, mobileUserId),
        eq(providerMemberships.providerId, providerId),
        inArray(providerMemberships.role, PROVIDER_ROLES),
      ));
    if (!membership) throw appError('Booking not found', 'not_found', 404);
    const allowed: Record<ProviderBookingActionRequest['action'], string[]> = {
      accept: ['pending', 'reschedule_requested'],
      reject: ['pending', 'reschedule_requested'],
      reschedule: ['pending', 'confirmed', 'reschedule_requested'],
      complete: ['confirmed'],
      no_show: ['confirmed'],
    };
    const nextStatus: BookingStatus =
      request.action === 'accept' ? 'confirmed' :
        request.action === 'reject' ? 'rejected' :
          request.action === 'reschedule' ? 'reschedule_requested' :
            request.action === 'complete' ? 'completed' : 'no_show';
    const result = await db.transaction(async tx => {
      const [existing] = await tx.select().from(bookings).where(and(
        eq(bookings.id, bookingId),
        eq(bookings.providerId, providerId),
      )).for('update');
      if (!existing) throw appError('Booking not found', 'not_found', 404);
      if (!allowed[request.action].includes(existing.status)) {
        throw appError(`Cannot ${request.action} a ${existing.status} booking`, 'invalid_transition', 409);
      }
      const startsAt = request.startsAt ? new Date(request.startsAt) : existing.startsAt;
      const endsAt = request.endsAt !== undefined
        ? request.endsAt ? new Date(request.endsAt) : null
        : request.startsAt
          ? new Date(startsAt.getTime() + (existing.durationMinutes ?? 60) * 60_000)
          : existing.endsAt;
      if (request.action === 'reschedule') {
        if (startsAt <= new Date()) throw appError('Choose a future date and time', 'invalid_schedule', 400);
        const [provider] = await tx.select().from(providers).where(and(
          eq(providers.id, providerId),
          eq(providers.status, 'active'),
        ));
        if (!provider) throw appError('This provider is unavailable', 'provider_unavailable', 409);
        assertWithinProviderHours(
          provider,
          startsAt,
          endsAt ?? new Date(startsAt.getTime() + 60 * 60_000),
        );
        await this.assertNoConflict(
          tx,
          providerId,
          existing.mobileUserId,
          startsAt,
          endsAt ?? new Date(startsAt.getTime() + 60 * 60_000),
          existing.id,
        );
      }
      const [row] = await tx.update(bookings).set({
        status: nextStatus,
        startsAt,
        endsAt,
        updatedAt: new Date(),
        completedAt: nextStatus === 'completed' ? new Date() : existing.completedAt,
        metadata: {
          ...object(existing.metadata),
          ...(request.action === 'reschedule' ? { rescheduleRequestedBy: 'provider' } : {}),
          ...(request.reason ? { providerReason: request.reason } : {}),
        },
      }).where(and(eq(bookings.id, bookingId), eq(bookings.providerId, providerId))).returning();
      return { existing, row: await syncBookingSettlement(tx, row!), startsAt };
    });

    const notification =
      nextStatus === 'confirmed'
        ? { type: 'booking_confirmed' as const, title: 'Booking confirmed', body: 'Your provider accepted the booking.' }
        : nextStatus === 'rejected'
          ? { type: 'booking_rejected' as const, title: 'Booking declined', body: request.reason || 'The provider could not accept this booking.' }
          : nextStatus === 'reschedule_requested'
            ? { type: 'booking_rescheduled' as const, title: 'Booking rescheduled', body: `New time: ${result.startsAt.toLocaleString('en-IN')}` }
            : nextStatus === 'completed'
              ? { type: 'booking_completed' as const, title: 'Booking completed', body: 'Your booking was marked complete.' }
              : { type: 'status_update' as const, title: 'Booking update', body: 'The provider marked this booking as no-show.' };
    await notificationService.notifyUser(result.existing.mobileUserId, {
      ...notification,
      data: { kind: 'booking', bookingId, providerId, screen: 'BookingDetail' },
    });
    await this.publishChange(result.row, [mobileUserId]);
    return this.mapBookingRow(result.row, 'provider');
  }

  async confirmCustomerReschedule(bookingId: string, mobileUserId: string) {
    const row = await db.transaction(async tx => {
      const [existing] = await tx.select().from(bookings).where(and(
        eq(bookings.id, bookingId),
        eq(bookings.mobileUserId, mobileUserId),
      )).for('update');
      if (!existing) return null;
      if (existing.status !== 'reschedule_requested' ||
          object(existing.metadata).rescheduleRequestedBy !== 'provider') {
        throw appError('There is no provider time proposal to accept', 'invalid_transition', 409);
      }
      const [updated] = await tx.update(bookings).set({
        status: 'confirmed',
        updatedAt: new Date(),
        metadata: { ...object(existing.metadata), rescheduleAcceptedAt: new Date().toISOString() },
      }).where(eq(bookings.id, bookingId)).returning();
      return syncBookingSettlement(tx, updated!);
    });
    if (!row) return null;
    if (row.providerId) {
      await this.notifyProviderOwners(row.providerId, {
        type: 'booking_confirmed',
        title: 'New booking time accepted',
        body: `The customer accepted the new time for ${object(row.detail).serviceTitle ?? 'the booking'}.`,
        data: { kind: 'booking', bookingId: row.id, providerId: row.providerId, screen: 'BookingDetail' },
      });
    }
    await this.publishChange(row);
    return this.mapBookingRow(row, 'customer');
  }

  async sendDueReminders(now = new Date()) {
    const until = new Date(now.getTime() + 24 * 60 * 60_000);
    const rows = await db.select().from(bookings).where(and(
      inArray(bookings.status, ['confirmed', 'reschedule_requested']),
      gt(bookings.startsAt, now),
      lte(bookings.startsAt, until),
      isNull(bookings.reminderSentAt),
    )).orderBy(asc(bookings.startsAt)).limit(200);
    let sent = 0;
    for (const row of rows) {
      const [claimed] = await db.update(bookings)
        .set({ reminderSentAt: new Date() })
        .where(and(eq(bookings.id, row.id), isNull(bookings.reminderSentAt)))
        .returning({ id: bookings.id });
      if (!claimed) continue;
      const payload = {
        type: 'booking_reminder' as const,
        title: 'Booking reminder',
        body: `${object(row.detail).serviceTitle ?? 'Your booking'} starts ${row.startsAt.toLocaleString('en-IN')}.`,
        data: { kind: 'booking', bookingId: row.id, providerId: row.providerId, screen: 'BookingDetail' },
      };
      await notificationService.notifyUser(row.mobileUserId, payload);
      if (row.providerId) {
        await this.notifyProviderOwners(row.providerId, {
          ...payload,
          data: {
            ...payload.data,
            screen: 'BookingDetail',
          },
        });
      }
      await this.publishChange(row);
      sent += 1;
    }
    return sent;
  }

  async listBookingsAdmin(filters: {
    userId?: string; providerId?: string; status?: BookingStatus;
    from?: string; to?: string; limit?: number; cursor?: string;
  }): Promise<{ bookings: BookingAdminListItem[]; nextCursor: string | null }> {
    const limit = Math.min(filters.limit ?? 20, 100);
    const conditions = [ne(bookings.status, 'awaiting_payment')];
    if (filters.userId) conditions.push(eq(bookings.mobileUserId, filters.userId));
    if (filters.providerId) conditions.push(eq(bookings.providerId, filters.providerId));
    if (filters.status) conditions.push(eq(bookings.status, filters.status));
    if (filters.from) conditions.push(gte(bookings.startsAt, new Date(filters.from)));
    if (filters.to) conditions.push(lt(bookings.startsAt, new Date(filters.to)));
    if (filters.cursor) conditions.push(lt(bookings.startsAt, parseCursorDate(filters.cursor)));
    const rows = await db.select({ booking: bookings, user: mobileUsers, provider: providers })
      .from(bookings)
      .innerJoin(mobileUsers, eq(bookings.mobileUserId, mobileUsers.id))
      .leftJoin(providers, eq(bookings.providerId, providers.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(bookings.startsAt)).limit(limit + 1);
    const items = rows.slice(0, limit);
    return {
      bookings: items.map(({ booking, user, provider }) => ({
        ...this.mapBookingRow(booking),
        userName: user.displayName,
        userPhone: user.phone,
        providerName: provider?.name ?? null,
      })),
      nextCursor: rows.length > limit ? items.at(-1)!.booking.startsAt.toISOString() : null,
    };
  }

  async getBookingAdmin(bookingId: string): Promise<BookingAdminListItem | null> {
    const [row] = await db.select({ booking: bookings, user: mobileUsers, provider: providers })
      .from(bookings)
      .innerJoin(mobileUsers, eq(bookings.mobileUserId, mobileUsers.id))
      .leftJoin(providers, eq(bookings.providerId, providers.id))
      .where(and(eq(bookings.id, bookingId), ne(bookings.status, 'awaiting_payment')));
    return row ? {
      ...this.mapBookingRow(row.booking),
      userName: row.user.displayName,
      userPhone: row.user.phone,
      providerName: row.provider?.name ?? null,
    } : null;
  }

  async updateBookingAdmin(bookingId: string, update: UpdateBookingRequest) {
    const row = await db.transaction(async tx => {
      const [existing] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for('update');
      if (!existing) return null;
      const [gateway] = await tx.select({ id: checkouts.id }).from(checkouts).where(eq(checkouts.purchaseId, bookingId));
      if (existing.status === 'awaiting_payment' ||
          (gateway && (update.amount !== undefined || update.paymentStatus !== undefined))) {
        throw appError('Use Payments to reconcile Razorpay bookings.', 'settlement_required', 409);
      }
      const history = (bookingSettlementsEnabled() || existing.creditStatus || ['paid', 'refunded'].includes(existing.paymentStatus))
        ? await bookingSettlementHistory(bookingId, tx)
        : undefined;
      if ((existing.creditStatus || history?.length) && (update.amount !== undefined || update.paymentStatus !== undefined)) {
        throw appError('Use booking settlements to record verified payments and reversals.', 'settlement_required', 409);
      }
      const values: Partial<typeof bookings.$inferInsert> = { updatedAt: new Date() };
      if (update.startsAt) values.startsAt = new Date(update.startsAt);
      if (update.endsAt !== undefined) values.endsAt = update.endsAt ? new Date(update.endsAt) : null;
      if (update.status) {
        values.status = update.status;
        if (update.status === 'completed') values.completedAt = existing.completedAt ?? new Date();
        if (update.status === 'cancelled') values.cancelledAt = existing.cancelledAt ?? new Date();
      }
      if (update.amount !== undefined) values.amount = update.amount;
      if (update.paymentStatus) values.paymentStatus = update.paymentStatus;
      if (update.detail) values.detail = { ...existing.detail, ...update.detail };
      if (update.metadata) values.metadata = update.metadata;
      const [updated] = await tx.update(bookings).set(values).where(eq(bookings.id, bookingId)).returning();
      return syncBookingSettlement(tx, updated!, history);
    });
    if (row) await this.publishChange(row);
    return row ? this.mapBookingRow(row) : null;
  }

  private mapBookingRow(
    row: typeof bookings.$inferSelect,
    viewerRole: Booking['viewerRole'] = 'customer',
    customerName?: string,
  ): Booking {
    const legacyStatus: Record<string, BookingStatus> = {
      provider_assigned: 'confirmed',
      on_the_way: 'confirmed',
      in_progress: 'confirmed',
    };
    const metadata = object(row.metadata);
    const rawType = typeof metadata.bookingType === 'string'
      ? metadata.bookingType
      : row.category;
    const supportedTypes: Booking['bookingType'][] = [
      'appointment', 'class', 'group_session', 'course', 'workshop',
      'home_service', 'lab', 'event', 'hospital', 'other',
    ];
    const bookingType = supportedTypes.includes(rawType as Booking['bookingType'])
      ? rawType as Booking['bookingType']
      : 'other';
    return {
      id: row.id,
      mobileUserId: row.mobileUserId,
      providerId: row.providerId,
      categoryId: row.categoryId,
      category: row.category as Booking['category'],
      bookingMode: row.serviceMode === 'online' ? 'online' : 'on_site',
      bookingType,
      viewerRole,
      ...(customerName ? { customerName } : {}),
      status: legacyStatus[row.status] ?? row.status as Booking['status'],
      serviceMode: row.serviceMode as Booking['serviceMode'],
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt?.toISOString() ?? null,
      durationMinutes: row.durationMinutes,
      amount: row.amount,
      paymentStatus: row.paymentStatus as Booking['paymentStatus'],
      ...(row.creditDiscountPaise && row.creditPayablePaise !== null &&
          row.creditStatus && row.creditReservationExpiresAt ? {
        credits: {
          discountPaise: row.creditDiscountPaise,
          payablePaise: row.creditPayablePaise,
          status: row.creditStatus === 'reserved' && row.creditReservationExpiresAt <= new Date()
            ? 'released' : row.creditStatus,
          expiresAt: row.creditReservationExpiresAt.toISOString(),
        },
      } : {}),
      detail: row.detail as Booking['detail'],
      metadata: row.metadata as Booking['metadata'],
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
    };
  }
}

export const bookingService = new BookingService();

let reminderTimer: ReturnType<typeof setInterval> | null = null;
export function startBookingReminderJob() {
  if (reminderTimer) return;
  const run = () => bookingService.sendDueReminders().catch(error => {
    console.error('[BookingService] reminder job failed', error);
  });
  void run();
  reminderTimer = setInterval(run, 60 * 60_000);
  reminderTimer.unref?.();
}
