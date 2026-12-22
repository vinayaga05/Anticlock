import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { normalizeProviderApplicationStatus, allowedReviewActions } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { auditLogs, mobileUsers, providerApplications } from '../db/schema.js';
import { businessReferralEarningEvents, businessReferralEarnings } from '../db/businessReferralSchema.js';
import { checkouts } from '../payments/paymentSchema.js';
import type { AuthClaims } from '../lib/auth.js';
import { ApiError } from '../lib/httpError.js';
import { requireApprovedInfluencerApplication } from '../influencers/InfluencerApplicationService.js';
import { providerApplicationService } from './ProviderApplicationService.js';
import { assignSelectedBusinessOwner } from './businessOwnerAssignment.js';
import {
  findBusinessDuplicates, hasReferralDraftProgress, isPublicationOwnerActive, listingDetails, loadReferralReviewSnapshot, loadApplicationCategories, notifyBusinessReferral, ownerStatus,
  publicationBlockers, publicationFee, summarizePublication, type PublicationApplication, type PublicationTransaction,
} from './businessPublication.js';

const PAGE_SIZE = 30;

const notFound = () => new ApiError(404, 'not_found', 'Business submission not found.');

export async function assertActiveOwner(userId: string, executor: typeof db | PublicationTransaction = db) {
  const [user] = await executor.select({ id: mobileUsers.id }).from(mobileUsers)
    .where(and(eq(mobileUsers.id, userId), eq(mobileUsers.isActive, true)));
  if (!user) throw new ApiError(403, 'account_inactive', 'An active Knock account is required.');
}

async function lockApplication(tx: PublicationTransaction, id: string) {
  const [row] = await tx.select().from(providerApplications).where(eq(providerApplications.id, id)).for('update');
  if (!row) throw notFound();
  return row;
}

export function reviewStatus(row: PublicationApplication) {
  const status = normalizeProviderApplicationStatus(row.status);
  return status === 'inactive' || status === 'suspended' ? 'unpublished' : status;
}

function projectReferral(row: PublicationApplication, categories: { categoryId: string; name: string }[],
  ownerName: string | null, history: { action: string; createdAt: string; reason: string | null }[]) {
  const owner = ownerStatus(row);
  const review = reviewStatus(row);
  const influencerStatus = row.submissionSource === 'direct' ? 'not_required'
    : row.influencerConfirmedVersion === row.referralVersion ? 'confirmed' : 'pending';
  const { name, ...details } = listingDetails(row);
  return {
    id: row.id, name, providerId: row.providerId, ownerStatus: owner, influencerStatus,
    ...summarizePublication(row), reviewStatus: review, version: row.updatedAt.getTime(),
    reason: row.infoRequestMessage ?? row.reviewNotes,
    ownerName, history,
    invitationExpiresAt: row.ownerInviteExpiresAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(), details: { ...details, categoryNames: categories.map(item => item.name) },
    categoryIds: categories.map(item => item.categoryId),
    canEdit: row.submissionSource === 'influencer' && row.status === 'draft' && owner !== 'accepted',
    canConfirm: row.submissionSource === 'influencer' && review === 'pending_review' && owner === 'accepted' && influencerStatus === 'pending',
  };
}

async function projectReferrals(rows: PublicationApplication[]) {
  if (!rows.length) return [];
  const providerIds = rows.flatMap(row => row.providerId ? [row.providerId] : []);
  const [categories, owners, decisions, ownership] = await Promise.all([
    loadApplicationCategories(rows.map(row => row.id)),
    accountLabels(rows.map(row => row.ownerInviteState === 'accepted' ? row.mobileUserId : row.intendedOwnerId ?? row.mobileUserId)),
    db.select().from(auditLogs).where(and(inArray(auditLogs.entityId, rows.map(row => row.id)),
      eq(auditLogs.entityType, 'provider_application'))).orderBy(desc(auditLogs.createdAt)),
    providerIds.length ? db.select().from(auditLogs).where(and(inArray(auditLogs.entityId, providerIds),
      eq(auditLogs.entityType, 'business'), eq(auditLogs.action, 'business.ownership_transferred')))
      .orderBy(desc(auditLogs.createdAt)) : Promise.resolve([]),
  ]);
  return rows.map(row => projectReferral(row, categories.filter(item => item.applicationId === row.id),
    owners.get(row.ownerInviteState === 'accepted' ? row.mobileUserId : row.intendedOwnerId ?? row.mobileUserId) ?? null,
    [...decisions.filter(item => item.entityId === row.id), ...ownership.filter(item => item.entityId === row.providerId)]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map(item => ({
      action: item.action, createdAt: item.createdAt.toISOString(),
      reason: typeof item.metadata?.notes === 'string' ? item.metadata.notes
        : typeof item.metadata?.infoRequestMessage === 'string' ? item.metadata.infoRequestMessage : null,
    }))));
}

