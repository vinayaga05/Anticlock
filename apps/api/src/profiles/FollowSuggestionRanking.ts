import { sql } from 'drizzle-orm';
import type { ProfileRef } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { activeDiscoveryProfiles, discoveryProfileVisibleTo, isEligibleDiscoveryProfile } from './FollowSuggestionEligibility.js';

const shortlistSize = 300;

type Rank = ProfileRef & {
  position: number | null;
  mutual_count: number;
  mutual_name: string | null;
  interest_reason: string | null;
  similar_topic: string | null;
};

const publicRecentPost = sql`
  p.status = 'published' AND p.visibility = 'public' AND p.format IN ('flash', 'clip')
  AND p.published_at >= now() - interval '180 days'
  AND (p.expires_at IS NULL OR p.expires_at > now())
`;

export async function rankFollowSuggestions(
  userId: string, viewer: ProfileRef, seed: ProfileRef | undefined, continuation?: { items: ProfileRef[]; limit: number },
) {
  const position = continuation ? sql`(selected.position - 1)::int` : sql`NULL::int`;
  const selectedProfiles = continuation ? sql`
    JOIN jsonb_array_elements(${JSON.stringify(continuation.items)}::jsonb) WITH ORDINALITY AS selected(entry, position)
      ON candidate.id = (selected.entry->>'id')::uuid AND candidate.type = selected.entry->>'type'
  ` : sql``;
  const seedProfile = seed ? sql`
    profile.id = ${seed.id} AND profile.type = ${seed.type}
  ` : sql`false`;
  const matchedOrder = continuation ? sql`candidate.position` : sql`
    coalesce(mutual.seed_follows, false) DESC, coalesce(mutual.total, 0) DESC,
    coalesce(seed_matches.total, 0) DESC, coalesce(interest_matches.total, 0) DESC,
    CASE WHEN activity.latest >= now() - interval '30 days' THEN 0
      WHEN activity.latest IS NOT NULL THEN 1
      WHEN candidate.updated_at >= now() - interval '30 days' THEN 2 ELSE 3 END,
    md5(${viewer.id} || candidate.type || candidate.id::text), candidate.id, candidate.type
  `;

  return db.execute<Rank>(sql`
    WITH active_profiles AS NOT MATERIALIZED (${activeDiscoveryProfiles}),
    seed_profile AS (
      SELECT profile.* FROM active_profiles profile
      JOIN profile_follows f ON f.followed_profile_id = profile.id AND f.followed_profile_type = profile.type
      WHERE ${seedProfile} AND f.follower_profile_id = ${viewer.id} AND f.follower_profile_type = ${viewer.type}
        AND f.status = 'accepted' AND ${discoveryProfileVisibleTo(userId, viewer, sql`profile`)}
    ), eligible AS (
      SELECT candidate.*, ${position} AS position FROM active_profiles candidate ${selectedProfiles}
      WHERE ${isEligibleDiscoveryProfile(userId, viewer, sql`candidate`)}
        AND ${seed ? sql`EXISTS (SELECT 1 FROM seed_profile)` : sql`true`}
        AND NOT EXISTS (
          SELECT 1 FROM profile_follows f
          WHERE f.follower_profile_id = ${viewer.id} AND f.follower_profile_type = ${viewer.type}
            AND f.followed_profile_id = candidate.id AND f.followed_profile_type = candidate.type
            AND f.status IN ('accepted', 'pending')
        )
    ), visible_connections AS (
      SELECT source.id, source.type, source.name, source.owner_id,
        EXISTS (SELECT 1 FROM seed_profile seed WHERE seed.id = source.id AND seed.type = source.type) AS is_seed
      FROM profile_follows f
      JOIN active_profiles source ON source.id = f.followed_profile_id AND source.type = f.followed_profile_type
      WHERE f.follower_profile_id = ${viewer.id} AND f.follower_profile_type = ${viewer.type}
        AND f.status = 'accepted' AND source.show_follower_lists
        AND ${discoveryProfileVisibleTo(userId, viewer, sql`source`)}
    ), mutual AS (
      SELECT candidate.id, candidate.type, count(*)::int AS total,
        (array_agg(source.name ORDER BY source.is_seed DESC, source.id, source.type))[1] AS top_name,
        bool_or(source.is_seed) AS seed_follows
      FROM visible_connections source JOIN profile_follows f
        ON f.follower_profile_id = source.id AND f.follower_profile_type = source.type AND f.status = 'accepted'
      JOIN eligible candidate ON candidate.id = f.followed_profile_id AND candidate.type = f.followed_profile_type
      WHERE ${discoveryProfileVisibleTo(sql`source.owner_id`, { id: sql`source.id`, type: sql`source.type` }, sql`candidate`)}
      GROUP BY candidate.id, candidate.type
    ), selected_interests AS (
      SELECT i.id, i.name, lower(regexp_replace(i.name, '[^a-zA-Z0-9]+', '', 'g')) AS tag,
        lower(regexp_replace(i.name, '[^a-zA-Z0-9]+', '_', 'g')) AS underscored_tag
      FROM mobile_user_interests ui JOIN interest_options i ON i.id = ui.interest_id
      WHERE ui.mobile_user_id = ${userId} AND i.is_active
    ), recent_posts AS (
      SELECT p.publisher_profile_id AS id, p.publisher_profile_type AS type,
        p.service_category_id, p.hashtags, p.published_at
      FROM content_posts p JOIN eligible candidate
        ON candidate.id = p.publisher_profile_id AND candidate.type = p.publisher_profile_type AND NOT candidate.is_private
      WHERE ${publicRecentPost}
    ), seed_recent_posts AS (
      SELECT p.hashtags FROM content_posts p JOIN seed_profile seed
        ON seed.id = p.publisher_profile_id AND seed.type = p.publisher_profile_type AND NOT seed.is_private
      WHERE ${publicRecentPost}
      ORDER BY p.published_at DESC, p.id LIMIT 40
    ), seed_tags AS (
      SELECT DISTINCT tags.tag FROM seed_recent_posts p
      CROSS JOIN LATERAL jsonb_array_elements_text(p.hashtags) AS tags(tag)
      WHERE tags.tag ~ '^[a-z0-9][a-z0-9_]{0,49}$'
    ), activity AS (
      SELECT id, type, max(published_at) AS latest FROM recent_posts GROUP BY id, type
    ), interest_matches AS (
      SELECT p.id, p.type, count(DISTINCT i.id)::int AS total, min(i.name) AS label
      FROM recent_posts p JOIN selected_interests i ON p.service_category_id = i.id
        OR p.hashtags ? i.id OR (i.tag <> '' AND p.hashtags ? i.tag)
        OR (i.underscored_tag <> '' AND p.hashtags ? i.underscored_tag)
      GROUP BY p.id, p.type
    ), seed_matches AS (
      SELECT p.id, p.type, count(DISTINCT tags.tag)::int AS total,
        replace(min(tags.tag), '_', ' ') AS label
      FROM recent_posts p JOIN seed_tags tags ON p.hashtags ? tags.tag
      GROUP BY p.id, p.type
    )
    SELECT candidate.id, candidate.type, candidate.position,
      coalesce(mutual.total, 0) AS mutual_count, mutual.top_name AS mutual_name,
      interest_matches.label AS interest_reason, seed_matches.label AS similar_topic
    FROM eligible candidate
    LEFT JOIN mutual ON mutual.id = candidate.id AND mutual.type = candidate.type
    LEFT JOIN activity ON activity.id = candidate.id AND activity.type = candidate.type
    LEFT JOIN interest_matches ON interest_matches.id = candidate.id AND interest_matches.type = candidate.type
    LEFT JOIN seed_matches ON seed_matches.id = candidate.id AND seed_matches.type = candidate.type
    ORDER BY ${matchedOrder}
    LIMIT ${continuation ? continuation.limit + 1 : shortlistSize}
  `);
}

export function followSuggestionReason(rank: Rank) {
  const name = rank.mutual_name?.trim();
  if (name && rank.mutual_count > 0) {
    const others = rank.mutual_count - 1;
    return `Followed by ${name}${others ? ` and ${others} ${others === 1 ? 'other' : 'others'}` : ''}`;
  }
  const topic = rank.similar_topic ?? rank.interest_reason;
  return topic ? `Posts about ${topic.toLowerCase()}` : undefined;
}
