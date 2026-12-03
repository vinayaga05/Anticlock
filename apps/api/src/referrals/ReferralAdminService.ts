import { desc, eq, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import {
  referralAnalytics, referralAudit, referralBookingFacts, referralCampaigns, referralClaims,
  referralCreditLedger, referralCreditLots,
} from '../db/referralSchema.js';
import { auditLogs, serviceCategories } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { campaignInputSchema, campaignOffer, canUseCode, referralsEnabled, type ReferralTransaction } from './referralPolicy.js';

type Campaign = typeof referralCampaigns.$inferSelect;
type CampaignInput = z.output<typeof campaignInputSchema>;

function asCampaign(campaign: Campaign) {
  const { id, name, paused, budgetPaise, reservedPaise, issuedPaise, perUserCap } = campaign;
  return { id, name, paused, budgetPaise, reservedPaise, issuedPaise, perUserCap, ...campaignOffer(campaign) };
}

export async function listReferralCampaigns() {
  const campaigns = await db.select().from(referralCampaigns).orderBy(desc(referralCampaigns.startsAt));
  return { enabled: referralsEnabled(), campaigns: campaigns.map(asCampaign) };
}

function validateCampaignDates(input: CampaignInput) {
  const startsAt = new Date(input.startsAt);
  const endsAt = input.endsAt ? new Date(input.endsAt) : null;
  if (endsAt && endsAt <= startsAt) {
    throw new ApiError(422, 'invalid_campaign_dates', 'The campaign must end after it starts.');
  }
  return { ...input, startsAt, endsAt, eligibleCategoryIds: [...new Set(input.eligibleCategoryIds)] };
}

async function validateCategories(tx: ReferralTransaction, ids: string[]) {
  const categories = await tx.select({ id: serviceCategories.id }).from(serviceCategories)
    .where(inArray(serviceCategories.id, ids));
  if (categories.length !== ids.length) {
    throw new ApiError(422, 'invalid_campaign_categories', 'Choose service categories from the Knock service catalog.');
  }
}

async function recordCampaignChange(tx: ReferralTransaction, actorId: string, campaign: Campaign, previous?: Campaign) {
  await tx.insert(auditLogs).values({
    actorId, action: previous ? 'knock_referral.campaign_updated' : 'knock_referral.campaign_created',
    entityType: 'knock_referral_campaign', entityId: campaign.id,
    metadata: { campaign: asCampaign(campaign), ...(previous ? { previous: asCampaign(previous) } : {}) },
  });
}

export async function createReferralCampaign(actorId: string, input: CampaignInput) {
  const value = validateCampaignDates(input);
  return db.transaction(async tx => {
    await validateCategories(tx, value.eligibleCategoryIds);
    const [campaign] = await tx.insert(referralCampaigns).values(value).returning();
    await recordCampaignChange(tx, actorId, campaign);
    return { campaign: asCampaign(campaign) };
  });
}

export async function updateReferralCampaign(actorId: string, id: string, patch: Partial<CampaignInput>) {
  return db.transaction(async tx => {
    const [existing] = await tx.select().from(referralCampaigns).where(eq(referralCampaigns.id, id)).for('update');
    if (!existing) throw new ApiError(404, 'campaign_not_found', 'Referral campaign not found.');
    const { name, paused, budgetPaise, perUserCap } = existing;
    const value = validateCampaignDates({ name, paused, budgetPaise, perUserCap, ...campaignOffer(existing), ...patch });
    if (value.budgetPaise < existing.reservedPaise + existing.issuedPaise) {
      throw new ApiError(409, 'campaign_budget_committed', 'The budget must cover all reserved and issued credits.');
    }
    if (patch.eligibleCategoryIds) await validateCategories(tx, value.eligibleCategoryIds);
    const [updated] = await tx.update(referralCampaigns).set({ ...value, updatedAt: new Date() })
      .where(eq(referralCampaigns.id, id)).returning();
    await recordCampaignChange(tx, actorId, updated, existing);
    return { campaign: asCampaign(updated) };
  });
}

export async function findReferralClaims(query: string | undefined) {
  const term = query?.trim();
  if (!term) return { claims: [] };
  let where;
  if (z.string().uuid().safeParse(term).success) {
    where = or(eq(referralClaims.id, term), eq(referralClaims.referrerId, term),
      eq(referralClaims.newUserId, term), eq(referralClaims.bookingId, term),
      sql`exists(select 1 from ${referralBookingFacts}
        where ${referralBookingFacts.claimId} = ${referralClaims.id} and ${referralBookingFacts.bookingId} = ${term}::uuid)`);
  } else if (canUseCode(term)) {
    where = eq(referralClaims.code, term.toUpperCase());
  } else {
    return { claims: [] };
  }
  const claims = await db.select().from(referralClaims).where(where)
    .orderBy(desc(referralClaims.createdAt), desc(referralClaims.id)).limit(100);
  return { claims };
}

export async function referralClaimDetails(id: string) {
  const [claim] = await db.select().from(referralClaims).where(eq(referralClaims.id, id));
  if (!claim) throw new ApiError(404, 'claim_not_found', 'Referral claim not found.');
  const [audit, ledger] = await Promise.all([
    db.select().from(referralAudit).where(eq(referralAudit.claimId, id))
      .orderBy(desc(referralAudit.createdAt), desc(referralAudit.id)).limit(100),
    db.select({
      id: referralCreditLedger.id, userId: referralCreditLots.userId, kind: referralCreditLedger.kind,
      amountPaise: referralCreditLedger.amountPaise, remainingPaise: referralCreditLots.remainingPaise,
      createdAt: referralCreditLedger.createdAt, expiresAt: referralCreditLots.expiresAt,
      bookingId: referralCreditLedger.bookingId, reason: referralCreditLedger.reason,
    }).from(referralCreditLedger).innerJoin(referralCreditLots, eq(referralCreditLots.id, referralCreditLedger.lotId))
      .where(eq(referralCreditLots.claimId, id)).orderBy(desc(referralCreditLedger.createdAt), desc(referralCreditLedger.id))
      .limit(100),
  ]);
  return { claim, audit, ledger };
}

export async function referralMetrics(campaignId?: string) {
  const [visits, claims, bookings, credits] = await Promise.all([
    db.select({
      shares: sql<number>`count(*) filter (where ${referralAnalytics.type} = 'share')::int`,
      opens: sql<number>`count(*) filter (where ${referralAnalytics.type} = 'open')::int`,
    }).from(referralAnalytics).where(campaignId ? eq(referralAnalytics.campaignId, campaignId) : undefined),
    db.select({
      verifiedSignups: sql<number>`count(*)::int`,
      rewardedClaims: sql<number>`count(*) filter (where exists (
        select 1 from ${referralCreditLots} where ${referralCreditLots.claimId} = ${referralClaims.id}
      ))::int`,
    }).from(referralClaims).where(campaignId ? eq(referralClaims.campaignId, campaignId) : undefined),
    db.select({
      qualifyingBookings: sql<number>`count(distinct ${referralBookingFacts.claimId}) filter
        (where ${referralBookingFacts.everQualified})::int`,
      refundedBookings: sql<number>`count(distinct ${referralBookingFacts.claimId}) filter
        (where ${referralBookingFacts.everQualified} and ${referralBookingFacts.netPaidPaise} < ${referralBookingFacts.maxPaidPaise})::int`,
    }).from(referralBookingFacts).innerJoin(referralClaims, eq(referralBookingFacts.claimId, referralClaims.id))
      .where(campaignId ? eq(referralClaims.campaignId, campaignId) : undefined),
    db.select({
      issued: sql<string>`coalesce(sum(${referralCreditLedger.amountPaise}) filter
        (where ${referralCreditLedger.kind} = 'grant'), 0)::text`,
      redeemed: sql<string>`coalesce(-sum(${referralCreditLedger.amountPaise}) filter
        (where ${referralCreditLedger.kind} in ('redemption', 'restoration')), 0)::text`,
    }).from(referralCreditLedger).innerJoin(referralCreditLots, eq(referralCreditLedger.lotId, referralCreditLots.id))
      .innerJoin(referralClaims, eq(referralCreditLots.claimId, referralClaims.id))
      .where(campaignId ? eq(referralClaims.campaignId, campaignId) : undefined),
  ]);
  const { qualifyingBookings, refundedBookings } = bookings[0];
  const issuedPaise = Number(credits[0].issued);
  const redeemedPaise = Number(credits[0].redeemed);
  return {
    ...visits[0], ...claims[0], qualifyingBookings, refundedBookings, issuedPaise, redeemedPaise,
    costPerQualifyingBookingPaise: qualifyingBookings ? Math.round(issuedPaise / qualifyingBookings) : null,
    refundRate: qualifyingBookings ? refundedBookings / qualifyingBookings : null,
    redemptionRate: issuedPaise ? redeemedPaise / issuedPaise : null,
  };
}
