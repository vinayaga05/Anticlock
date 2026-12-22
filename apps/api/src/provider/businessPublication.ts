import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { mobileUsers, providerApplications, providerApplicationServices, providers, serviceCategories } from '../db/schema.js';
import { businessPublicationFee } from '../payments/paymentSchema.js';
import { notificationService } from '../notifications/NotificationService.js';

export type PublicationApplication = typeof providerApplications.$inferSelect;
export type PublicationTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function listingDetails(row: PublicationApplication) {
  const common = record(row.commonPayload);
  const basic = record(common.basic);
  const location = record(common.location);
  const profile = record(common.profile);
  const availability = record(common.availability);
  const services = record(common.services);
  return {
    name: text(basic.providerName) ?? 'New business',
    phone: text(basic.mobile),
    email: text(basic.email),
    address: text(location.addressDetails) ?? text(location.address),
    city: text(location.city),
    pincode: text(location.pincode),
    description: text(profile.description),
    tagline: text(profile.tagline),
    website: text(basic.website),
    hours: { days: availability.workingDays, opens: availability.openingTime, closes: availability.closingTime },
    modes: { atLocation: services.atLocation, homeVisit: services.homeVisit, online: services.online },
  };
}

// Review the public details as they exist now. Keep submission-only fields
// (such as private documents and workflow terms) from the application.
export async function loadReferralReviewSnapshot(row: PublicationApplication, executor: typeof db | PublicationTransaction = db) {
  if (row.submissionSource !== 'influencer' || row.status !== 'pending_review' || row.publicationVisibility !== 'public' || !row.providerId) return row;
  const query = executor.select({ name: providers.name, profile: providers.publicProfile, updatedAt: providers.updatedAt })
    .from(providers).where(eq(providers.id, row.providerId));
  const [listing] = await (executor === db ? query : query.for('update'));
  if (!listing) return row;
  const common = record(row.commonPayload);
  const published = record(record(listing.profile).common);
  const commonPayload = {
    ...common,
    basic: { ...record(common.basic), ...record(published.basic), providerName: listing.name },
    location: { ...record(common.location), ...record(published.location) },
    profile: { ...record(common.profile), ...record(published.profile) },
    availability: { ...record(common.availability), ...record(published.availability) },
    services: { ...record(common.services), ...record(published.services) },
  };
  return {
    ...row, commonPayload,
    updatedAt: new Date(Math.max(row.updatedAt.getTime(), listing.updatedAt.getTime())),
  };
}

/** Keep a referral draft when it has meaningful entered details or an owner selected. */
export function hasReferralDraftProgress(row: PublicationApplication, categoryCount: number) {
  if (row.intendedOwnerId || row.publicationPaymentVerifiedAt) return true;
  if (!categoryCount) return false;
  const common = record(row.commonPayload);
  const basic = record(common.basic);
  const values = [basic.contactPerson, basic.mobile, basic.email, basic.website];
  for (const section of ['location', 'profile', 'availability', 'services']) {
    values.push(...Object.values(record(common[section])));
  }
  values.push(...Object.values(record(row.dynamicPayload)));
  const filled = values.filter(value =>
    typeof value === 'string' ? value.trim().length > 0 :
    typeof value === 'number' ? Number.isFinite(value) :
    Array.isArray(value) ? value.length > 0 : false,
  ).length;
  return filled >= 3;
}

export function ownerStatus(row: PublicationApplication) {
  if (row.submissionSource === 'influencer' && row.intendedOwnerId && row.ownerInviteState !== 'accepted') return 'selected';
  return row.ownerInviteState ?? 'not_required';
}

export function paymentStatus(row: PublicationApplication): 'verified' | 'required' | 'not_required' {
  if (row.publicationPaymentVerifiedAt) return 'verified';
  return (row.publicationAmountPaise ?? 0) > 0 ? 'required' : 'not_required';
}

export async function isPublicationOwnerActive(row: PublicationApplication, executor: typeof db | PublicationTransaction = db) {
  const query = executor.select({ id: mobileUsers.id }).from(mobileUsers)
    .where(and(eq(mobileUsers.id, row.mobileUserId), eq(mobileUsers.isActive, true)));
  const [owner] = await (executor === db ? query : query.for('share'));
  return Boolean(owner);
}

export function publicationBlockers(row: PublicationApplication) {
  const blockers: string[] = [];
  if (row.submissionSource === 'influencer') {
    if (ownerStatus(row) !== 'accepted') blockers.push('The selected owner is assigned after the influencer publication payment is verified.');
    if (row.influencerConfirmedVersion !== row.referralVersion) blockers.push('The influencer must confirm the current version.');
  }
  if (paymentStatus(row) === 'required') blockers.push('Publication is waiting for verified payment. Mobile collection is unavailable.');
  return blockers;
}

