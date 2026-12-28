import type { TransactionSql } from 'postgres';
import type { SocialInboxProvider } from '@anticlock/contracts/social-inbox';
import { sql } from '../../db/client.js';
import { enabledInboxProviders } from './access.js';
import type { MetaWebhookEvent } from './meta-webhook.js';
import { youtubeAuthorFingerprint } from '../replies/identity-proof.js';

export type Post = {
  id: string;
  business_id: string;
  connection_id: string;
  provider: SocialInboxProvider;
  account_id: string;
  external_id: string;
  cursor: unknown;
  last_synced_at: string | null;
  lease: string | null;
};
export type ImportedComment = {
  id: string;
  parentId: string | null;
  providerThreadId?: string;
  authorId: string | null;
  authorName: string | null;
  text: string;
  publishedAt: string | null;
  updatedAt: string;
  deleted?: boolean;
};
export type Snapshot = { parentId: string | null; seenIds: string[]; startedAt: string };

export async function enqueueMetaEvents(events: MetaWebhookEvent[]) {
  if (!events.length) return;
  const providerFlags = enabledInboxProviders();
  const rows = events
    .filter((event) => providerFlags.includes(event.provider))
    .map((event) => ({
      id: event.key,
      provider: event.provider,
      account_id: event.accountId,
      post_id: event.postId,
      comment_id: event.commentId,
      parent_id: event.parentId,
      kind: event.kind,
      occurred_at: event.occurredAt,
    }));
  if (!rows.length) return;
  await sql`INSERT INTO social_inbox_events ${sql(rows)} ON CONFLICT (id) DO NOTHING`;
}

export async function mapPublishedPosts(businessId?: string) {
  const providers = enabledInboxProviders();
  if (!providers.length) return;
  return sql.begin(async (tx) => {
    const posts = await tx<
      (Post & { progress: { post?: string; video?: string; photo?: string; children?: string[] } })[]
    >`
      SELECT t.id,t.business_id,c.id AS connection_id,t.provider,t.external_id AS account_id,
        t.remote_id AS external_id,t.progress
      FROM social_studio_targets t
      JOIN social_studio_connections c ON c.business_id=t.business_id AND c.provider=t.provider AND c.external_id=t.external_id
      JOIN providers b ON b.id=t.business_id AND b.status='active'
      WHERE t.state='published' AND t.remote_id IS NOT NULL AND t.provider IN ${tx(providers)}
        ${businessId ? tx`AND t.business_id=${businessId}` : tx``}
        AND NOT EXISTS (SELECT 1 FROM social_inbox_posts p WHERE p.id=t.id)
      ORDER BY t.updated_at DESC,t.id LIMIT 25 FOR SHARE OF c`;
    for (const post of posts) {
      const [inserted] =
        await tx`INSERT INTO social_inbox_posts (id,business_id,connection_id,provider,account_id,external_id)
        VALUES (${post.id},${post.business_id},${post.connection_id},${post.provider},${post.account_id},${post.external_id})
        ON CONFLICT (id) DO NOTHING RETURNING id`;
      if (!inserted) continue;
      const keys = new Set([post.external_id]);
      if (post.provider === 'facebook') {
        for (const alias of [
          post.progress.post,
          post.progress.video,
          post.progress.photo,
          ...(post.progress.children ?? []),
        ])
          if (alias && /^[0-9_]{1,160}$/.test(alias)) keys.add(alias);
      }
      for (const key of keys) {
        // On an ambiguous alias, the original owner keeps the mapping. No event
        // can create a mapping and no alias may move between published records.
        await tx`INSERT INTO social_inbox_aliases (provider,account_id,object_id,post_id)
          VALUES (${post.provider},${post.account_id},${key},${post.id})
          ON CONFLICT DO NOTHING`;
      }
    }
  });
}

export async function findPost(provider: SocialInboxProvider, accountId: string, postId: string) {
  const [post] = await sql<
    Post[]
  >`SELECT p.* FROM social_inbox_posts p JOIN social_inbox_aliases alias ON alias.post_id=p.id
    WHERE alias.provider=${provider} AND alias.account_id=${accountId} AND alias.object_id=${postId}`;
  return post;
}

function safeDate(value: string | null, fallback: string) {
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : fallback;
}

