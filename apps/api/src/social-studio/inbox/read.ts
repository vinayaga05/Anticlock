import type {
  SocialInboxAccount,
  SocialInboxComment,
  SocialInboxDetail,
  SocialInboxPage,
  SocialInboxMedia,
  SocialInboxPostsPage,
  SocialInboxProvider,
  SocialInboxSummary,
  SocialInboxThread,
} from '@anticlock/contracts/social-inbox';
import type { TransactionSql } from 'postgres';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { listOwnedPublishers, PUBLISHING_ROLES, resolveOwnedPublisher } from '../../publishing/publisher.js';
import { readOriginal } from '../assets.js';
import { canSyncAccount, enabledInboxProviders, type InboxConnection } from './access.js';

const threadPageSize = 25;
const replyPageSize = 50;
const empty = (): SocialInboxSummary => ({ businesses: [], unreadCount: 0 });
const unavailable = () =>
  new ApiError(404, 'social_thread_unavailable', 'This comment thread is unavailable.');
const roles = [...PUBLISHING_ROLES];

type ConnectionStatus = InboxConnection & {
  last_synced_at: Date | string | null;
  meta_status: string | null;
  needs_attention: boolean | null;
  delayed: boolean | null;
  all_disabled: boolean | null;
};
type Filters = {
  accountId?: string;
  postId?: string;
  provider?: SocialInboxProvider;
  unread?: boolean;
  before?: string;
};

function accountStatus(row: ConnectionStatus): SocialInboxAccount {
  const needsReconnect = !canSyncAccount(row) || row.needs_attention || row.meta_status === 'needs_reconnect';
  const disabled = row.all_disabled || row.meta_status === 'disabled';
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    lastSyncedAt: row.last_synced_at ? new Date(row.last_synced_at).toISOString() : null,
    syncStatus: needsReconnect
      ? 'needs_reconnect'
      : disabled
      ? 'disabled'
      : row.delayed || row.meta_status === 'delayed'
      ? 'delayed'
      : row.last_synced_at
      ? 'ready'
      : 'pending',
  };
}

function membership(tx: TransactionSql, viewer: string, business: string) {
  return tx`JOIN provider_memberships m ON m.provider_id = ${business}
    AND m.mobile_user_id = ${viewer} AND m.role IN ${tx(roles)}
    JOIN mobile_users staff ON staff.id = m.mobile_user_id AND staff.is_active
    JOIN providers b ON b.id = m.provider_id AND b.status = 'active'`;
}

function postAssignment(tx: TransactionSql, business: string) {
  return tx`(p.business_id = ${business} OR assignment.business_id = ${business})`;
}

function candidateConnections(
  tx: TransactionSql,
  viewer: string,
  business: string,
  providers: SocialInboxProvider[],
) {
  return tx`
    SELECT c.id, c.business_id, c.provider, c.external_id, c.name, c.scopes,
           c.needs_reconnect, c.config_id, c.expires_at
    FROM social_studio_connections c
    ${membership(tx, viewer, business)}
    JOIN providers publisher ON publisher.id = c.business_id AND publisher.status = 'active'
    WHERE c.provider IN ${tx(providers)}
      AND (c.business_id = ${business} OR EXISTS (
        SELECT 1 FROM social_inbox_assignments assignment
        JOIN social_inbox_posts p ON p.id = assignment.post_id AND p.connection_id = c.id
        WHERE assignment.business_id = ${business}
      ))`;
}

