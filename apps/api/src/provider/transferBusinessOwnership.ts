import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { auditLogs, mobileUserRoles, mobileUsers, providerApplicationDocuments, providerApplications, providerMemberships, providers } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { notificationService } from '../notifications/NotificationService.js';
import { withoutPrivateBusinessDetails } from './ProviderApplicationService.js';

export async function transferBusinessOwnership(providerId: string, ownerId: string, newOwnerId: string) {
  if (ownerId === newOwnerId) throw new ApiError(400, 'same_owner', 'Choose a different Knock account.');
  const [source] = await db.select({ applicationId: providers.sourceApplicationId }).from(providers).where(eq(providers.id, providerId));
  if (!source) throw new ApiError(404, 'not_found', 'Business not found.');

  const result = await db.transaction(async tx => {
    // Publication review locks the application before changing its business.
    const [application] = source.applicationId
      ? await tx.select().from(providerApplications).where(eq(providerApplications.id, source.applicationId)).for('update')
      : [];
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${providerId}))`);
    const [business] = await tx.select().from(providers).where(eq(providers.id, providerId)).for('update');
    if (!business) throw new ApiError(404, 'not_found', 'Business not found.');
    if (business.mobileUserId !== ownerId) throw new ApiError(403, 'owner_required', 'Only the current business owner can transfer ownership.');
    if (business.sourceApplicationId !== source.applicationId || (source.applicationId && application?.mobileUserId !== ownerId)
      || business.status !== 'active' || business.listingReviewStatus !== 'approved'
      || (application && application.status !== 'approved')) {
      throw new ApiError(409, 'transfer_unavailable', 'Only an active, admin-approved business can be transferred.');
    }
    const accounts = await tx.select({ id: mobileUsers.id }).from(mobileUsers)
      .where(and(sql`${mobileUsers.id} IN (${ownerId}::uuid, ${newOwnerId}::uuid)`, eq(mobileUsers.isActive, true)))
      .orderBy(mobileUsers.id).for('share');
    if (accounts.length !== 2) throw new ApiError(409, 'account_unavailable', 'Both owners need an active Knock account.');

    const now = new Date(Math.max(Date.now(), business.updatedAt.getTime() + 1));
    if (application) {
      await tx.update(providerApplicationDocuments).set({ applicantId: ownerId })
        .where(and(eq(providerApplicationDocuments.applicationId, application.id), isNull(providerApplicationDocuments.applicantId)));
      await tx.update(providerApplications).set({
        mobileUserId: newOwnerId,
        commonPayload: withoutPrivateBusinessDetails(application.commonPayload ?? {}),
        dynamicPayload: withoutPrivateBusinessDetails(application.dynamicPayload ?? {}),
        updatedAt: now,
      }).where(eq(providerApplications.id, application.id));
    }
    await tx.update(providers).set({ mobileUserId: newOwnerId, updatedAt: now }).where(eq(providers.id, providerId));
    await tx.delete(providerMemberships).where(and(eq(providerMemberships.providerId, providerId), eq(providerMemberships.mobileUserId, ownerId)));
    await tx.insert(providerMemberships).values({ providerId, mobileUserId: newOwnerId, role: 'owner' })
      .onConflictDoUpdate({ target: [providerMemberships.providerId, providerMemberships.mobileUserId], set: { role: 'owner', updatedAt: now } });
    await tx.insert(mobileUserRoles).values({ mobileUserId: newOwnerId, roleId: 'service_provider' }).onConflictDoNothing();
    await tx.insert(auditLogs).values({
      actorId: ownerId, action: 'business.ownership_transferred', entityType: 'business', entityId: providerId,
      metadata: { previousOwnerId: ownerId, newOwnerId, applicationId: application?.id },
    });
    return { providerId, name: business.name };
  });

  try {
    await notificationService.notifyUser(newOwnerId, {
      type: 'status_update', title: 'Business ownership transferred',
      body: `You can now manage ${result.name} on Knock.`,
      data: { kind: 'business_ownership_transferred', providerId },
    });
  } catch (error) {
    console.error('[business-ownership-notification]', error);
  }
  return { providerId, ownerId: newOwnerId };
}
