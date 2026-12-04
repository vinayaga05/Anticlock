import { sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  loadPublishers,
  publisherKey,
  type PublisherRef,
} from "../publishing/publisher.js";
import { getProfilePrivacy } from "../social/ProfileFollowService.js";

type MessagingDirectory = {
  purpose: "direct" | "group";
  profiles: PublisherRef[];
};

/** Search exposes basic profile cards, including private accounts, with no restricted content. */
export async function searchProfiles(
  userId: string,
  viewer: PublisherRef,
  query: string,
  directory?: MessagingDirectory,
  profileType?: "personal" | "business",
) {
  const term = query.trim().replace(/^@+/, "").toLowerCase();
  if (!term && !directory && !profileType) return [];
  const privacy = directory ? await getProfilePrivacy(viewer) : undefined;
  if (privacy && !privacy.allowMessages) return [];
  const directoryEligibility = directory && privacy ? sql`
    AND c.owner_id NOT IN (${userId}, ${privacy.ownerUserId})
    AND c.allow_messages
    AND NOT EXISTS (SELECT 1 FROM mobile_user_blocks b WHERE
      (b.blocker_mobile_user_id = ${privacy.ownerUserId} AND
        (b.blocked_mobile_user_id = c.owner_id OR (c.type = 'business' AND b.blocked_provider_id = c.id)))
      OR (b.blocker_mobile_user_id = c.owner_id AND
        (b.blocked_mobile_user_id IN (${userId}, ${privacy.ownerUserId}) OR
          (${viewer.type} = 'business' AND b.blocked_provider_id = ${viewer.id}))))
    AND (${directory.purpose === "group" ? sql`c.allow_follow_requests OR` : sql``} EXISTS (
      SELECT 1 FROM profile_follows f WHERE f.status = 'accepted' AND (
        (f.follower_profile_id = ${viewer.id} AND f.follower_profile_type = ${viewer.type} AND
          f.followed_profile_id = c.id AND f.followed_profile_type = c.type)
        OR (f.followed_profile_id = ${viewer.id} AND f.followed_profile_type = ${viewer.type} AND
          f.follower_profile_id = c.id AND f.follower_profile_type = c.type)
      )))
  ` : sql``;
  const directoryRefs = directory?.profiles;
  const allowedRefs = directoryRefs?.length ? sql`AND (${sql.join(
    directoryRefs.map(ref => sql`(c.id = ${ref.id} AND c.type = ${ref.type})`),
    sql` OR `,
  )})` : sql``;
  const typeFilter = profileType ? sql`AND c.type = ${profileType}` : sql``;
  // Filtering and ranking happen before LIMIT, so blocked matches never consume suggestions.
  const rows = await db.execute<{
    id: string;
    type: "personal" | "business";
  }>(sql`
    WITH candidates AS (
      SELECT u.id, 'personal' AS type, u.id AS owner_id,
        u.display_name AS name, coalesce(u.handle, '') AS handle, u.allow_messages, u.allow_follow_requests
      FROM mobile_users u WHERE u.is_active = true
      UNION ALL
      SELECT p.id, 'business' AS type, p.mobile_user_id AS owner_id,
        p.name, coalesce(nullif(btrim(p.public_profile #>> '{common,basic,handle}'), ''), nullif(btrim(p.public_profile ->> 'handle'), ''), '') AS handle,
        p.allow_messages, p.allow_follow_requests
      FROM providers p JOIN mobile_users owner ON owner.id = p.mobile_user_id
      WHERE p.status = 'active' AND owner.is_active = true
    ), visible AS (
      SELECT * FROM candidates c
      WHERE (${term} = '' OR strpos(lower(c.name), ${term}) > 0 OR strpos(lower(ltrim(c.handle, '@')), ${term}) > 0)
        ${typeFilter}
        AND NOT EXISTS (SELECT 1 FROM profile_blocks b WHERE
          (b.blocker_profile_id = ${viewer.id} AND b.blocker_profile_type = ${viewer.type} AND b.blocked_profile_id = c.id AND b.blocked_profile_type = c.type)
          OR (b.blocked_profile_id = ${viewer.id} AND b.blocked_profile_type = ${viewer.type} AND b.blocker_profile_id = c.id AND b.blocker_profile_type = c.type))
        AND NOT EXISTS (SELECT 1 FROM mobile_user_blocks b WHERE
          (b.blocker_mobile_user_id = ${userId} AND (b.blocked_mobile_user_id = c.owner_id OR b.blocked_provider_id = c.id))
          OR (b.blocked_mobile_user_id = ${userId} AND b.blocker_mobile_user_id = c.owner_id))
        ${directoryEligibility}
        ${allowedRefs}
    )
    SELECT id, type FROM visible
    ORDER BY CASE
      WHEN ${term} = '' THEN 0
      WHEN lower(ltrim(handle, '@')) = ${term} THEN 0
      WHEN lower(name) = ${term} THEN 1
      WHEN strpos(lower(ltrim(handle, '@')), ${term}) = 1 THEN 2
      WHEN strpos(lower(name), ${term}) = 1 THEN 3
      ELSE 4 END,
      lower(name), type, id
    LIMIT 20
  `);
  const refs = rows.map((row) => ({ id: row.id, type: row.type }));
  const profiles = await loadPublishers(refs);
  return refs.flatMap((ref) => {
    const profile = profiles.get(publisherKey(ref));
    if (!profile) return [];
    return [
      {
        id: profile.id,
        type: ref.type,
        displayName: profile.displayName,
        handle: profile.handle,
        avatarUrl: profile.avatarUrl,
        verified: profile.verified,
      },
    ];
  });
}