async function projectOne(row: PublicationApplication) {
  const [result] = await projectReferrals([row]);
  return result!;
}

async function recordReferralDecision(tx: PublicationTransaction, row: PublicationApplication, actorId: string, action: string) {
  await tx.insert(auditLogs).values({
    actorId, action: `business_referral.${action}`, entityType: 'provider_application', entityId: row.id,
    metadata: { detailsVersion: row.referralVersion },
  });
}

export async function listInfluencerBusinesses(userId: string) {
  await requireApprovedInfluencerApplication(userId);
  const rows = await db.select().from(providerApplications).where(eq(providerApplications.referrerId, userId))
    .orderBy(desc(providerApplications.updatedAt));
  const categories = await loadApplicationCategories(rows.map(row => row.id));
  const visible = rows.filter(row => row.status !== 'draft' ||
    hasReferralDraftProgress(row, categories.filter(category => category.applicationId === row.id).length));
  return projectReferrals(visible);
}

export async function listOwnerInvitations(userId: string) {
  await assertActiveOwner(userId);
  return [];
}

export async function selectBusinessOwner(referrerId: string, id: string, ownerId: string) {
  const row = await db.transaction(async tx => {
    const current = await lockApplication(tx, id);
    if (current.referrerId !== referrerId) throw notFound();
    await requireApprovedInfluencerApplication(referrerId, tx);
    // A successful handoff can be retried after the response was lost.
    if (current.ownerInviteState === 'accepted' && current.mobileUserId === ownerId && current.intendedOwnerId === ownerId) return current;
    if (current.mobileUserId !== referrerId) throw notFound();
    if (ownerId === referrerId) throw new ApiError(400, 'self_referral', 'Choose another Knock account as the business owner.');
    await assertActiveOwner(ownerId, tx);
    if (current.status !== 'draft' || current.ownerInviteState === 'accepted') {
      throw new ApiError(409, 'owner_selection_unavailable', 'This business draft has already been assigned.');
    }
    const [checkout] = await tx.select({ id: checkouts.id }).from(checkouts)
      .where(and(eq(checkouts.kind, 'business_publication'), eq(checkouts.purchaseId, id))).limit(1);
    if (checkout) throw new ApiError(409, 'payment_started', 'Owner selection is locked after payment starts.');
    const details = listingDetails(current);
    if (details.name === 'New business') throw new ApiError(400, 'application_incomplete', 'Add a business name before selecting the owner.');
    const readiness = await providerApplicationService.referralReadiness(tx, current);
    if (!readiness.complete) throw new ApiError(400, 'application_incomplete', readiness.missing.map(item => item.message).join('; '));
    const updatedAt = nextUpdate(current);
    const amountPaise = await publicationFee(tx, current);
    const [updated] = await tx.update(providerApplications).set({
      intendedOwnerId: ownerId, ownerInviteState: null, ownerInviteExpiresAt: null, updatedAt,
      publicationAmountPaise: amountPaise,
      influencerConfirmedVersion: current.referralVersion,
    }).where(eq(providerApplications.id, id)).returning();
    await recordReferralDecision(tx, updated!, referrerId, 'owner_selected_and_details_confirmed');
    return amountPaise === 0 ? assignSelectedBusinessOwner(tx, updated!) : updated!;
  });
  return projectOne(row);
}

function nextUpdate(row: PublicationApplication) {
  return new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
}

export async function revokeOwnerInvitation(referrerId: string, id: string) {
  const row = await db.transaction(async tx => {
    const current = await lockApplication(tx, id);
    if (current.referrerId !== referrerId || current.mobileUserId !== referrerId) throw notFound();
    await requireApprovedInfluencerApplication(referrerId, tx);
    if (ownerStatus(current) !== 'selected') throw new ApiError(409, 'owner_selection_unavailable', 'No owner is selected for this draft.');
    const [checkout] = await tx.select({ id: checkouts.id }).from(checkouts)
      .where(and(eq(checkouts.kind, 'business_publication'), eq(checkouts.purchaseId, id))).limit(1);
    if (checkout) throw new ApiError(409, 'payment_started', 'Owner selection is locked after payment starts.');
    const [updated] = await tx.update(providerApplications).set({ intendedOwnerId: null, ownerInviteState: null, updatedAt: nextUpdate(current) })
      .where(eq(providerApplications.id, id)).returning();
    await recordReferralDecision(tx, updated!, referrerId, 'owner_selection_cleared');
    return updated!;
  });
  return projectOne(row);
}

