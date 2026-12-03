import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { it } from 'node:test';
import type { Booking, BookingCreditPreview, MobileLoginResponse } from '@anticlock/contracts';

const testDatabase = process.env.KNOCK_REFERRAL_BOOKING_TEST_DATABASE_URL;

it('attributes verified signup, qualifies only on settlement, and redeems or restores credits', {
  skip: !testDatabase,
}, async () => {
  assert.ok(testDatabase);
  assert.match(new URL(testDatabase).hostname, /^(localhost|127\.0\.0\.1)$/, 'Use a disposable local database.');
  process.env.DATABASE_URL = testDatabase;
  process.env.NODE_ENV = 'test';
  process.env.KNOCK_REFERRALS_ENABLED = 'true';
  process.env.KNOCK_BOOKING_SETTLEMENTS_ENABLED = 'true';
  process.env.REDIS_URL = '';
  process.env.STREAM_API_KEY = '';
  process.env.STREAM_API_SECRET = '';

  const { Hono } = await import('hono');
  const { eq } = await import('drizzle-orm');
  const { db, sql } = await import('../db/client.js');
  const schema = await import('../db/schema.js');
  const { createAuthRoutes } = await import('./auth.js');
  const { bookingAdminRoutes, bookingMobileRoutes } = await import('./bookings.js');
  const { referralAdminRoutes, referralRoutes } = await import('./referrals.js');
  const { providerMobileRoutes } = await import('./provider.js');
  const { usernameSetupGate } = await import('../middleware/usernameSetupGate.js');
  const { DevWhitelistOtpProvider } = await import('../lib/otp/devWhitelistProvider.js');
  const { signToken } = await import('../lib/auth.js');
  const { runReferralJob } = await import('../referrals/ReferralService.js');
  const { istDate } = await import('../provider/businessAvailability.js');

  const fixturePhone = (prefix: string) => `+91${prefix}${randomInt(10_000_000, 100_000_000)}`;
  const aPhone = fixturePhone('98');
  const bPhone = fixturePhone('97');
  const badCodePhone = fixturePhone('96');
  let otpNow = Date.now();
  const otp = new DevWhitelistOtpProvider([aPhone, bPhone, badCodePhone], () => true, () => otpNow);
  const app = new Hono();
  app.use('*', usernameSetupGate);
  app.route('/auth', createAuthRoutes({ otpProvider: otp }));
  app.route('/v1/bookings', bookingMobileRoutes);
  app.route('/v1/referrals', referralRoutes);
  app.route('/v1/provider', providerMobileRoutes);
  app.route('/admin/bookings', bookingAdminRoutes);
  app.route('/admin/referrals', referralAdminRoutes);

  async function call<T>(path: string, status: number, method = 'GET', body?: unknown, token?: string) {
    const response = await app.request(path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const responseText = await response.text();
    assert.equal(response.status, status, `${method} ${path}: ${responseText}`);
    return (responseText ? JSON.parse(responseText) : undefined) as T;
  }

  type Signup = MobileLoginResponse & { referral?: { status: string } };
  type Rewards = {
    availablePaise: number;
    pendingPaise: number;
    activity: { status: string }[];
    history: { kind: string; amountPaise: number }[];
  };
  async function signup(phone: string, referralCode?: string) {
    const { requestId } = await call<{ requestId: string }>('/auth/mobile/otp/send', 200, 'POST', { phone });
    const request = { phone, requestId, code: '123456', referralCode };
    const session = await call<Signup>('/auth/mobile/otp/verify', 200, 'POST', request);
    await call('/auth/mobile/otp/verify', 400, 'POST', request);
    return session;
  }
  const rewards = (token: string) => call<Rewards>('/v1/referrals/rewards', 200, 'GET', undefined, token);

  try {
    const suffix = randomUUID().slice(0, 8);
    const a = await signup(aPhone);
    await call('/auth/mobile/username', 200, 'PUT', { username: `ref_a_${suffix}` }, a.token);
    assert.equal((await call<{ enabled: boolean }>('/v1/referrals/offer', 200, 'GET', undefined, a.token)).enabled, true);

    const categoryId = 'health.physiotherapist';
    const [category] = await db.update(schema.serviceCategories).set({ status: 'published' })
      .where(eq(schema.serviceCategories.id, categoryId)).returning();
    assert.ok(category, 'Apply the workspace migrations to the disposable database first.');
    const [admin] = await db.insert(schema.users).values({
      email: `referrals-${suffix}@example.test`, name: 'Referral fixture admin', passwordHash: 'unused',
    }).returning();
    await db.insert(schema.roles).values({ id: 'super_admin', name: 'Super Admin' }).onConflictDoNothing();
    await db.insert(schema.userRoles).values({ userId: admin!.id, roleId: 'super_admin' });
    const adminToken = await signToken({ sub: admin!.id, email: admin!.email, name: admin!.name, roles: ['super_admin'], kind: 'admin' });
    const { campaign } = await call<{ campaign: { id: string } }>('/admin/referrals/campaigns', 201, 'POST', {
      name: 'Test launch offer', paused: false, referrerRewardPaise: 5000, newUserRewardPaise: 2500,
      qualificationDays: 30, creditExpiryDays: 90, minimumPaidPaise: 10000, eligibleCategoryIds: [categoryId],
      refundHoldHours: 24, perUserCap: 1, budgetPaise: 7500, startsAt: new Date(Date.now() - 1000).toISOString(), endsAt: null,
    }, adminToken);

    const offer = await call<{ code: string; inviteUrl: string }>('/v1/referrals/offer', 200, 'GET', undefined, a.token);
    assert.equal(new URL(offer.inviteUrl).pathname, `/r/${offer.code}`);
    await call(`/v1/referrals/public/${offer.code}/open`, 204, 'POST');
    assert.equal((await rewards(a.token)).activity.length, 0);
    const b = await signup(bPhone, offer.code);
    assert.equal(b.referral?.status, 'accepted');
    await call('/auth/mobile/username', 200, 'PUT', { username: `ref_b_${suffix}` }, b.token);
    assert.equal((await rewards(a.token)).activity[0]?.status, 'waiting_for_booking');
    assert.equal((await signup(badCodePhone, 'BAD!')).referral?.status, 'invalid');
    otpNow += 65_000;
    assert.equal((await signup(bPhone, offer.code)).referral?.status, 'ineligible');

    await call(`/admin/referrals/campaigns/${campaign.id}`, 200, 'PATCH', { paused: true }, adminToken);
    const [provider] = await db.insert(schema.providers).values({
      mobileUserId: a.user.id, providerKind: 'business', name: 'Referral test provider',
      publicProfile: {
        common: {
          services: { atLocation: true },
          availability: {
            workingDays: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
            openingTime: '09:00', closingTime: '17:00',
          },
        },
      },
    }).returning();
    await db.insert(schema.providerMemberships).values({ providerId: provider!.id, mobileUserId: a.user.id, role: 'owner' });
    await db.insert(schema.providerServiceOfferings).values({
      providerId: provider!.id, categoryId, pricingStartsAt: 300,
      metadata: {
        durationMinutes: 60, modes: ['center'],
        serviceDetails: {
          templateId: 'physiotherapy', version: 1, pricingType: 'fixed', action: 'book',
          facts: { focusAreas: 'Fixture', qualification: 'Fixture' },
        },
      },
    });
    const query = new URLSearchParams({ providerId: provider!.id, categoryId, serviceMode: 'center' });
    const createBooking = (hour: string, creditQuote?: { discountPaise: number; payablePaise: number }) =>
      call<{ booking: Booking }>('/v1/bookings', 201, 'POST', {
        providerId: provider!.id, categoryId, category: 'appointment', serviceMode: 'center',
        startsAt: new Date(`${istDate(new Date(Date.now() + 86_400_000))}T${hour}:00+05:30`).toISOString(),
        durationMinutes: 60, amount: 1, detail: { serviceTitle: 'Fixture service' }, creditQuote,
      }, b.token);
    const action = (bookingId: string, name: string) =>
      call(`/v1/provider/businesses/${provider!.id}/bookings/${bookingId}/action`, 200, 'POST', { action: name }, a.token);
    const settle = (bookingId: string, body: object, status = 201) =>
      call(`/admin/bookings/${bookingId}/settlements`, status, 'POST', body, adminToken);
    const settlement = (type: 'payment' | 'refund' | 'chargeback' | 'failure', amountPaise: number) => ({
      reference: randomUUID(), type, amountPaise, occurredAt: new Date().toISOString(), reason: 'Verified test receipt',
    });

    const first = (await createBooking('10:00')).booking;
    assert.equal(first.amount, 300);
    await action(first.id, 'accept');
    await action(first.id, 'complete');
    await call(`/admin/bookings/${first.id}`, 200, 'PATCH', { paymentStatus: 'paid' }, adminToken);
    assert.equal((await rewards(b.token)).activity[0]?.status, 'waiting_for_booking');
    const payment = settlement('payment', 30000);
    await settle(first.id, payment);
    await settle(first.id, payment, 200);
    await settle(first.id, { ...payment, amountPaise: 20000 }, 409);
    assert.equal((await rewards(a.token)).pendingPaise, 5000);
    assert.equal((await rewards(b.token)).pendingPaise, 2500);
    await runReferralJob();
    assert.equal((await rewards(b.token)).availablePaise, 0);
    const afterHold = new Date(Date.now() + 25 * 3_600_000);
    await runReferralJob(afterHold);
    await runReferralJob(afterHold);
    assert.equal((await rewards(a.token)).availablePaise, 5000);
    assert.equal((await rewards(b.token)).availablePaise, 2500);

    const quote = await call<BookingCreditPreview>(`/v1/bookings/credit-preview?${query}`, 200, 'GET', undefined, b.token);
    assert.deepEqual([quote.eligible, quote.discountPaise, quote.payablePaise], [true, 2500, 27500]);
    const second = (await createBooking('12:00', { discountPaise: 2500, payablePaise: 27500 })).booking;
    assert.equal(second.credits?.status, 'reserved');
    assert.equal((await rewards(b.token)).availablePaise, 0);
    await settle(second.id, settlement('payment', 27500));
    const paid = await call<{ booking: Booking }>(`/v1/bookings/${second.id}`, 200, 'GET', undefined, b.token);
    assert.equal(paid.booking.credits?.status, 'applied');
    assert.ok((await rewards(b.token)).history.some(entry => entry.kind === 'redemption'));
    await settle(second.id, settlement('refund', 27500));
    assert.equal((await rewards(b.token)).availablePaise, 2500);

    const third = (await createBooking('14:00', { discountPaise: 2500, payablePaise: 27500 })).booking;
    await call(`/v1/bookings/${third.id}/cancel`, 200, 'POST', {}, b.token);
    assert.equal((await rewards(b.token)).availablePaise, 2500);

    const fourth = (await createBooking('15:00', { discountPaise: 2500, payablePaise: 27500 })).booking;
    await settle(fourth.id, settlement('failure', 0));
    const failed = await call<{ booking: Booking }>(`/v1/bookings/${fourth.id}`, 200, 'GET', undefined, b.token);
    assert.equal(failed.booking.paymentStatus, 'failed');
    assert.equal(failed.booking.credits?.status, 'released');
    assert.equal((await rewards(b.token)).availablePaise, 2500);

    await settle(first.id, settlement('refund', 5000));
    assert.equal((await rewards(a.token)).availablePaise, 5000);
    await settle(first.id, settlement('chargeback', 25000));
    assert.equal((await rewards(a.token)).availablePaise, 0);
    assert.equal((await rewards(b.token)).availablePaise, 0);
    assert.equal((await rewards(a.token)).activity[0]?.status, 'ineligible');
  } finally {
    await sql.end({ timeout: 5 });
  }
});
