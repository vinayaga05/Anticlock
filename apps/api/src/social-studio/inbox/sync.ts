import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { publishContentEvent } from '../../realtime/contentEvents.js';
import { enabledInboxProviders, inboxCredentials, type InboxConnection } from './access.js';
import { fetchMetaComment, subscribeMetaAccount } from './meta-client.js';
import { scanMeta } from './meta-scan.js';
import { pollYoutube, type YoutubePollState } from './youtube.js';
import { applyComments, findPost, type Post } from './store.js';
import type { MetaInboxProvider, MetaWebhookEvent } from './meta-webhook.js';

type Event = {
  id: string;
  provider: MetaInboxProvider;
  account_id: string;
  post_id: string;
  comment_id: string;
  parent_id: string | null;
  kind: MetaWebhookEvent['kind'];
  occurred_at: string;
  lease: string;
  failures: number;
};
const after = (seconds: number) => new Date(Date.now() + 1000 * seconds).toISOString();
const errorStatus = (error: unknown) =>
  error instanceof Error && 'status' in error ? Number(error.status) : undefined;

function notifyPostChange(post: Post) {
  return sql<{ business_id: string }[]>`SELECT business_id FROM social_inbox_assignments WHERE post_id = ${post.id}`
    .then(([assignment]) => Promise.all([
      publishContentEvent({ type: 'social-inbox.changed', businessId: post.business_id }),
      ...(assignment ? [publishContentEvent({ type: 'social-inbox.changed', businessId: assignment.business_id })] : []),
    ]))
    .catch(() => console.warn(JSON.stringify({ metric: 'studio_social_inbox_event_failed' })));
}

export async function processMetaEvent() {
  const providers = enabledInboxProviders().filter((provider) => provider !== 'youtube');
  if (!providers.length) return false;
  const [row] = await sql<Event[]>`WITH candidate AS (
    SELECT id FROM social_inbox_events WHERE NOT done AND next_at<=now() AND expires_at>now()
      AND provider IN ${sql(providers)} ORDER BY next_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE social_inbox_events e SET lease=gen_random_uuid(),next_at=now()+interval '5 minutes'
    FROM candidate WHERE e.id=candidate.id RETURNING e.*`;
  if (!row) return false;
  const post = await findPost(row.provider, row.account_id, row.post_id);
  if (!post) {
    await sql`UPDATE social_inbox_events SET lease=NULL,next_at=now()+interval '2 minutes'
      WHERE id=${row.id} AND lease=${row.lease}`;
    return true;
  }
  const observedAt = new Date().toISOString();
  try {
    const { credentials } = await inboxCredentials(post.business_id, post.connection_id, post.account_id);
    const event: MetaWebhookEvent = {
      key: row.id,
      provider: row.provider,
      accountId: row.account_id,
      postId: row.post_id,
      commentId: row.comment_id,
      parentId: row.parent_id,
      kind: row.kind,
      occurredAt: new Date(row.occurred_at).toISOString(),
    };
    const comment = await fetchMetaComment({ ...event, credentials });
    const comments = [comment];
    if (comment.parentId && !comment.deleted) {
      const [known] =
        await sql`SELECT 1 FROM social_inbox_comments WHERE post_id=${post.id} AND external_id=${comment.parentId}`;
      if (!known) {
        try {
          comments.unshift(
            await fetchMetaComment({ ...event, commentId: comment.parentId, parentId: null, credentials }),
          );
        } catch (error) {
          if (errorStatus(error) !== 404) throw error;
        }
      }
    }
    const changed = await sql.begin(async (tx) => {
      const [event] =
        await tx`SELECT id FROM social_inbox_events WHERE id=${row.id} AND lease=${row.lease} FOR UPDATE`;
      if (!event) return false;
      const [active] = await tx`SELECT 1 FROM social_inbox_posts WHERE id=${post.id} FOR UPDATE`;
      let changed = false;
      if (active && enabledInboxProviders().includes(post.provider)) {
        changed = await applyComments(tx, post, comments, { observedAt, notify: true });
        await tx`UPDATE social_inbox_posts SET last_synced_at=greatest(last_synced_at,${observedAt}),sync_status='ready' WHERE id=${post.id}`;
      }
      await tx`UPDATE social_inbox_events SET done=true,lease=NULL WHERE id=${row.id}`;
      return changed;
    });
    if (changed) void notifyPostChange(post);
  } catch (error) {
    const reconnect = errorStatus(error) === 403;
    const seconds =
      errorStatus(error) === 429
        ? 1800
        : reconnect
        ? 900
        : Math.min(1800, 2 ** Math.min(row.failures, 6) * 30);
    await sql`UPDATE social_inbox_events SET lease=NULL,next_at=${after(seconds)},failures=failures+1
      WHERE id=${row.id} AND lease=${row.lease}`;
    if (errorStatus(error) !== 404) {
      await sql`UPDATE social_inbox_posts SET sync_status=${
        reconnect ? 'needs_reconnect' : 'delayed'
      } WHERE id=${post.id}`;
    }
  }
  return true;
}