export async function respondToOwnerInvitation(_ownerId: string, _id: string, _action: 'accept' | 'decline', _version: number) {
  throw new ApiError(410, 'invitation_retired', 'Business ownership invitations are no longer used.');
}

export async function confirmBusinessRevision(referrerId: string, id: string, version: number) {
  const row = await db.transaction(async tx => {
    const current = await lockApplication(tx, id);
    if (current.referrerId !== referrerId) throw notFound();
    await requireApprovedInfluencerApplication(referrerId, tx);
    if (current.status !== 'pending_review' || current.ownerInviteState !== 'accepted' || version !== current.updatedAt.getTime()) {
      throw new ApiError(409, 'stale_listing', 'This listing changed. Refresh its details before confirming.');
    }
    if (current.influencerConfirmedVersion === current.referralVersion) return current;
    const [confirmed] = await tx.update(providerApplications).set({
      influencerConfirmedVersion: current.referralVersion, updatedAt: nextUpdate(current),
    }).where(eq(providerApplications.id, id)).returning();
    await recordReferralDecision(tx, confirmed!, referrerId, 'influencer_confirmed_revision');
    return providerApplicationService.publishPending(tx, confirmed!);
  });
  await notifyBusinessReferral(row.mobileUserId, row, 'confirmed', 'Business details confirmed', `The influencer confirmed the details for ${listingDetails(row).name}.`);
  return projectOne(row);
}

async function accountLabels(ids: (string | null)[]) {
  const distinctIds = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!distinctIds.length) return new Map<string, string | null>();
  const rows = await db.select({ id: mobileUsers.id, name: mobileUsers.displayName }).from(mobileUsers)
    .where(inArray(mobileUsers.id, distinctIds));
  return new Map(rows.map(item => [item.id, item.name]));
}

async function adminRows(rows: PublicationApplication[]) {
  const labels = await accountLabels(rows.flatMap(row => [row.ownerInviteState === 'accepted' ? row.mobileUserId : row.intendedOwnerId ?? row.mobileUserId, row.referrerId]));
  const projection = await projectReferrals(rows);
  return projection.map((entry, index) => {
    const row = rows[index]!;
    return {
      ...entry,
      ownerName: labels.get(row.ownerInviteState === 'accepted' ? row.mobileUserId : row.intendedOwnerId ?? row.mobileUserId) ?? null,
      influencerName: row.referrerId ? labels.get(row.referrerId) ?? null : null,
    };
  });
}

export async function listBusinessReview(status: string, offset: number) {
  const statuses: Record<string, string[]> = {
    pending_review: ['pending_review', 'submitted', 'under_review'],
    unpublished: ['inactive', 'suspended'], changes_requested: ['changes_requested', 'more_info_requested'],
  };
  const rows = await db.select().from(providerApplications)
    .where(status === 'all' ? ne(providerApplications.status, 'draft') : inArray(providerApplications.status, statuses[status] ?? [status]))
    .orderBy(desc(providerApplications.updatedAt), providerApplications.id).limit(PAGE_SIZE + 1).offset(offset);
  return { data: await adminRows(rows.slice(0, PAGE_SIZE)), nextOffset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null };
}

export async function getBusinessReview(id: string) {
  const [application] = await db.select().from(providerApplications).where(eq(providerApplications.id, id));
  if (!application || application.status === 'draft') throw notFound();
  const row = await loadReferralReviewSnapshot(application);
  const [[entry], duplicates, decisions, ownerActive] = await Promise.all([
    adminRows([row]), findBusinessDuplicates(row),
    db.select().from(auditLogs).where(and(eq(auditLogs.entityId, id), eq(auditLogs.entityType, 'provider_application')))
      .orderBy(desc(auditLogs.createdAt)),
    isPublicationOwnerActive(row),
  ]);
  const blockers = publicationBlockers(row);
  if (!ownerActive) blockers.push('The business owner account is inactive.');
  if (duplicates.some(item => item.exact)) blockers.push('An existing listing matches this business.');
  const allowedActions: string[] = allowedReviewActions(row.status).filter(action => action !== 'approve' || !blockers.length);
  if (row.status === 'inactive' && row.providerId) allowedActions.push('request_changes');
  if (row.publicationVisibility === 'public') allowedActions.push('unpublish');
  return {
    ...entry!, blockers, allowedActions, duplicates,
    history: decisions.map(decision => ({
      id: decision.id, reviewer: decision.actorEmail, action: decision.action.split('.')[1],
      reason: decision.metadata?.infoRequestMessage ?? decision.metadata?.notes ?? null, createdAt: decision.createdAt.toISOString(),
    })),
  };
}