async function accountHealth(tx: TransactionSql, viewer: string, business: string) {
  const providers = enabledInboxProviders();
  if (!providers.length) return [];
  return tx<ConnectionStatus[]>`
    SELECT c.*, meta.status AS meta_status, health.*
    FROM (${candidateConnections(tx, viewer, business, providers)}) c
    LEFT JOIN social_inbox_meta_accounts meta ON meta.connection_id = c.id
    LEFT JOIN LATERAL (
      SELECT max(p.last_synced_at) AS last_synced_at,
             bool_or(p.sync_status = 'needs_reconnect') AS needs_attention,
             bool_or(p.sync_status = 'delayed') AS delayed,
             bool_and(p.sync_status = 'disabled') AS all_disabled
      FROM social_inbox_posts p
      LEFT JOIN social_inbox_assignments assignment ON assignment.post_id = p.id
      WHERE p.connection_id = c.id AND p.business_id = c.business_id
        AND p.provider = c.provider AND p.account_id = c.external_id
        AND ${postAssignment(tx, business)}
    ) health ON true
    ORDER BY c.name, c.id`;
}

function visiblePosts(tx: TransactionSql, viewer: string, business: string) {
  return tx`FROM social_inbox_posts p
    JOIN social_studio_connections c ON c.id = p.connection_id AND c.business_id = p.business_id
      AND c.provider = p.provider AND c.external_id = p.account_id
    JOIN providers publisher ON publisher.id = p.business_id AND publisher.status = 'active'
    ${membership(tx, viewer, business)}
    LEFT JOIN social_inbox_assignments assignment ON assignment.post_id = p.id
    JOIN social_studio_targets target ON target.id = p.id AND target.business_id = p.business_id
      AND target.provider = p.provider AND target.external_id = p.account_id
      AND target.remote_id = p.external_id AND target.state = 'published'
    JOIN social_studio_revisions rev ON rev.id = target.revision_id AND rev.business_id = target.business_id
      AND rev.draft_id = target.draft_id AND rev.version = target.version`;
}

// The preview is the first asset frozen with the approved publication. Join
// the revision's asset relation as well as the snapshot so draft media can't leak.
function postMedia(tx: TransactionSql) {
  return tx`LEFT JOIN LATERAL (
    SELECT asset.id, asset.mime
    FROM social_studio_revision_assets frozen
    JOIN social_studio_assets asset ON asset.id = frozen.asset_id
      AND asset.business_id = frozen.business_id AND asset.ready
    WHERE frozen.business_id = rev.business_id AND frozen.revision_id = rev.id
      AND asset.id::text = rev.snapshot->'assets'->0->>'id'
      AND asset.mime IN ('video/mp4', 'image/jpeg', 'image/png')
    LIMIT 1
  ) media ON true`;
}

function mediaReference(business: string, post: string, mime: string | null): SocialInboxMedia | null {
  if (!mime) return null;
  const path = `/v1/social-inbox/businesses/${business}/posts/${post}/media`;
  return mime === 'video/mp4'
    ? { kind: 'video', playbackUrl: path, thumbnailUrl: null }
    : { kind: 'image', playbackUrl: null, thumbnailUrl: path };
}

export async function readSocialPostMedia(viewer: string, business: string, post: string, request: Request) {
  await requireBusiness(viewer, business);
  const providers = enabledInboxProviders();
  if (!providers.length) throw unavailable();
  const source = await sql.begin('isolation level repeatable read read only', async (tx) => {
    const [row] = await tx<{ businessId: string; assetId: string }[]>`
      SELECT p.business_id AS "businessId", media.id AS "assetId"
      ${visiblePosts(tx, viewer, business)} ${postMedia(tx)}
      WHERE p.id = ${post} AND ${postAssignment(tx, business)} AND p.provider IN ${tx(providers)}
        AND media.id IS NOT NULL`;
    return row;
  });
  if (!source) throw new ApiError(404, 'social_media_unavailable', 'Post media is unavailable.');
  return readOriginal(source.businessId, source.assetId, request);
}

function visibleThreads(tx: TransactionSql, viewer: string, business: string) {
  return tx`${visiblePosts(tx, viewer, business)}
    JOIN social_inbox_threads th ON th.post_id = p.id AND p.sync_status NOT IN ('disabled', 'needs_reconnect')
    JOIN social_inbox_comments root ON root.post_id = p.id AND root.thread_id = th.id
      AND root.external_id = th.root_external_id AND root.parent_external_id IS NULL AND NOT root.deleted
    LEFT JOIN social_inbox_reads read ON read.thread_id = th.id AND read.user_id = ${viewer}`;
}

