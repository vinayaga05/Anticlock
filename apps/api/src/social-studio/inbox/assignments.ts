import type { TransactionSql } from 'postgres';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { resolveOwnedPublisher } from '../../publishing/publisher.js';
import { enabledInboxProviders } from './access.js';

const denied = () => new ApiError(403, 'social_assignment_forbidden', 'A publishing business owner or admin is required.');

async function requireManager(viewer: string, business: string) {
  if (!enabledInboxProviders().length) throw denied();
  const owner = await resolveOwnedPublisher(viewer, { type: 'business', id: business });
  if (owner.role !== 'owner' && owner.role !== 'admin') throw denied();
}

async function checkManager(tx: TransactionSql, viewer: string, business: string) {
  const [manager] = await tx`
    SELECT 1 FROM provider_memberships m
    JOIN mobile_users u ON u.id = m.mobile_user_id AND u.is_active
    JOIN providers b ON b.id = m.provider_id AND b.status = 'active'
    WHERE m.provider_id = ${business} AND m.mobile_user_id = ${viewer}
      AND m.role IN ('owner', 'admin')
    FOR SHARE OF m, b, u`;
  if (!manager) throw denied();
}

export async function searchAssignmentBusinesses(viewer: string, business: string, query: string) {
  await requireManager(viewer, business);
  const pattern = '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
  const businesses = await sql<{ id: string; name: string }[]>`
    SELECT id, name FROM providers
    WHERE status = 'active' AND listing_review_status = 'approved' AND id <> ${business}
      AND ((NOT is_private AND name ILIKE ${pattern}) OR id::text = ${query.toLowerCase()})
    ORDER BY name, id LIMIT 20`;
  return { businesses };
}

export async function assignSocialPost(viewer: string, business: string, post: string, recipient: string | null) {
  await requireManager(viewer, business);
  return sql.begin(async (tx) => {
    await checkManager(tx, viewer, business);
    const [source] = await tx<{ provider: string; public_video: boolean }[]>`
      SELECT p.provider, EXISTS (
        SELECT 1 FROM jsonb_array_elements(rev.snapshot->'content'->'plans') AS plan(value)
        WHERE value->>'platform' = 'youtube' AND value->>'visibility' = 'public'
      ) AS public_video
      FROM social_inbox_posts p
      JOIN social_studio_connections c ON c.id = p.connection_id AND c.business_id = p.business_id
        AND c.provider = p.provider AND c.external_id = p.account_id
      JOIN social_studio_targets t ON t.id = p.id AND t.business_id = p.business_id
        AND t.provider = p.provider AND t.external_id = p.account_id
        AND t.remote_id = p.external_id AND t.state = 'published'
      JOIN social_studio_revisions rev ON rev.id = t.revision_id AND rev.business_id = t.business_id
        AND rev.draft_id = t.draft_id AND rev.version = t.version
      WHERE p.id = ${post} AND p.business_id = ${business} AND p.provider IN ${tx(enabledInboxProviders())}
      FOR UPDATE OF p`;
    if (!source) throw new ApiError(404, 'social_post_unavailable', 'This published post is unavailable.');
    if (recipient) {
      const [partner] = await tx`
        SELECT 1 FROM providers WHERE id = ${recipient} AND id <> ${business}
          AND status = 'active' AND listing_review_status = 'approved'
        FOR SHARE`;
      if (!partner) throw new ApiError(404, 'social_assignment_business_unavailable', 'Choose an active Knock business.');
      if (source.provider === 'youtube' && !source.public_video)
        throw new ApiError(409, 'social_assignment_visibility', 'Only public YouTube videos can be assigned.');
      await tx`INSERT INTO social_inbox_assignments (post_id, business_id, assigned_by)
        VALUES (${post}, ${recipient}, ${viewer})
        ON CONFLICT (post_id) DO UPDATE SET business_id = excluded.business_id,
          assigned_by = excluded.assigned_by, assigned_at = now()
        WHERE social_inbox_assignments.business_id <> excluded.business_id`;
    } else {
      await tx`DELETE FROM social_inbox_assignments WHERE post_id = ${post}`;
    }
    await tx`UPDATE notifications SET read_at = now()
      WHERE type = 'social_comment' AND read_at IS NULL
        AND data->>'businessId' <> ${business}
        AND (${recipient}::uuid IS NULL OR data->>'businessId' <> ${recipient})
        AND data->>'threadId' IN (SELECT id::text FROM social_inbox_threads WHERE post_id = ${post})`;
    return { businessId: recipient };
  });
}