async function earningsRows(rows: (typeof businessReferralEarnings.$inferSelect)[]) {
  if (!rows.length) return [];
  const [history, labels, approvals] = await Promise.all([
    db.select().from(businessReferralEarningEvents).where(inArray(businessReferralEarningEvents.earningId, rows.map(row => row.id)))
      .orderBy(desc(businessReferralEarningEvents.createdAt)),
    accountLabels(rows.map(row => row.influencerId)),
    db.select({ id: auditLogs.id, applicationId: auditLogs.entityId }).from(auditLogs)
      .where(inArray(auditLogs.id, rows.map(row => row.approvalId))),
  ]);
  const applicationByApproval = new Map(approvals.map(row => [row.id, row.applicationId]));
  return rows.map(row => {
    const entries = history.filter(item => item.earningId === row.id);
    return {
      id: row.id, businessId: row.businessId, businessName: row.businessName, reviewId: applicationByApproval.get(row.approvalId),
      influencerName: row.influencerId ? labels.get(row.influencerId) ?? null : null,
      amountPaise: row.amountPaise, createdAt: row.createdAt.toISOString(),
      paidOutPaise: entries.find(item => item.kind === 'payout')?.amountPaise ?? 0,
      adjustedPaise: -(entries.find(item => item.kind === 'reversal')?.amountPaise ?? 0),
      history: entries.map(({ id, kind, amountPaise, reference, reason, createdAt }) =>
        ({ id, kind, amountPaise: kind === 'reversal' ? -amountPaise : amountPaise, reference, reason, createdAt: createdAt.toISOString() })),
    };
  });
}

export async function influencerBusinessEarnings(userId: string) {
  await requireApprovedInfluencerApplication(userId);
  const rows = await db.select().from(businessReferralEarnings).where(eq(businessReferralEarnings.influencerId, userId))
    .orderBy(desc(businessReferralEarnings.createdAt), businessReferralEarnings.id);
  const earnings = await earningsRows(rows);
  return {
    earnings, earnedPaise: earnings.reduce((sum, row) => sum + row.amountPaise + row.adjustedPaise, 0),
    paidOutPaise: earnings.reduce((sum, row) => sum + row.paidOutPaise, 0),
    outstandingPaise: earnings.reduce((sum, row) => sum + Math.max(0, row.amountPaise + row.adjustedPaise - row.paidOutPaise), 0),
  };
}

export async function adminBusinessEarnings(offset: number) {
  const rows = await db.select().from(businessReferralEarnings)
    .orderBy(desc(businessReferralEarnings.createdAt), businessReferralEarnings.id).limit(PAGE_SIZE + 1).offset(offset);
  return { data: await earningsRows(rows.slice(0, PAGE_SIZE)), nextOffset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null };
}

type EarningEvent = { kind: 'payout'; reference: string; amountPaise: number; reason?: string } | { kind: 'reversal'; reason: string };

export async function recordBusinessEarningEvent(actor: AuthClaims, id: string, event: EarningEvent) {
  await db.transaction(async tx => {
    const [earning] = await tx.select().from(businessReferralEarnings).where(eq(businessReferralEarnings.id, id)).for('update');
    if (!earning) throw new ApiError(404, 'not_found', 'Earning not found.');
    const history = await tx.select().from(businessReferralEarningEvents).where(eq(businessReferralEarningEvents.earningId, id));
    const existing = history.find(item => item.kind === event.kind);
    if (existing) {
      const same = event.kind === 'payout'
        ? existing.reference === event.reference && existing.amountPaise === event.amountPaise
        : existing.reason === event.reason;
      if (same) return;
      throw new ApiError(409, 'earning_already_processed', 'This adjustment has already been recorded.');
    }
    if (event.kind === 'payout') {
      if (earning.amountPaise !== event.amountPaise || history.some(item => item.kind === 'reversal')) {
        throw new ApiError(409, 'earning_not_payable', 'The confirmed transfer must match the current payable amount.');
      }
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`business_transfer:${event.reference}`}, 0))`);
      const [used] = await tx.select({ id: businessReferralEarningEvents.id }).from(businessReferralEarningEvents)
        .where(eq(businessReferralEarningEvents.reference, event.reference));
      if (used) throw new ApiError(409, 'transfer_already_recorded', 'This transfer reference is already recorded.');
    }
    const [audit] = await tx.insert(auditLogs).values({
      actorId: actor.sub, actorEmail: actor.email, action: `business_referral.${event.kind}`,
      entityType: 'business_referral_earning', entityId: id,
      metadata: { ...event, amountPaise: earning.amountPaise },
    }).returning({ id: auditLogs.id });
    await tx.insert(businessReferralEarningEvents).values({
      earningId: id, kind: event.kind, amountPaise: earning.amountPaise,
      reference: event.kind === 'payout' ? event.reference : null, reason: event.reason,
      auditId: audit!.id,
    });
  });
}