function threadFields(tx: TransactionSql) {
  return tx`th.id, c.id AS "accountId", c.name AS "accountName", p.provider,
    ${postFields(tx)}, root.author_name AS "authorName", root.body AS text,
    root.posted_at AS "createdAt", GREATEST(th.activity_at, root.updated_at) AS "updatedAt",
    th.revision > COALESCE(read.revision, 0) AS unread, th.revision::text AS "readCursor",
    (SELECT COUNT(*)::int FROM social_inbox_comments reply WHERE reply.thread_id = th.id
      AND reply.post_id = p.id AND reply.parent_external_id IS NOT NULL AND NOT reply.deleted) AS "replyCount"`;
}

function postFields(tx: TransactionSql) {
  return tx`COALESCE(NULLIF(BTRIM(COALESCE(plan.value->>'title', rev.snapshot->'content'->>'title')), ''),
      CASE WHEN p.provider = 'youtube' THEN 'YouTube video' ELSE 'Social post' END) AS "postTitle",
    LEFT(COALESCE(plan.value->>'text',
      CASE WHEN p.provider='youtube' THEN rev.snapshot->'content'->>'description' END,
      rev.snapshot->'content'->>'text', ''), 600) AS "postPreview",
    target.native_url AS "postUrl"`;
}

function platformPlan(tx: TransactionSql) {
  return tx`LEFT JOIN LATERAL (
    SELECT value FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(rev.snapshot->'content'->'plans') = 'array' THEN rev.snapshot->'content'->'plans'
           ELSE '[]'::jsonb END
    )
    WHERE value->>'platform' = p.provider LIMIT 1
  ) plan ON true`;
}

const providerHosts: Record<SocialInboxProvider, string[]> = {
  facebook: ['facebook.com', 'fb.watch'],
  instagram: ['instagram.com'],
  youtube: ['youtube.com', 'youtu.be'],
};
function withPublicUrl<T extends { provider: SocialInboxProvider; postUrl: string | null }>(row: T): T {
  let postUrl: string | null = null;
  if (row.postUrl) {
    try {
      const parsed = new URL(row.postUrl);
      if (
        parsed.protocol === 'https:' &&
        !parsed.username &&
        !parsed.password &&
        !parsed.port &&
        providerHosts[row.provider].some(
          (host) => parsed.hostname === host || parsed.hostname.endsWith('.' + host),
        )
      ) {
        postUrl = parsed.href;
      }
    } catch {
      /* Older deliveries may not have a native permalink. */
    }
  }
  return { ...row, postUrl };
}

export async function socialInboxSummary(viewer: string): Promise<SocialInboxSummary> {
  if (!enabledInboxProviders().length) return empty();
  const businesses = (await listOwnedPublishers(viewer))
    .filter((entry) => entry.ref.type === 'business')
    .map((entry) => ({ id: entry.ref.id, name: entry.publisher.displayName }));
  if (!businesses.length) return empty();
  return sql.begin('isolation level repeatable read read only', async (tx) => {
    const summaries = await Promise.all(businesses.map(async (business) => {
      const accounts = await accountHealth(tx, viewer, business.id);
      const eligible = accounts.filter(canSyncAccount).map((account) => account.id);
      const [unread] = eligible.length
        ? await tx<{ count: number }[]>`
          SELECT COUNT(*)::int AS count
          ${visibleThreads(tx, viewer, business.id)}
          WHERE ${postAssignment(tx, business.id)} AND c.id IN ${tx(eligible)}
            AND th.revision > COALESCE(read.revision, 0)`
        : [];
      return { ...business, accounts: accounts.map(accountStatus), unreadCount: unread?.count ?? 0 };
    }));
    return {
      businesses: summaries,
      unreadCount: summaries.reduce((total, row) => total + row.unreadCount, 0),
    };
  });
}