const notificationTitles = {
  facebook: 'New Facebook comment',
  instagram: 'New Instagram comment',
  youtube: 'New YouTube comment',
} satisfies Record<SocialInboxProvider, string>;

async function queueNotice(tx: TransactionSql, post: Post, threadId: string, revision: string, postedAt: string) {
  const [assignment] = await tx<{ business_id: string; assigned_at: Date | string }[]>`
    SELECT business_id, assigned_at FROM social_inbox_assignments WHERE post_id = ${post.id}`;
  if (assignment && Date.parse(postedAt) < new Date(assignment.assigned_at).getTime()) return;
  const business = assignment?.business_id ?? post.business_id;
  const metadata = { kind: 'social-inbox-thread', businessId: business, threadId, revision };
  await tx`INSERT INTO notifications (mobile_user_id,type,title,body,data,push_delivery)
    SELECT DISTINCT m.mobile_user_id,'social_comment',${notificationTitles[post.provider]},'Open Knock Messages to view Social Inbox.',
      ${JSON.stringify(metadata)}::jsonb,'{"status":"queued"}'::jsonb
    FROM provider_memberships m JOIN mobile_users u ON u.id=m.mobile_user_id AND u.is_active
    JOIN providers b ON b.id = m.provider_id AND b.status = 'active'
    WHERE m.provider_id=${business} AND m.role IN ('owner','admin','content_creator')
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.mobile_user_id=m.mobile_user_id
        AND n.type='social_comment' AND n.data->>'threadId'=${threadId}
        AND n.data->>'businessId'=${business} AND n.read_at IS NULL
        AND n.created_at>now()-interval '2 minutes')`;
}

async function removeComments(tx: TransactionSql, post: Post, ids: string[], observedAt: string) {
  if (!ids.length) return false;
  const removed = await tx`UPDATE social_inbox_comments c SET
    deleted=true,author_name='',body='',author_fingerprint=NULL,provider_thread_id=NULL,observed_at=greatest(observed_at,${observedAt})
    WHERE post_id=${post.id} AND external_id IN ${tx(ids)} AND NOT deleted AND observed_at<=${observedAt}
    RETURNING thread_id,external_id,parent_external_id`;
  for (const root of removed.filter((row) => !row.parent_external_id)) {
    await tx`DELETE FROM notifications WHERE type='social_comment' AND data->>'threadId'=${root.thread_id}`;
    await tx`UPDATE social_inbox_comments SET deleted=true,author_name='',body='',author_fingerprint=NULL,provider_thread_id=NULL,
      observed_at=greatest(observed_at,${observedAt})
      WHERE thread_id=${root.thread_id} AND observed_at<=${observedAt}`;
  }
  return removed.length > 0;
}

