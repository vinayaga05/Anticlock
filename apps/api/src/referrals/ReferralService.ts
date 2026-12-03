import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import {
  referralAnalytics, referralAudit, referralBookingFacts, referralCampaigns, referralClaims,
  referralCodes, referralCreditLedger, referralCreditLots, type ReferralOffer,
} from '../db/referralSchema.js';
import { mobileUsers } from '../db/schema.js';
import { notificationService } from '../notifications/NotificationService.js';
import {
  creditHistory, currentCreditBalance, expireCheckoutHoldsAndLots, lockCreditWallets, revokeClaimCredits,
} from './CheckoutCredits.js';
import {
  campaignOffer, canUseCode, daysAfter, hoursAfter, inviteUrl, referralsEnabled,
  type ReferralDb, type ReferralTransaction, type ShareChannel,
} from './referralPolicy.js';

export { referralsEnabled } from './referralPolicy.js';
export {
  finalizeCheckoutCredits, previewCheckoutCredits, releaseCheckoutCredits, reserveCheckoutCredits,
  restoreCheckoutCredits, type CheckoutCreditHold,
} from './CheckoutCredits.js';

type Claim = typeof referralClaims.$inferSelect;
type Campaign = typeof referralCampaigns.$inferSelect;

function acceptsClaims(campaign: Campaign, at: Date) {
  return !campaign.paused && campaign.startsAt <= at && (!campaign.endsAt || campaign.endsAt > at)
    && campaign.budgetPaise - campaign.issuedPaise - campaign.reservedPaise
      >= campaign.newUserRewardPaise + campaign.referrerRewardPaise;
}

async function currentCampaign(at: Date) {
  const [campaign] = await db.select().from(referralCampaigns)
    .where(and(eq(referralCampaigns.paused, false), lte(referralCampaigns.startsAt, at),
      or(isNull(referralCampaigns.endsAt), gt(referralCampaigns.endsAt, at)),
      sql`${referralCampaigns.budgetPaise} - ${referralCampaigns.issuedPaise} - ${referralCampaigns.reservedPaise}
        >= ${referralCampaigns.newUserRewardPaise} + ${referralCampaigns.referrerRewardPaise}`))
    .orderBy(desc(referralCampaigns.startsAt), desc(referralCampaigns.createdAt), desc(referralCampaigns.id)).limit(1);
  return campaign;
}

async function atReferrerCap(dao: ReferralDb, campaign: Campaign, ownerId: string) {
  const [count] = await dao.select({ count: sql<number>`count(*)::int` }).from(referralClaims)
    .where(and(eq(referralClaims.campaignId, campaign.id), eq(referralClaims.referrerId, ownerId),
      sql`(${referralClaims.status} in ('waiting_for_booking', 'processing', 'rewarded')
        or exists (select 1 from ${referralCreditLots} where ${referralCreditLots.claimId} = ${referralClaims.id}))`));
  return count.count >= campaign.perUserCap;
}

async function campaignForCode(rawCode: string) {
  if (!canUseCode(rawCode)) return undefined;
  const [row] = await db.select({ code: referralCodes, campaign: referralCampaigns })
    .from(referralCodes)
    .innerJoin(referralCampaigns, eq(referralCampaigns.id, referralCodes.campaignId))
    .innerJoin(mobileUsers, and(eq(mobileUsers.id, referralCodes.ownerId), eq(mobileUsers.isActive, true)))
    .where(eq(referralCodes.code, rawCode.trim().toUpperCase()));
  return row;
}

export async function publicCampaign() {
  const enabled = referralsEnabled();
  const campaign = enabled ? await currentCampaign(new Date()) : undefined;
  return { enabled, offer: campaign ? campaignOffer(campaign) : null };
}

export async function publicReferral(rawCode: string) {
  const enabled = referralsEnabled();
  const row = enabled ? await campaignForCode(rawCode) : undefined;
  const valid = Boolean(row?.code.ownerId && acceptsClaims(row.campaign, new Date())
    && !await atReferrerCap(db, row.campaign, row.code.ownerId));
  return { enabled, valid, offer: valid && row ? campaignOffer(row.campaign) : null };
}

