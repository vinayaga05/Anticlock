import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';
import { eq, inArray, sql as statement } from 'drizzle-orm';

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

test('Knock referral program reserves budget, issues one reward per beneficiary and settles credits atomically',
  { skip: !databaseUrl, timeout: 60_000 }, async () => {
    process.env.DATABASE_URL = databaseUrl;
    process.env.KNOCK_REFERRALS_ENABLED = 'true';
    const { db, sql } = await import('../db/client.js');
    const schema = await import('../db/referralSchema.js');
    const { auditLogs, mobileUsers, notifications, serviceCategories } = await import('../db/schema.js');
    const refs = await import('../referrals/ReferralService.js');
    const admin = await import('../referrals/ReferralAdminService.js');
    const { referralRoutes } = await import('./referrals.js');
    const app = new Hono().route('/v1/referrals', referralRoutes);
    const [category] = await db.select({ id: serviceCategories.id }).from(serviceCategories).limit(1);
    assert.ok(category, 'test database must contain the migrated service catalog');

    const referrer = randomUUID();
    const firstFriend = randomUUID();
    const secondFriend = randomUUID();
    const thirdFriend = randomUUID();
    const fourthFriend = randomUUID();
    const users = [referrer, firstFriend, secondFriend, thirdFriend, fourthFriend];
    const code = randomBytes(6).toString('hex').toUpperCase();
    const campaignId = randomUUID();
    const qualifying = randomUUID();
    const cancelled = randomUUID();
    const checkouts = [randomUUID(), randomUUID(), randomUUID()];
    const start = new Date(Date.now() - 2_000);
    const hour = 3_600_000;
    const day = 24 * hour;

    try {
      await db.insert(mobileUsers).values(users.map(id => ({ id, phone: 'referral-fixture-' + id, displayName: 'Test Account' })));
      await db.insert(schema.referralCampaigns).values({
        id: campaignId, name: 'Referral integration test', paused: false, startsAt: start,
        referrerRewardPaise: 5000, newUserRewardPaise: 2500, qualificationDays: 30,
        creditExpiryDays: 90, minimumPaidPaise: 10_000, eligibleCategoryIds: [category.id],
        refundHoldHours: 24, perUserCap: 2, budgetPaise: 7500,
      });
      await db.insert(schema.referralCodes).values({ campaignId, ownerId: referrer, code });

      const publicOffer = await app.request('/v1/referrals/public/' + code.toLowerCase());
      assert.equal(publicOffer.status, 200);
      assert.equal(publicOffer.headers.get('cache-control'), 'no-store');
      const publicData = await publicOffer.json();
      assert.deepEqual(Object.keys(publicData).sort(), ['enabled', 'offer', 'valid']);
      assert.ok(publicData.valid);
      assert.equal(publicData.offer.newUserRewardPaise, 2500);
      assert.equal((await app.request('/v1/referrals/rewards')).status, 401);
      await refs.recordOpen(code);

      const attribute = (userId: string, value = code) => db.transaction(tx => refs.attributeReferral(tx, userId, value));
      assert.equal((await attribute(referrer)).status, 'ineligible');
      assert.equal((await attribute(firstFriend, 'INVALIDCODE')).status, 'invalid');
      const entrants = [firstFriend, secondFriend];
      const claimAttempts = await Promise.all(entrants.map(id => attribute(id)));
      const accepted = claimAttempts.findIndex(result => result.status === 'accepted');
      assert.ok(accepted >= 0);
      const newUserId = entrants[accepted];
      assert.equal(claimAttempts[1 - accepted].status, 'unavailable');
      const [claim] = await db.select().from(schema.referralClaims).where(eq(schema.referralClaims.newUserId, newUserId));
      assert.equal((await attribute(newUserId)).status, 'accepted');
      const [reserved] = await db.select().from(schema.referralCampaigns).where(eq(schema.referralCampaigns.id, campaignId));
      assert.equal(reserved.reservedPaise, 7500);
      assert.equal((await refs.myReferralRewards(referrer)).activity[0].status, 'waiting_for_booking');

      // A paused campaign refuses new claims; accepted claims keep the original terms.
      await admin.updateReferralCampaign(randomUUID(), campaignId, { paused: true, newUserRewardPaise: 3100 });
      assert.equal((await attribute(thirdFriend)).status, 'unavailable');
      const completedAt = new Date();
      const booking = {
        bookingId: qualifying, userId: newUserId, categoryId: category.id, completedAt,
        paidAt: completedAt, netPaidPaise: 16_000, status: 'completed',
      };
      const reconcile = (value: Parameters<typeof refs.reconcileReferralBooking>[1]) =>
        db.transaction(tx => refs.reconcileReferralBooking(tx, value));

      await reconcile({ ...booking, bookingId: cancelled });
      await reconcile({ ...booking, bookingId: cancelled, status: 'cancelled', netPaidPaise: 0 });
      assert.equal((await refs.myReferralRewards(referrer)).activity[0].status, 'waiting_for_booking');
      await reconcile({ ...booking, paidAt: null });
      assert.equal((await refs.myReferralRewards(referrer)).pendingPaise, 0);
      await reconcile(booking);
      await reconcile(booking);
      const pending = await Promise.all([refs.myReferralRewards(referrer), refs.myReferralRewards(newUserId)]);
      assert.deepEqual(pending.map(wallet => wallet.pendingPaise), [5000, 2500]);
      assert.deepEqual(pending.map(wallet => wallet.availablePaise), [0, 0]);
      assert.ok(pending.every(wallet => wallet.activity[0].status === 'processing'));
      assert.deepEqual(Object.keys(pending[0].activity[0]).sort(),
        ['amountPaise', 'availableAt', 'createdAt', 'id', 'qualifiesBy', 'role', 'status', 'updatedAt']);

      await refs.runReferralJob(new Date(completedAt.getTime() + hour));
      assert.equal((await refs.myReferralRewards(referrer)).availablePaise, 0);
      await refs.runReferralJob(new Date(completedAt.getTime() + day + 1_000));
      await refs.runReferralJob(new Date(completedAt.getTime() + day + 1_000));
      assert.equal((await refs.myReferralRewards(referrer)).availablePaise, 5000);
      assert.equal((await refs.myReferralRewards(newUserId)).availablePaise, 2500);
      const notices = await db.select().from(notifications)
        .where(statement`${notifications.data}->>'claimId' = ${claim.id}`);
      assert.deepEqual(new Set(notices.map(row => row.mobileUserId)), new Set([referrer, newUserId]));
      assert.equal(notices.length, 2);

      const otherCategory = await refs.previewCheckoutCredits({ userId: referrer, categoryId: 'outside-category', amountPaise: 4000 });
      assert.equal(otherCategory.eligible, false);
      const hold = (bookingId: string) => db.transaction(tx => refs.reserveCheckoutCredits(tx, {
        userId: referrer, bookingId, categoryId: category.id, amountPaise: 4000,
      }));
      const results = await Promise.all(checkouts.slice(0, 2).map(hold));
      assert.deepEqual(results.map(result => result.discountPaise).sort((a, b) => a - b), [1000, 4000]);
      const heldWallet = await refs.myReferralRewards(referrer);
      assert.equal(heldWallet.availablePaise, 0);
      assert.equal(heldWallet.history.find(entry => entry.kind === 'grant')?.status, 'reserved');
      const largerHold = results[0].discountPaise === 4000 ? 0 : 1;
      const settledCheckout = checkouts[largerHold];
      const releasedCheckout = checkouts[1 - largerHold];
      assert.equal(await db.transaction(tx => refs.finalizeCheckoutCredits(tx, settledCheckout)), 4000);
      assert.equal(await db.transaction(tx => refs.finalizeCheckoutCredits(tx, settledCheckout)), 4000);
      await db.transaction(tx => refs.releaseCheckoutCredits(tx, releasedCheckout));
      assert.equal(await db.transaction(tx => refs.restoreCheckoutCredits(tx, settledCheckout, 1000)), 1000);
      assert.equal(await db.transaction(tx => refs.restoreCheckoutCredits(tx, settledCheckout, 1000)), 0);
      assert.equal((await refs.myReferralRewards(referrer)).availablePaise, 2000);

      const expiredHold = await hold(checkouts[2]);
      await db.update(schema.referralCreditReservations).set({ expiresAt: new Date(Date.now() - 1_000) })
        .where(eq(schema.referralCreditReservations.bookingId, checkouts[2]));
      await assert.rejects(db.transaction(tx => refs.finalizeCheckoutCredits(tx, checkouts[2])), { code: 'checkout_credits_expired' });
      await refs.runReferralJob();
      assert.equal((await refs.myReferralRewards(referrer)).availablePaise, 2000);
      assert.equal(expiredHold.discountPaise, 2000);

      await reconcile({ ...booking, netPaidPaise: 12_000 });
      assert.equal((await refs.myReferralRewards(referrer)).activity[0].status, 'rewarded');
      await reconcile({ ...booking, netPaidPaise: 0, chargeback: true });
      await reconcile({ ...booking, netPaidPaise: 0, chargeback: true });
      const adjusted = await refs.myReferralRewards(referrer);
      assert.equal(adjusted.availablePaise, 0);
      assert.equal(adjusted.activity[0].status, 'ineligible');
      assert.equal((await refs.myReferralRewards(newUserId)).availablePaise, 0);
      assert.ok(adjusted.history.some(entry => entry.kind === 'adjustment' && entry.amountPaise === -2000));
      const details = await admin.referralClaimDetails(claim.id);
      assert.equal((await admin.findReferralClaims(cancelled)).claims[0].id, claim.id);
      assert.equal(details.ledger.filter(row => row.kind === 'grant').length, 2);
      assert.equal(details.audit.filter(row => row.type === 'reward_issued').length, 1);
      assert.equal(details.audit.filter(row => row.type === 'reward_adjusted').length, 1);
      const metrics = await admin.referralMetrics(campaignId);
      assert.equal(metrics.opens, 1);
      assert.equal(metrics.verifiedSignups, 1);
      assert.equal(metrics.qualifyingBookings, 1);
      assert.equal(metrics.refundedBookings, 1);
      assert.equal(metrics.issuedPaise, 7500);
      assert.equal(metrics.redeemedPaise, 3000);

      const [issued] = await db.select().from(schema.referralCampaigns).where(eq(schema.referralCampaigns.id, campaignId));
      assert.equal(issued.reservedPaise, 0);
      assert.equal(issued.issuedPaise, 7500);
      await admin.updateReferralCampaign(randomUUID(), campaignId, {
        paused: false, budgetPaise: 15_000, newUserRewardPaise: 2500,
      });
      assert.equal((await attribute(thirdFriend)).status, 'accepted');
      const [secondClaim] = await db.select().from(schema.referralClaims).where(eq(schema.referralClaims.newUserId, thirdFriend));
      await db.update(schema.referralClaims).set({ qualifiesBy: new Date(Date.now() - 1_000) })
        .where(eq(schema.referralClaims.id, secondClaim.id));
      await refs.runReferralJob();
      assert.equal((await refs.myReferralRewards(thirdFriend)).activity[0].status, 'expired');
      const [released] = await db.select().from(schema.referralCampaigns).where(eq(schema.referralCampaigns.id, campaignId));
      assert.equal(released.reservedPaise, 0);

      const lateFriend = entrants[1 - accepted];
      assert.equal((await attribute(lateFriend)).status, 'accepted');
      await admin.updateReferralCampaign(randomUUID(), campaignId, { budgetPaise: 22_500 });
      // The first claim's already issued credits still count toward the cap after a reversal.
      assert.equal((await attribute(fourthFriend)).status, 'unavailable');
      const secondCompletedAt = new Date();
      await reconcile({ ...booking, bookingId: randomUUID(), userId: lateFriend,
        paidAt: secondCompletedAt, completedAt: secondCompletedAt });
      await refs.runReferralJob(new Date(secondCompletedAt.getTime() + day + 1_000));
      assert.equal((await refs.myReferralRewards(lateFriend)).availablePaise, 2500);
      await db.update(schema.referralCreditLots).set({ expiresAt: new Date(Date.now() - 1_000) })
        .where(eq(schema.referralCreditLots.userId, lateFriend));
      assert.equal((await refs.previewCheckoutCredits({ userId: lateFriend, categoryId: category.id, amountPaise: 4000 })).eligible, false);
      await refs.runReferralJob();
      await refs.runReferralJob();
      const expiredWallet = await refs.myReferralRewards(lateFriend);
      assert.equal(expiredWallet.availablePaise, 0);
      assert.equal(expiredWallet.history.find(entry => entry.kind === 'grant')?.status, 'expired');
      assert.deepEqual(expiredWallet.history.filter(entry => entry.kind === 'expiration').map(entry => entry.amountPaise), [-2500]);
    } finally {
      await db.delete(schema.referralCreditAllocations)
        .where(inArray(schema.referralCreditAllocations.reservationBookingId, checkouts));
      await db.delete(schema.referralCreditReservations).where(inArray(schema.referralCreditReservations.bookingId, checkouts));
      for (const { id } of await db.select({ id: schema.referralClaims.id }).from(schema.referralClaims)
        .where(eq(schema.referralClaims.campaignId, campaignId))) {
        await db.delete(schema.referralCreditLedger).where(statement`${schema.referralCreditLedger.lotId} in (
          select ${schema.referralCreditLots.id} from ${schema.referralCreditLots} where ${schema.referralCreditLots.claimId} = ${id}::uuid
        )`);
        await db.delete(schema.referralCreditLots).where(eq(schema.referralCreditLots.claimId, id));
        await db.delete(schema.referralAudit).where(eq(schema.referralAudit.claimId, id));
        await db.delete(schema.referralBookingFacts).where(eq(schema.referralBookingFacts.claimId, id));
        await db.delete(schema.referralClaims).where(eq(schema.referralClaims.id, id));
      }
      await db.delete(schema.referralAnalytics).where(eq(schema.referralAnalytics.campaignId, campaignId));
      await db.delete(schema.referralCodes).where(eq(schema.referralCodes.code, code));
      await db.delete(schema.referralCampaigns).where(eq(schema.referralCampaigns.id, campaignId));
      await db.delete(auditLogs).where(eq(auditLogs.entityId, campaignId));
      await db.delete(mobileUsers).where(inArray(mobileUsers.id, users));
      await sql.end({ timeout: 5 });
    }
  });