/** The post lock serializes snapshots and webhook reads for a source. */
export async function applyComments(
  tx: TransactionSql,
  post: Post,
  comments: ImportedComment[],
  input: {
    observedAt: string;
    notify?: boolean;
    snapshots?: Snapshot[];
    removedIds?: string[];
  },
) {
  const { observedAt, notify = false } = input;
  let changed = false;
  // Parents first so two-level replies retain their original root.
  const ordered = [...comments].sort((left, right) => Number(!!left.parentId) - Number(!!right.parentId));
  for (const comment of ordered) {
    const [previous] =
      await tx`SELECT updated_at,observed_at,thread_id,deleted,body,author_name,author_fingerprint FROM social_inbox_comments
      WHERE post_id=${post.id} AND external_id=${comment.id}`;
    const postedAt = safeDate(comment.publishedAt, observedAt);
    const updatedAt = safeDate(comment.updatedAt, postedAt);
    if (
      previous &&
      (Date.parse(previous.updated_at) > Date.parse(updatedAt) ||
        Date.parse(previous.observed_at) > Date.parse(observedAt))
    )
      continue;
    if (
      previous?.deleted &&
      !comment.deleted &&
      (post.provider === 'youtube'
        ? Date.parse(previous.observed_at) >= Date.parse(observedAt)
        : Date.parse(previous.updated_at) >= Date.parse(updatedAt))
    )
      continue;
    let threadId = previous?.thread_id as string | undefined;
    if (!threadId) {
      const [parent] = comment.parentId
        ? await tx`SELECT thread_id FROM social_inbox_comments
        WHERE post_id=${post.id} AND external_id=${comment.parentId}`
        : [];
      threadId = parent?.thread_id;
    }
    if (!threadId) {
      const [root] = await tx`INSERT INTO social_inbox_threads(post_id,root_external_id,activity_at)
        VALUES (${post.id},${comment.parentId ?? comment.id},${postedAt})
        ON CONFLICT (post_id,root_external_id) DO UPDATE SET root_external_id=excluded.root_external_id
        RETURNING id`;
      threadId = root.id as string;
    }
    const authorName = comment.deleted ? '' : comment.authorName || 'Unknown author';
    const body = comment.deleted ? '' : comment.text;
    const authorFingerprint =
      !comment.deleted && post.provider === 'youtube' && comment.authorId !== post.account_id
        ? youtubeAuthorFingerprint(post.business_id, post.connection_id, comment.authorId)
        : null;
    changed ||=
      !previous ||
      previous.deleted !== !!comment.deleted ||
      previous.body !== body ||
      previous.author_name !== authorName ||
      previous.author_fingerprint !== authorFingerprint;
    const providerThreadId =
      !comment.deleted && post.provider === 'youtube' && !comment.parentId
        ? comment.providerThreadId ?? null
        : null;
    await tx`INSERT INTO social_inbox_comments(post_id,thread_id,external_id,parent_external_id,author_name,body,posted_at,updated_at,observed_at,deleted,author_fingerprint,provider_thread_id)
      VALUES (${post.id},${threadId},${comment.id},${comment.parentId},${authorName},
        ${body},${postedAt},${updatedAt},${observedAt},${!!comment.deleted},${authorFingerprint},${providerThreadId})
      ON CONFLICT (post_id,external_id) DO UPDATE SET author_name=excluded.author_name,body=excluded.body,
        updated_at=excluded.updated_at,observed_at=excluded.observed_at,deleted=excluded.deleted,
        author_fingerprint=excluded.author_fingerprint,
        provider_thread_id=CASE WHEN excluded.deleted THEN NULL ELSE COALESCE(excluded.provider_thread_id,social_inbox_comments.provider_thread_id) END`;
    if (comment.deleted) {
      if (!comment.parentId) {
        await tx`DELETE FROM notifications WHERE type='social_comment' AND data->>'threadId'=${threadId}`;
        await tx`UPDATE social_inbox_comments SET deleted=true,author_name='',body='',author_fingerprint=NULL,provider_thread_id=NULL,updated_at=greatest(updated_at,${updatedAt}),
          observed_at=greatest(observed_at,${observedAt}) WHERE thread_id=${threadId} AND observed_at<=${observedAt}`;
      }
      continue;
    }
    if (!previous && comment.authorId !== post.account_id) {
      const [knownReply] =
        await tx`SELECT 1 FROM social_reply_deliveries d JOIN social_reply_jobs j ON j.id=d.job_id
          WHERE d.lane='public' AND d.remote_id=${comment.id} AND j.post_id=${post.id} LIMIT 1`;
      if (knownReply) continue;
      const [thread] =
        await tx`UPDATE social_inbox_threads SET revision=revision+1,activity_at=greatest(activity_at,${postedAt})
        WHERE id=${threadId} RETURNING revision::text,root_external_id`;
      if (notify && Date.parse(postedAt) > Date.now() - 86400000) {
        const [visible] = await tx`SELECT 1 FROM social_inbox_comments
          WHERE post_id=${post.id} AND external_id=${thread.root_external_id} AND NOT deleted`;
        if (visible) await queueNotice(tx, post, threadId!, thread.revision, postedAt);
      }
    }
  }
  for (const snapshot of input.snapshots ?? []) {
    const scope = snapshot.parentId
      ? tx`parent_external_id=${snapshot.parentId}`
      : tx`parent_external_id IS NULL`;
    const missing = await tx`SELECT external_id FROM social_inbox_comments
      WHERE post_id=${post.id} AND ${scope} AND NOT deleted AND observed_at<=${snapshot.startedAt}
      AND NOT (external_id=ANY(${snapshot.seenIds}::text[]))`;
    changed =
      (await removeComments(
        tx,
        post,
        missing.map((row) => row.external_id),
        snapshot.startedAt,
      )) || changed;
  }
  return (await removeComments(tx, post, input.removedIds ?? [], observedAt)) || changed;
}