async function getOrCreateCode(campaignId: string, ownerId: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const [existing] = await db.select({ code: referralCodes.code }).from(referralCodes)
      .where(and(eq(referralCodes.campaignId, campaignId), eq(referralCodes.ownerId, ownerId)));
    if (existing) return existing.code;
    const code = randomBytes(6).toString('hex').toUpperCase();
    const [issued] = await db.insert(referralCodes).values({ campaignId, ownerId, code })
      .onConflictDoNothing().returning({ code: referralCodes.code });
    if (issued) return issued.code;
  }
  throw new Error('Unable to allocate unique referral code');
}

export async function myReferralOffer(userId: string) {
  const enabled = referralsEnabled();
  const campaign = enabled ? await currentCampaign(new Date()) : undefined;
  const offer = campaign ? campaignOffer(campaign) : null;
  if (!campaign || await atReferrerCap(db, campaign, userId)) {
    return { enabled, offer, code: null, inviteUrl: null };
  }
  const code = await getOrCreateCode(campaign.id, userId);
  return { enabled, offer, code, inviteUrl: inviteUrl(code) };
}

export async function recordShare(userId: string, channel: ShareChannel) {
  if (!referralsEnabled()) return;
  const campaign = await currentCampaign(new Date());
  if (!campaign) return;
  const [code] = await db.select().from(referralCodes)
    .where(and(eq(referralCodes.campaignId, campaign.id), eq(referralCodes.ownerId, userId)));
  if (code) await db.insert(referralAnalytics).values({ campaignId: campaign.id, type: 'share', channel });
}

export async function recordOpen(rawCode: string) {
  const row = referralsEnabled() ? await campaignForCode(rawCode) : undefined;
  if (row) await db.insert(referralAnalytics).values({ campaignId: row.campaign.id, type: 'open' });
}

export type ReferralAttribution = {
  status: 'accepted' | 'invalid' | 'unavailable' | 'ineligible';
  offer?: ReferralOffer;
};

/** Only call for a user created in the surrounding verified OTP transaction. */
export async function attributeReferral(tx: ReferralTransaction, newUserId: string, rawCode: string): Promise<ReferralAttribution> {
  if (!referralsEnabled()) return { status: 'unavailable' };
  if (!canUseCode(rawCode)) return { status: 'invalid' };
  const [original] = await tx.select({ terms: referralClaims.terms }).from(referralClaims)
    .where(eq(referralClaims.newUserId, newUserId));
  if (original) return { status: 'accepted', offer: original.terms };

  const [code] = await tx.select().from(referralCodes).where(eq(referralCodes.code, rawCode.trim().toUpperCase()));
  if (!code?.ownerId) return { status: 'invalid' };
  if (code.ownerId === newUserId) return { status: 'ineligible' };

  const [campaign] = await tx.select().from(referralCampaigns)
    .where(eq(referralCampaigns.id, code.campaignId)).for('update');
  const now = new Date();
  if (!campaign || !acceptsClaims(campaign, now)) return { status: 'unavailable' };
  const [referrer] = await tx.select({ id: mobileUsers.id }).from(mobileUsers)
    .where(and(eq(mobileUsers.id, code.ownerId), eq(mobileUsers.isActive, true))).for('key share');
  if (!referrer) return { status: 'invalid' };
  if (await atReferrerCap(tx, campaign, referrer.id)) return { status: 'unavailable' };

  const terms = campaignOffer(campaign);
  const [claim] = await tx.insert(referralClaims).values({
    campaignId: campaign.id, newUserId, referrerId: referrer.id, code: code.code, terms,
    status: 'waiting_for_booking', qualifiesBy: daysAfter(now, terms.qualificationDays), createdAt: now, updatedAt: now,
  }).onConflictDoNothing({ target: referralClaims.newUserId }).returning();
  if (!claim) {
    const [accepted] = await tx.select({ terms: referralClaims.terms }).from(referralClaims)
      .where(eq(referralClaims.newUserId, newUserId));
    return accepted ? { status: 'accepted', offer: accepted.terms } : { status: 'ineligible' };
  }
  await tx.update(referralCampaigns).set({
    reservedPaise: sql`${referralCampaigns.reservedPaise} + ${totalReward(terms)}`, updatedAt: now,
  }).where(eq(referralCampaigns.id, campaign.id));
  await tx.insert(referralAudit).values({ claimId: claim.id, type: 'verified_signup' });
  return { status: 'accepted', offer: terms };
}

