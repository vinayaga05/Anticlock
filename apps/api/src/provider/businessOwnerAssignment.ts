import { and, eq, isNull } from 'drizzle-orm';
import { auditLogs, mobileUsers, providerApplicationDocuments, providerApplications } from '../db/schema.js';
import { requireApprovedInfluencerApplication } from '../influencers/InfluencerApplicationService.js';
import { ApiError } from '../lib/httpError.js';
import { providerApplicationService, withoutPrivateBusinessDetails } from './ProviderApplicationService.js';
import { paymentStatus, type PublicationApplication, type PublicationTransaction } from './businessPublication.js';

/** Moves a referred draft only after the configured fee is verified (or is zero). */
export async function assignSelectedBusinessOwner(tx: PublicationTransaction, row: PublicationApplication,
  paymentReference?: string) {
  if (row.submissionSource !== 'influencer' || !row.referrerId || !row.intendedOwnerId ||
      row.mobileUserId !== row.referrerId || row.status !== 'draft') {
    throw new ApiError(409, 'owner_assignment_unavailable', 'This business is no longer awaiting owner assignment.');
  }
  if (paymentStatus(row) === 'required' && !paymentReference) {
    throw new ApiError(409, 'payment_required', 'Verify the influencer publication payment first.');
  }
  await requireApprovedInfluencerApplication(row.referrerId, tx);
  const [owner] = await tx.select({ id: mobileUsers.id }).from(mobileUsers)
    .where(and(eq(mobileUsers.id, row.intendedOwnerId), eq(mobileUsers.isActive, true))).for('share');
  if (!owner) throw new ApiError(409, 'owner_unavailable', 'The selected Knock account is inactive.');
  await tx.update(providerApplicationDocuments).set({ applicantId: row.referrerId })
    .where(and(eq(providerApplicationDocuments.applicationId, row.id), isNull(providerApplicationDocuments.applicantId)));
  const now = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
  const [updated] = await tx.update(providerApplications).set({
    mobileUserId: owner.id, ownerInviteState: 'accepted', ownerInviteExpiresAt: null,
    commonPayload: withoutPrivateBusinessDetails(row.commonPayload ?? {}),
    dynamicPayload: withoutPrivateBusinessDetails(row.dynamicPayload ?? {}),
    ...(paymentReference ? { publicationPaymentVerifiedAt: now } : {}),
    updatedAt: now,
  }).where(eq(providerApplications.id, row.id)).returning();
  await tx.insert(auditLogs).values({
    actorId: row.referrerId, action: 'business_referral.owner_assigned',
    entityType: 'provider_application', entityId: row.id,
    metadata: { ownerId: owner.id, ...(paymentReference ? { paymentReference } : { freePublication: true }) },
  });
  // Older checkouts could start with only a name. Deliver those drafts to
  // their owner for completion, including if details changed during payment.
  const readiness = await providerApplicationService.applicationReadiness(tx, updated!);
  if (!readiness.complete || row.influencerConfirmedVersion !== row.referralVersion) return updated!;
  const [submitted] = await tx.update(providerApplications)
    .set({ status: 'pending_review', submittedAt: now })
    .where(eq(providerApplications.id, row.id)).returning();
  return providerApplicationService.publishPending(tx, submitted!);
}
