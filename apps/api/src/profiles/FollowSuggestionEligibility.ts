import { sql, type SQL } from 'drizzle-orm';
import type { ProfileRef } from '@anticlock/contracts';
import { db } from '../db/client.js';
import type { PublisherRef } from '../publishing/publisher.js';

type SqlProfileRef = { id: string | SQL; type: string | SQL };

export const activeDiscoveryProfiles = sql`
  SELECT id, 'personal' AS type, id AS owner_id, display_name AS name,
    is_private, allow_follow_requests, show_follower_lists, show_in_follow_suggestions, updated_at
  FROM mobile_users WHERE is_active = true
  UNION ALL
  SELECT p.id, 'business' AS type, p.mobile_user_id AS owner_id, p.name,
    p.is_private, p.allow_follow_requests, p.show_follower_lists, p.show_in_follow_suggestions, p.updated_at
  FROM providers p JOIN mobile_users owner ON owner.id = p.mobile_user_id
  WHERE p.status = 'active' AND owner.is_active = true
`;

export function discoveryProfileVisibleTo(userId: string | SQL, viewer: SqlProfileRef, profile: SQL) {
  return sql`
    NOT EXISTS (
      SELECT 1 FROM profile_blocks b
      WHERE (b.blocker_profile_id = ${viewer.id} AND b.blocker_profile_type = ${viewer.type}
        AND b.blocked_profile_id = ${profile}.id AND b.blocked_profile_type = ${profile}.type)
      OR (b.blocked_profile_id = ${viewer.id} AND b.blocked_profile_type = ${viewer.type}
        AND b.blocker_profile_id = ${profile}.id AND b.blocker_profile_type = ${profile}.type)
    )
    AND NOT EXISTS (
      SELECT 1 FROM mobile_user_blocks b
      WHERE (b.blocker_mobile_user_id = ${userId} AND (b.blocked_mobile_user_id = ${profile}.owner_id
        OR (${profile}.type = 'business' AND b.blocked_provider_id = ${profile}.id)))
      OR (b.blocker_mobile_user_id = ${profile}.owner_id AND (b.blocked_mobile_user_id = ${userId}
        OR (${viewer.type} = 'business' AND b.blocked_provider_id = ${viewer.id})))
    )
  `;
}

export function isEligibleDiscoveryProfile(userId: string, viewer: ProfileRef, profile: SQL) {
  return sql`
    NOT (${profile}.id = ${viewer.id} AND ${profile}.type = ${viewer.type})
    AND ${profile}.owner_id <> ${userId}
    AND NOT EXISTS (
      SELECT 1 FROM provider_memberships m WHERE ${profile}.type = 'business'
        AND m.provider_id = ${profile}.id AND m.mobile_user_id = ${userId} AND m.role = 'owner'
    )
    AND COALESCE(${profile}.show_in_follow_suggestions, NOT ${profile}.is_private)
    AND (NOT ${profile}.is_private OR ${profile}.allow_follow_requests)
    AND ${discoveryProfileVisibleTo(userId, viewer, profile)}
    AND NOT EXISTS (
      SELECT 1 FROM follow_suggestion_dismissals d
      WHERE d.viewer_profile_id = ${viewer.id} AND d.viewer_profile_type = ${viewer.type}
        AND d.target_profile_id = ${profile}.id AND d.target_profile_type = ${profile}.type
        AND d.expires_at > now()
    )
  `;
}

// Follow writes check privacy separately from existing relationship state.
// A retry still finds its original follow when the profile remains available.
export async function canFollowSuggestedProfile(
  userId: string, viewer: PublisherRef, target: PublisherRef, executor: Pick<typeof db, 'execute'> = db,
) {
  if (viewer.type === 'influencer' || target.type === 'influencer') return false;
  const [candidate] = await executor.execute(sql`
    SELECT 1 FROM (${activeDiscoveryProfiles}) candidate
    WHERE candidate.id = ${target.id} AND candidate.type = ${target.type}
      AND ${isEligibleDiscoveryProfile(userId, { id: viewer.id, type: viewer.type }, sql`candidate`)}
    LIMIT 1
  `);
  return Boolean(candidate);
}