const totalReward = (terms: ReferralOffer) => terms.newUserRewardPaise + terms.referrerRewardPaise;

export type ReferralBooking = {
  bookingId: string;
  userId: string;
  categoryId: string | null;
  completedAt: Date | null;
  paidAt: Date | null;
  netPaidPaise: number;
  status: string;
  chargeback?: boolean;
};

function bookingEligibility(claim: Claim, booking: ReferralBooking) {
  if (booking.chargeback) return { at: null, reason: 'Payment charged back' };
  if (['cancelled', 'rejected', 'no_show'].includes(booking.status)) {
    return { at: null, reason: 'Booking did not complete' };
  }
  if (booking.status !== 'completed' || !booking.completedAt || !booking.paidAt) {
    return { at: null, reason: 'Waiting for completion and verified payment' };
  }
  if (!booking.categoryId || !claim.terms.eligibleCategoryIds.includes(booking.categoryId)) {
    return { at: null, reason: 'Service is outside the accepted offer' };
  }
  if (booking.netPaidPaise < claim.terms.minimumPaidPaise) {
    return { at: null, reason: 'Net verified payment is below the offer minimum' };
  }
  const at = new Date(Math.max(booking.completedAt.getTime(), booking.paidAt.getTime()));
  if (at < claim.createdAt || at > claim.qualifiesBy) {
    return { at: null, reason: 'Booking completed outside the qualification window' };
  }
  return { at, reason: null };
}

export async function reconcileReferralBooking(tx: ReferralTransaction, booking: ReferralBooking) {
  const [lookup] = await tx.select({ id: referralClaims.id, referrerId: referralClaims.referrerId })
    .from(referralClaims).where(eq(referralClaims.newUserId, booking.userId));
  if (!lookup) return;
  // Booking checkout takes a wallet lock too. Always lock both beneficiaries in the same order first.
  await lockCreditWallets(tx, [booking.userId, lookup.referrerId]);
  const [claim] = await tx.select().from(referralClaims).where(eq(referralClaims.id, lookup.id)).for('update');
  if (!claim || claim.status === 'ineligible' || claim.status === 'expired') return;

  const now = new Date();
  const { at, reason } = bookingEligibility(claim, booking);
  await tx.insert(referralBookingFacts).values({
    bookingId: booking.bookingId, claimId: claim.id, qualificationAt: at,
    netPaidPaise: booking.netPaidPaise, maxPaidPaise: booking.netPaidPaise, everQualified: Boolean(at), reason,
  }).onConflictDoUpdate({
    target: referralBookingFacts.bookingId,
    set: { qualificationAt: at, netPaidPaise: booking.netPaidPaise, reason,
      maxPaidPaise: sql`greatest(${referralBookingFacts.maxPaidPaise}, ${booking.netPaidPaise})`,
      everQualified: sql`${referralBookingFacts.everQualified} OR ${Boolean(at)}`,
    },
  });

  if (claim.status === 'rewarded') {
    if (claim.bookingId === booking.bookingId && !at) {
      const adjustment = reason ?? 'The booking no longer meets the accepted offer';
      await revokeClaimCredits(tx, claim.id, adjustment, now);
      await tx.update(referralClaims).set({ status: 'ineligible', reason: adjustment, updatedAt: now })
        .where(eq(referralClaims.id, claim.id));
      await tx.insert(referralAudit).values({ claimId: claim.id, type: 'reward_adjusted', reason: adjustment });
    }
    return;
  }

  const [first] = await tx.select().from(referralBookingFacts)
    .where(and(eq(referralBookingFacts.claimId, claim.id), isNotNull(referralBookingFacts.qualificationAt)))
    .orderBy(asc(referralBookingFacts.qualificationAt), asc(referralBookingFacts.bookingId)).limit(1);
  if (first?.qualificationAt) {
    const availableAt = hoursAfter(first.qualificationAt, claim.terms.refundHoldHours);
    if (claim.bookingId === first.bookingId && claim.availableAt?.getTime() === availableAt.getTime()) return;
    await tx.update(referralClaims).set({
      status: 'processing', bookingId: first.bookingId, availableAt, reason: null, updatedAt: now,
    }).where(eq(referralClaims.id, claim.id));
    await tx.insert(referralAudit).values({ claimId: claim.id, type: 'qualifying_booking' });
  } else if (claim.status === 'processing' || (reason && reason !== claim.reason)) {
    await tx.update(referralClaims).set({
      status: 'waiting_for_booking', bookingId: null, availableAt: null, reason, updatedAt: now,
    }).where(eq(referralClaims.id, claim.id));
    await tx.insert(referralAudit).values({ claimId: claim.id, type: 'booking_not_qualified', reason });
  }
}