async function requireBusiness(viewer: string, business: string) {
  if (!enabledInboxProviders().length) throw unavailable();
  await resolveOwnedPublisher(viewer, { id: business, type: 'business' });
}

async function allowedAccounts(tx: TransactionSql, viewer: string, business: string) {
  const providers = enabledInboxProviders();
  if (!providers.length) return [];
  const rows = await tx<InboxConnection[]>`${candidateConnections(tx, viewer, business, providers)}`;
  return rows.filter(canSyncAccount).map((account) => account.id);
}

export async function listSocialPosts(
  viewer: string,
  business: string,
  filters: Pick<Filters, 'accountId' | 'provider' | 'before'>,
): Promise<SocialInboxPostsPage> {
  await requireBusiness(viewer, business);
  return sql.begin('isolation level repeatable read read only', async (tx) => {
    const accounts = await accountHealth(tx, viewer, business);
    if (!accounts.length) return { items: [], next: null };
    const eligible = accounts.filter(canSyncAccount).map((account) => account.id);
    type CatalogRow = SocialInboxPostsPage['items'][number] & {
      contentId: string;
      mime: string | null;
      anchorId: string;
      sync_status: string;
    };
    const rows = await tx<CatalogRow[]>`
      WITH visible AS (
        SELECT p.id, p.provider, c.id AS "accountId", c.name AS "accountName", ${postFields(tx)},
          target.updated_at AS "publishedAt", p.sync_status, media.mime,
          CASE WHEN media.mime = 'video/mp4' AND
            jsonb_array_length(CASE WHEN jsonb_typeof(rev.snapshot->'assets') = 'array'
              THEN rev.snapshot->'assets' ELSE '[]'::jsonb END) = 1
            THEN media.id ELSE rev.id END AS "contentId",
          assignment.business_id AS "assignedBusinessId", beneficiary.name AS "assignedBusinessName",
          (p.business_id = ${business} AND m.role IN ('owner', 'admin')) AS "canAssign"
        ${visiblePosts(tx, viewer, business)} ${platformPlan(tx)} ${postMedia(tx)}
        LEFT JOIN providers beneficiary ON beneficiary.id = assignment.business_id
        WHERE ${postAssignment(tx, business)} AND c.id IN ${tx(accounts.map((account) => account.id))}
          ${filters.accountId ? tx`AND c.id = ${filters.accountId}` : tx``}
          ${filters.provider ? tx`AND p.provider = ${filters.provider}` : tx``}
      ),
      anchors AS (
        SELECT DISTINCT ON ("contentId") "contentId", id, "publishedAt" FROM visible
        ORDER BY "contentId", "publishedAt" DESC, id DESC
      ),
      page AS (
        SELECT * FROM anchors
        ${filters.before ? tx`WHERE ("publishedAt", id) < (
          SELECT anchor."publishedAt", anchor.id FROM anchors anchor
          JOIN visible item ON item."contentId" = anchor."contentId"
          WHERE item.id = ${filters.before}
        )` : tx``}
        ORDER BY "publishedAt" DESC, id DESC LIMIT ${threadPageSize + 1}
      )
      SELECT item.*, page.id AS "anchorId", counts."threadCount", counts."unreadCount"
      FROM page JOIN visible item ON item."contentId" = page."contentId"
      CROSS JOIN LATERAL (
        SELECT COUNT(*)::int AS "threadCount",
          COUNT(*) FILTER (WHERE th.revision > COALESCE(read.revision, 0))::int AS "unreadCount"
        FROM social_inbox_threads th
        JOIN social_inbox_comments root ON root.post_id = item.id AND root.thread_id = th.id
          AND root.external_id = th.root_external_id AND root.parent_external_id IS NULL AND NOT root.deleted
        LEFT JOIN social_inbox_reads read ON read.thread_id = th.id AND read.user_id = ${viewer}
        WHERE th.post_id = item.id AND item.sync_status NOT IN ('disabled', 'needs_reconnect')
          ${eligible.length ? tx`AND item."accountId" IN ${tx(eligible)}` : tx`AND false`}
      ) counts
      ORDER BY page."publishedAt" DESC, page.id DESC, item."publishedAt" DESC, item.id DESC`;
    const anchors = [...new Set(rows.map((row) => row.anchorId))];
    const overflow = anchors[threadPageSize];
    const items = rows.filter((row) => row.anchorId !== overflow).map(({ anchorId: _anchor, mime, sync_status: _syncStatus, ...row }) => {
      return {
        ...withPublicUrl(row),
        publishedAt: row.publishedAt ? new Date(row.publishedAt).toISOString() : null,
        media: mediaReference(business, row.id, mime),
      };
    });
    return { items, next: overflow ? anchors[threadPageSize - 1] : null };
  });
}