export async function publicationFee(tx: PublicationTransaction, row: PublicationApplication) {
  // Existing submitted listings predate the fee gate. New submissions snapshot the fee.
  if (row.publicationAmountPaise !== null) return row.publicationAmountPaise;
  if (row.submittedAt) return 0;
  const [fee] = await tx.select({ amount: businessPublicationFee.amountPaise }).from(businessPublicationFee)
    .where(eq(businessPublicationFee.id, 'business_publication'));
  return fee?.amount ?? 99900;
}

export function lockListingDecisions(tx: PublicationTransaction) {
  return tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('knock_business_publication'))`);
}

export async function findBusinessDuplicates(row: PublicationApplication, executor: typeof db | PublicationTransaction = db) {
  const entry = listingDetails(row);
  if (entry.name === 'New business') return [];
  const normalize = (value: string | null) => value?.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || null;
  const name = normalize(entry.name);
  const phone = entry.phone?.replace(/\D/g, '').slice(-10) || null;
  const email = entry.email?.toLowerCase() || null;
  const address = normalize(entry.address);
  const city = normalize(entry.city);
  const profile = providers.publicProfile;
  const sameName = sql`lower(regexp_replace(${providers.name}, '[^[:alnum:]]', '', 'g')) = ${name}`;
  const samePhone = sql`${phone}::text IS NOT NULL AND right(regexp_replace(${profile}->'common'->'basic'->>'mobile', '[^0-9]', '', 'g'), 10) = ${phone}`;
  const sameEmail = sql`${email}::text IS NOT NULL AND lower(${profile}->'common'->'basic'->>'email') = ${email}`;
  const profileAddress = sql`coalesce(nullif(${profile}->'common'->'location'->>'addressDetails', ''), ${profile}->'common'->'location'->>'address')`;
  const sameAddress = sql`${address}::text IS NOT NULL AND lower(regexp_replace(${profileAddress}, '[^[:alnum:]]', '', 'g')) = ${address}
    AND (${city}::text IS NULL OR lower(regexp_replace(${profile}->'common'->'location'->>'city', '[^[:alnum:]]', '', 'g')) = ${city})`;
  // Same contact or name alone needs human review. A matching name plus
  // contact/address is an existing canonical business and cannot earn twice.
  return executor.select({
    id: providers.id, name: providers.name,
    exact: sql<boolean>`coalesce((${sameName}) AND ((${samePhone}) OR (${sameEmail}) OR (${sameAddress})), false)`,
    reason: sql<string>`CASE WHEN (${samePhone}) OR (${sameEmail}) THEN 'Matching business contact'
      WHEN (${sameAddress}) THEN 'Matching business address' ELSE 'Matching normalized name' END`,
  }).from(providers).leftJoin(providerApplications, eq(providerApplications.id, providers.sourceApplicationId))
    .where(and(
      sql`${providers.sourceApplicationId} IS DISTINCT FROM ${row.id}::uuid`,
      sql`(${providers.status} = 'active' OR ${providers.listingReviewStatus} = 'approved' OR ${providerApplications.reviewedAt} IS NOT NULL)`,
      sql`((${sameName}) OR (${samePhone}) OR (${sameEmail}) OR (${sameAddress}))`,
    )).orderBy(sql`3 DESC`, providers.id).limit(30);
}

export async function hideBusinessListing(tx: PublicationTransaction, row: PublicationApplication) {
  if (row.providerId) await tx.update(providers).set({ status: 'inactive', updatedAt: new Date() })
    .where(eq(providers.id, row.providerId));
}

export function summarizePublication(row: PublicationApplication) {
  return {
    source: row.submissionSource,
    isReferralAuthor: row.submissionSource === 'influencer' && row.mobileUserId === row.referrerId && row.ownerInviteState !== 'accepted',
    paymentStatus: paymentStatus(row),
    paymentAmountPaise: row.publicationAmountPaise ?? 0,
    visibility: row.publicationVisibility,
  };
}

export function assertReferralDraftEditable(row: PublicationApplication) {
  // The influencer retains and can revise the draft until payment completes.
}

export async function notifyBusinessReferral(userId: string | null, row: PublicationApplication, event: string, title: string, body: string) {
  if (!userId) return;
  try {
    await notificationService.notifyUser(userId, {
      type: 'status_update', title, body,
      idempotencyKey: `business-referral:${row.id}:${row.updatedAt.toISOString()}:${event}`,
      data: {
        kind: event === 'invited' ? 'business_owner_invitation'
          : event === 'confirmed' || event === 'unpublished' ? 'business_owner_update' : 'business_referral',
        applicationId: row.id, event,
      },
    });
  } catch (error) {
    console.error('[business-referral-notification]', error);
  }
}

export function loadApplicationCategories(rowIds: string[]) {
  if (!rowIds.length) return Promise.resolve([]);
  return db.select({ applicationId: providerApplicationServices.applicationId, categoryId: providerApplicationServices.categoryId, name: serviceCategories.name })
    .from(providerApplicationServices).innerJoin(serviceCategories, eq(providerApplicationServices.categoryId, serviceCategories.id))
    .where(inArray(providerApplicationServices.applicationId, rowIds));
}