export async function myReferralRewards(userId: string) {
  const now = new Date();
  return db.transaction(async tx => {
    const claims = await tx.select().from(referralClaims)
      .where(or(eq(referralClaims.referrerId, userId), eq(referralClaims.newUserId, userId)))
      .orderBy(desc(referralClaims.createdAt), desc(referralClaims.id)).limit(100);
    const activity = claims.map(claim => {
      const { id, status, createdAt, updatedAt, qualifiesBy, availableAt } = claim;
      const role = claim.referrerId === userId ? 'referrer' : 'new_user';
      const amountPaise = role === 'referrer' ? claim.terms.referrerRewardPaise : claim.terms.newUserRewardPaise;
      return { id, status, role, amountPaise, createdAt, updatedAt, qualifiesBy, availableAt };
    });
    const [pending] = await tx.select({
      amount: sql<string>`coalesce(sum(case when ${referralClaims.referrerId} = ${userId}::uuid
        then (${referralClaims.terms}->>'referrerRewardPaise')::int
        else (${referralClaims.terms}->>'newUserRewardPaise')::int end), 0)::text`,
    }).from(referralClaims).where(and(
      or(eq(referralClaims.referrerId, userId), eq(referralClaims.newUserId, userId)),
      eq(referralClaims.status, 'processing'),
    ));
    const availablePaise = await currentCreditBalance(tx, userId, now);
    const history = await creditHistory(tx, userId, now);
    return { enabled: referralsEnabled(), availablePaise, pendingPaise: Number(pending.amount), activity, history };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

async function processClaim(id: string, now: Date) {
  await db.transaction(async tx => {
    const [claim] = await tx.select().from(referralClaims).where(eq(referralClaims.id, id)).for('update');
    if (!claim || !['processing', 'waiting_for_booking'].includes(claim.status)) return;

    const activeUsers = claim.referrerId && claim.newUserId
      ? await tx.select({ id: mobileUsers.id }).from(mobileUsers)
        .where(and(or(eq(mobileUsers.id, claim.referrerId), eq(mobileUsers.id, claim.newUserId)),
          eq(mobileUsers.isActive, true))).orderBy(mobileUsers.id).for('key share') : [];
    const canIssue = activeUsers.length === 2 && claim.referrerId && claim.newUserId;
    const reward = totalReward(claim.terms);
    if (!canIssue || (claim.status === 'waiting_for_booking' && claim.qualifiesBy <= now)) {
      const status = canIssue ? 'expired' : 'ineligible';
      const reason = canIssue ? 'No eligible paid booking in the qualification window' : 'A participant is no longer eligible';
      await tx.update(referralCampaigns).set({
        reservedPaise: sql`${referralCampaigns.reservedPaise} - ${reward}`, updatedAt: now,
      }).where(eq(referralCampaigns.id, claim.campaignId));
      await tx.update(referralClaims).set({ status, reason, updatedAt: now }).where(eq(referralClaims.id, claim.id));
      await tx.insert(referralAudit).values({ claimId: claim.id, type: status, reason });
      return;
    }
    if (claim.status !== 'processing' || !claim.availableAt || claim.availableAt > now || !claim.bookingId) return;
    const [booking] = await tx.select().from(referralBookingFacts).where(eq(referralBookingFacts.bookingId, claim.bookingId));
    if (!booking?.qualificationAt) return;
    const expiresAt = daysAfter(now, claim.terms.creditExpiryDays);
    const grants = await tx.insert(referralCreditLots).values([
      { claimId: claim.id, beneficiary: 'referrer', userId: claim.referrerId, amountPaise: claim.terms.referrerRewardPaise,
        remainingPaise: claim.terms.referrerRewardPaise, issuedAt: now, expiresAt },
      { claimId: claim.id, beneficiary: 'new_user', userId: claim.newUserId, amountPaise: claim.terms.newUserRewardPaise,
        remainingPaise: claim.terms.newUserRewardPaise, issuedAt: now, expiresAt },
    ]).returning();
    await tx.insert(referralCreditLedger).values(grants.map(lot => ({
      lotId: lot.id, bookingId: claim.bookingId, eventKey: 'grant:' + lot.id, kind: 'grant' as const,
      amountPaise: lot.amountPaise, createdAt: now,
    })));
    await tx.update(referralCampaigns).set({
      reservedPaise: sql`${referralCampaigns.reservedPaise} - ${reward}`,
      issuedPaise: sql`${referralCampaigns.issuedPaise} + ${reward}`, updatedAt: now,
    }).where(eq(referralCampaigns.id, claim.campaignId));
    await tx.update(referralClaims).set({ status: 'rewarded', updatedAt: now }).where(eq(referralClaims.id, claim.id));
    await tx.insert(referralAudit).values({ claimId: claim.id, type: 'reward_issued' });
  });
}

async function notifyAboutAvailableCredits() {
  const grants = await db.select().from(referralCreditLots)
    .where(and(isNotNull(referralCreditLots.userId), isNull(referralCreditLots.notificationSentAt),
      isNull(referralCreditLots.revokedAt)))
    .orderBy(asc(referralCreditLots.issuedAt)).limit(100);
  for (const grant of grants) {
    if (!grant.userId) continue;
    await notificationService.notifyUser(grant.userId, {
      type: 'status_update',
      title: 'Your Knock Credits are ready',
      body: 'Open My Rewards to see your credit and when it expires.',
      data: { kind: 'knock_rewards', claimId: grant.claimId },
      idempotencyKey: 'knock-credit-grant:' + grant.id,
    });
    await db.update(referralCreditLots).set({ notificationSentAt: new Date() }).where(eq(referralCreditLots.id, grant.id));
  }
}

export async function runReferralJob(now = new Date()) {
  const due = await db.select({ id: referralClaims.id }).from(referralClaims)
    .where(or(
      and(eq(referralClaims.status, 'waiting_for_booking'), lte(referralClaims.qualifiesBy, now)),
      and(eq(referralClaims.status, 'processing'), lte(referralClaims.availableAt, now)),
    )).orderBy(asc(referralClaims.createdAt), asc(referralClaims.id)).limit(100);
  for (const { id } of due) await processClaim(id, now);
  await expireCheckoutHoldsAndLots(now);
  await notifyAboutAvailableCredits();
}

let jobStarted = false;
export function startReferralJob() {
  if (jobStarted) return;
  jobStarted = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runReferralJob();
    } catch (error) {
      console.error('[referrals] Reward processing failed', error);
    } finally {
      running = false;
    }
  };
  void tick();
  setInterval(tick, 60_000).unref();
}