export async function listSocialThreads(
  viewer: string,
  business: string,
  filters: Filters,
): Promise<SocialInboxPage> {
  await requireBusiness(viewer, business);
  return sql.begin('isolation level repeatable read read only', async (tx) => {
    const accounts = await allowedAccounts(tx, viewer, business);
    if (!accounts.length) return { items: [], next: null };
    const rows = await tx<SocialInboxThread[]>`
      SELECT ${threadFields(tx)} ${visibleThreads(tx, viewer, business)} ${platformPlan(tx)}
      WHERE ${postAssignment(tx, business)} AND c.id IN ${tx(accounts)}
        ${filters.accountId ? tx`AND c.id = ${filters.accountId}` : tx``}
        ${filters.provider ? tx`AND p.provider = ${filters.provider}` : tx``}
        ${filters.postId ? tx`AND p.id = ${filters.postId}` : tx``}
        ${filters.unread ? tx`AND th.revision > COALESCE(read.revision, 0)` : tx``}
        ${
          filters.before
            ? tx`AND (th.activity_at, th.id) < (
          SELECT anchor.activity_at, anchor.id
          FROM social_inbox_threads anchor JOIN social_inbox_posts source ON source.id = anchor.post_id
          LEFT JOIN social_inbox_assignments assigned ON assigned.post_id = source.id
          WHERE anchor.id = ${filters.before}
            AND (source.business_id = ${business} OR assigned.business_id = ${business})
            ${filters.postId ? tx`AND source.id = ${filters.postId}` : tx``}
            AND source.connection_id IN ${tx(accounts)}
        )`
            : tx``
        }
      ORDER BY th.activity_at DESC, th.id DESC LIMIT ${threadPageSize + 1}`;
    const items = rows.slice(0, threadPageSize).map(withPublicUrl);
    return { items, next: rows.length > threadPageSize ? items[items.length - 1].id : null };
  });
}