async function takeYoutubeQuota() {
  const configured = Number(process.env.SOCIAL_STUDIO_YOUTUBE_INBOX_DAILY_QUOTA);
  const limit =
    Number.isSafeInteger(configured) && configured > 0 && configured <= 100000 ? configured : 2500;
  const [used] = await sql`INSERT INTO social_inbox_quota(quota_day,used)
    VALUES ((now() AT TIME ZONE 'America/Los_Angeles')::date,1)
    ON CONFLICT (quota_day) DO UPDATE SET used=social_inbox_quota.used+1 WHERE social_inbox_quota.used<${limit}
    RETURNING used`;
  return !!used;
}

export async function pollInboxPost(provider: 'meta' | 'youtube', businessId?: string) {
  const providers = enabledInboxProviders().filter((item) =>
    provider === 'youtube' ? item === 'youtube' : item !== 'youtube',
  );
  if (!providers.length) return false;
  const [post] = await sql<Post[]>`WITH candidate AS (
    SELECT id FROM social_inbox_posts WHERE provider IN ${sql(providers)} AND due_at<=now()
      AND (lease_until IS NULL OR lease_until<=now())
      ${businessId ? sql`AND business_id=${businessId}` : sql``}
      ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE social_inbox_posts p SET lease=gen_random_uuid(),lease_until=now()+interval '5 minutes'
      FROM candidate WHERE p.id=candidate.id RETURNING p.*`;
  if (!post) return false;
  const now = new Date();
  const observedAt = now.toISOString();
  try {
    // Channel verification also spends a YouTube Data API unit.
    if (post.provider === 'youtube' && !(await takeYoutubeQuota())) {
      await sql`UPDATE social_inbox_posts SET lease=NULL,lease_until=NULL,sync_status='delayed',due_at=${after(
        900,
      )}
        WHERE id=${post.id} AND lease=${post.lease}`;
      return true;
    }
    const { credentials } = await inboxCredentials(post.business_id, post.connection_id, post.account_id);
    const result =
      post.provider === 'youtube'
        ? await (async () => {
            const poll = await pollYoutube({
              videoId: post.external_id,
              channelId: post.account_id,
              accessToken: credentials.access,
              state: post.cursor as YoutubePollState | null,
              now,
              maxRequests: 6,
              takeQuota: takeYoutubeQuota,
            });
            const status =
              poll.status === 'missing'
                ? 'disabled'
                : poll.status === 'retry' || poll.status === 'rate_limited'
                ? 'delayed'
                : poll.status;
            return {
              cursor: poll.state,
              comments: poll.comments,
              snapshots: poll.reconcile,
              removedIds: poll.removedIds,
              due: poll.nextPollAt,
              status,
            };
          })()
        : await (async () => {
            const aliases = await sql`SELECT object_id FROM social_inbox_aliases WHERE post_id=${post.id}
            ORDER BY (object_id=${post.external_id}) DESC,object_id`;
            const scan = await scanMeta(
              post,
              aliases.map((alias) => alias.object_id as string),
              credentials,
              observedAt,
            );
            return { ...scan, removedIds: [] };
          })();
    const changed = await sql.begin(async (tx) => {
      const [active] =
        await tx`SELECT id FROM social_inbox_posts WHERE id=${post.id} AND lease=${post.lease} FOR UPDATE`;
      if (!active) return false;
      if (!enabledInboxProviders().includes(post.provider)) {
        await tx`UPDATE social_inbox_posts SET lease=NULL,lease_until=NULL WHERE id=${post.id}`;
        return false;
      }
      const changed = await applyComments(tx, post, result.comments, {
        observedAt,
        notify: !!post.last_synced_at,
        snapshots: result.snapshots,
        removedIds: result.removedIds,
      });
      await tx`UPDATE social_inbox_posts SET cursor=${JSON.stringify(result.cursor)}::jsonb,
        lease=NULL,lease_until=NULL,sync_status=${result.status},due_at=${result.due},
        last_synced_at=CASE WHEN ${
          result.status === 'ready'
        } THEN greatest(last_synced_at,${observedAt}) ELSE last_synced_at END
        WHERE id=${post.id}`;
      return changed;
    });
    if (changed) void notifyPostChange(post);
  } catch (error) {
    const status = errorStatus(error);
    const reconnect = status === 403 || (error instanceof ApiError && error.code === 'oauth_unavailable');
    await sql`UPDATE social_inbox_posts SET lease=NULL,lease_until=NULL,
      sync_status=${reconnect ? 'needs_reconnect' : status === 404 ? 'disabled' : 'delayed'},due_at=${after(
      reconnect ? 900 : status === 429 ? 1800 : 300,
    )}
      WHERE id=${post.id} AND lease=${post.lease}`;
  }
  return true;
}

