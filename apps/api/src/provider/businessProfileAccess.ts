import { sql, type SQL } from 'drizzle-orm';

/** Account blocks apply globally; profile blocks use the chosen, owned social identity. */
export function unblockedBusiness(providerId: string | SQL, ownerId: string | SQL, userId: string | SQL, viewer: { id: string | SQL; type: 'personal' | 'business' | 'influencer' }) {
  return sql`NOT EXISTS (SELECT 1 FROM mobile_user_blocks b WHERE
    (b.blocker_mobile_user_id = ${userId} AND (b.blocked_provider_id = ${providerId} OR b.blocked_mobile_user_id = ${ownerId}))
    OR (b.blocker_mobile_user_id = ${ownerId} AND (b.blocked_mobile_user_id = ${userId} OR (${viewer.type} = 'business' AND b.blocked_provider_id = ${viewer.id}))))
    AND NOT EXISTS (SELECT 1 FROM profile_blocks b WHERE
      (((b.blocker_profile_id = ${providerId} AND b.blocker_profile_type = 'business') OR (b.blocker_profile_id = ${ownerId} AND b.blocker_profile_type = 'personal')) AND b.blocked_profile_id = ${viewer.id} AND b.blocked_profile_type = ${viewer.type})
      OR (((b.blocked_profile_id = ${providerId} AND b.blocked_profile_type = 'business') OR (b.blocked_profile_id = ${ownerId} AND b.blocked_profile_type = 'personal')) AND b.blocker_profile_id = ${viewer.id} AND b.blocker_profile_type = ${viewer.type})
      OR (b.blocker_profile_id = ${ownerId} AND b.blocker_profile_type = 'personal' AND b.blocked_profile_id = ${userId} AND b.blocked_profile_type = 'personal')
      OR (b.blocked_profile_id = ${ownerId} AND b.blocked_profile_type = 'personal' AND b.blocker_profile_id = ${userId} AND b.blocker_profile_type = 'personal'))`;
}