export async function socialThread(
  viewer: string,
  business: string,
  threadId: string,
  repliesAfter?: string,
): Promise<SocialInboxDetail> {
  await requireBusiness(viewer, business);
  return sql.begin('isolation level repeatable read read only', async (tx) => {
    const accounts = await allowedAccounts(tx, viewer, business);
    if (!accounts.length) throw unavailable();
    const [thread] = await tx<(SocialInboxThread & { rootCommentId: string; canReply: boolean; postId: string; mime: string | null })[]>`
      SELECT ${threadFields(tx)}, root.id AS "rootCommentId", p.id AS "postId", media.mime,
        (p.business_id = ${business} AND m.role IN ('owner', 'admin')) AS "canReply"
      ${visibleThreads(tx, viewer, business)} ${platformPlan(tx)} ${postMedia(tx)}
      WHERE ${postAssignment(tx, business)} AND c.id IN ${tx(accounts)} AND th.id = ${threadId}`;
    if (!thread) throw unavailable();
    const rows = await tx<SocialInboxComment[]>`
      SELECT child.id, parent.id AS "parentId", child.author_name AS "authorName", child.body AS text,
        child.posted_at AS "createdAt", child.updated_at AS "updatedAt"
      FROM social_inbox_comments child
      LEFT JOIN social_inbox_comments parent ON parent.thread_id = child.thread_id
        AND parent.post_id = child.post_id AND parent.external_id = child.parent_external_id AND NOT parent.deleted
      WHERE child.thread_id = ${thread.id} AND child.parent_external_id IS NOT NULL AND NOT child.deleted
        ${
          repliesAfter
            ? tx`AND (child.posted_at, child.id) < (
          SELECT posted_at, id FROM social_inbox_comments WHERE thread_id = ${thread.id} AND id = ${repliesAfter}
        )`
            : tx``
        }
      ORDER BY child.posted_at DESC, child.id DESC LIMIT ${replyPageSize + 1}`;
    const replies = rows.slice(0, replyPageSize);
    const { postId, mime, ...publicFields } = thread;
    return {
      ...withPublicUrl(publicFields),
      media: mediaReference(business, postId, mime),
      replies,
      repliesNext: rows.length > replyPageSize ? replies[replies.length - 1].id : null,
    };
  });
}

export async function canOpenSocialThread(viewer: string, business: string, threadId: string) {
  try {
    await requireBusiness(viewer, business);
  } catch (error) {
    if (error instanceof Error && 'status' in error && (error.status === 403 || error.status === 404))
      return false;
    throw error;
  }
  return sql.begin('isolation level repeatable read read only', async (tx) => {
    const accounts = await allowedAccounts(tx, viewer, business);
    if (!accounts.length) return false;
    const [visible] = await tx`SELECT 1 ${visibleThreads(tx, viewer, business)}
      WHERE ${postAssignment(tx, business)} AND c.id IN ${tx(accounts)} AND th.id = ${threadId}`;
    return Boolean(visible);
  });
}

export async function readSocialThread(viewer: string, business: string, threadId: string, cursor: string) {
  await requireBusiness(viewer, business);
  return sql.begin(async (tx) => {
    const accounts = await allowedAccounts(tx, viewer, business);
    if (!accounts.length) throw unavailable();
    // Any activity arriving after the validated cursor remains unread. A key
    // share lock keeps the source row alive until the read cursor is saved.
    const [thread] = await tx<{ revision: string }[]>`SELECT th.revision::text ${visibleThreads(tx, viewer, business)}
      WHERE ${postAssignment(tx, business)} AND c.id IN ${tx(accounts)} AND th.id = ${threadId}
      FOR KEY SHARE OF th`;
    if (!thread) throw unavailable();
    if (!/^(0|[1-9][0-9]{0,18})$/.test(cursor) || BigInt(cursor) > BigInt(thread.revision)) {
      throw new ApiError(400, 'social_read_cursor', 'Refresh this thread before marking it read.');
    }
    const [saved] = await tx<{ revision: string }[]>`
      INSERT INTO social_inbox_reads (thread_id, user_id, revision)
      VALUES (${threadId}, ${viewer}, ${cursor}::bigint)
      ON CONFLICT (thread_id, user_id)
      DO UPDATE SET revision = GREATEST(social_inbox_reads.revision, EXCLUDED.revision)
      RETURNING revision::text`;
    await tx`UPDATE notifications SET read_at = now()
      WHERE mobile_user_id = ${viewer} AND type = 'social_comment' AND read_at IS NULL
        AND data->>'businessId' = ${business} AND data->>'threadId' = ${threadId}
        AND CASE WHEN data->>'revision' ~ '^(0|[1-9][0-9]{0,18})$'
          THEN (data->>'revision')::numeric <= ${saved.revision}::numeric ELSE false END`;
    return { readCursor: saved.revision };
  });
}