export async function subscribeNextMetaAccount() {
  const providers = enabledInboxProviders().filter((provider) => provider !== 'youtube');
  if (!providers.length) return false;
  await sql`INSERT INTO social_inbox_meta_accounts(connection_id)
    SELECT c.id FROM social_studio_connections c JOIN providers p ON p.id=c.business_id AND p.status='active'
    WHERE c.provider IN ${sql(providers)} AND NOT EXISTS(
      SELECT 1 FROM social_inbox_meta_accounts ready WHERE ready.connection_id=c.id)
    ORDER BY c.id LIMIT 50 ON CONFLICT DO NOTHING`;
  const [account] = await sql<(InboxConnection & { provider: MetaInboxProvider })[]>`WITH candidate AS (
      SELECT m.connection_id FROM social_inbox_meta_accounts m
      JOIN social_studio_connections c ON c.id=m.connection_id
      WHERE m.next_at<=now() AND c.provider IN ${sql(providers)}
      ORDER BY m.next_at LIMIT 1 FOR UPDATE OF m SKIP LOCKED
    ) UPDATE social_inbox_meta_accounts m SET next_at=now()+interval '10 minutes'
      FROM candidate,social_studio_connections c WHERE m.connection_id=candidate.connection_id AND c.id=m.connection_id
      RETURNING c.*`;
  if (!account) return false;
  try {
    const { credentials } = await inboxCredentials(account.business_id, account.id, account.external_id);
    await subscribeMetaAccount({ provider: account.provider, credentials, accountId: account.external_id });
    await sql`UPDATE social_inbox_meta_accounts SET status='ready',next_at=now()+interval '1 day',checked_at=now()
      WHERE connection_id=${account.id}`;
  } catch (error) {
    const status = errorStatus(error);
    await sql`UPDATE social_inbox_meta_accounts SET status=${status === 403 ? 'needs_reconnect' : 'delayed'},
      next_at=${after(status === 429 ? 1800 : 900)} WHERE connection_id=${account.id}`;
  }
  return true;
}
