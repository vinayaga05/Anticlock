import { sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  loadPublishers,
  publisherKey,
  type PublisherRef,
} from "../publishing/publisher.js";

/** Search exposes basic profile cards, including private accounts, with no restricted content. */
export async function searchProfiles(
  userId: string,
  viewer: PublisherRef,
  query: string
) {
  const term = query.trim().replace(/^@+/, "").toLowerCase();
  if (!term) return [];
  // Filtering and ranking happen before LIMIT, so blocked matches never consume suggestions.
  const rows = await db.execute<{
    id: string;
    type: "personal" | "business";
  }>(sql`
    WITH candidates AS (
      SELECT u.id, 'personal' AS type, u.id AS owner_id,
        u.display_name AS name, coalesce(u.handle, '') AS handle
      FROM mobile_users u WHERE u.is_active = true
      UNION ALL
      SELECT p.id, 'business' AS type, p.mobile_user_id AS owner_id,
        p.name, coalesce(nullif(btrim(p.public_profile #>> '{common,basic,handle}'), ''), nullif(btrim(p.public_profile ->> 'handle'), ''), '') AS handle
      FROM providers p JOIN mobile_users owner ON owner.id = p.mobile_user_id
      WHERE p.status = 'active' AND owner.is_active = true
    ), visible AS (
      SELECT * FROM candidates c
      WHERE (strpos(lower(c.name), ${term}) > 0 OR strpos(lower(ltrim(c.handle, '@')), ${term}) > 0)
        AND NOT EXISTS (SELECT 1 FROM profile_blocks b WHERE
          (b.blocker_profile_id = ${viewer.id} AND b.blocker_profile_type = ${viewer.type} AND b.blocked_profile_id = c.id AND b.blocked_profile_type = c.type)
          OR (b.blocked_profile_id = ${viewer.id} AND b.blocked_profile_type = ${viewer.type} AND b.blocker_profile_id = c.id AND b.blocker_profile_type = c.type))
        AND NOT EXISTS (SELECT 1 FROM mobile_user_blocks b WHERE
          (b.blocker_mobile_user_id = ${userId} AND (b.blocked_mobile_user_id = c.owner_id OR b.blocked_provider_id = c.id))
          OR (b.blocked_mobile_user_id = ${userId} AND b.blocker_mobile_user_id = c.owner_id))
    )
    SELECT id, type FROM visible
    ORDER BY CASE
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
