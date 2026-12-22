import { and, eq, inArray, sql } from 'drizzle-orm';
import { providerApplications, providerApplicationServices, providers } from '../db/schema.js';

const doctorCategory = 'health.doctors';
const verifiedCategories = [doctorCategory, 'health.physiotherapist', 'wellness.nutrition_clinical', 'wellness.nutrition_sports'];

export function requiresProfessionalVerification(categoryId: string) {
  return verifiedCategories.includes(categoryId) || categoryId.startsWith(`${doctorCategory}.`);
}

// An assigned referral can go live while awaiting admin verification.
// Services that require professional evidence keep their existing review process.
export const liveReferralApplication = and(
  eq(providerApplications.submissionSource, 'influencer'),
  eq(providerApplications.businessType, 'SERVICE_PROVIDER'),
  eq(providerApplications.ownerInviteState, 'accepted'),
  eq(providerApplications.publicationVisibility, 'public'),
  eq(providerApplications.status, 'pending_review'),
  sql`NOT EXISTS (
    SELECT 1 FROM ${providerApplicationServices}
    WHERE ${providerApplicationServices.applicationId} = ${providerApplications.id}
      AND (${inArray(providerApplicationServices.categoryId, verifiedCategories)}
        OR ${providerApplicationServices.categoryId} LIKE ${doctorCategory + '.%'})
  )`,
);

export const liveReferredProvider = sql`EXISTS (
  SELECT 1 FROM ${providerApplications}
  WHERE ${providerApplications.id} = ${providers.sourceApplicationId}
    AND ${providerApplications.providerId} = ${providers.id}
    AND ${providerApplications.mobileUserId} = ${providers.mobileUserId}
    AND ${liveReferralApplication}
)`;
