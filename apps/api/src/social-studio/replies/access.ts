import { createHmac } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import type { SocialInboxProvider, SocialInboxReplyLane } from '@anticlock/contracts/social-inbox';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { resolveOwnedPublisher } from '../../publishing/publisher.js';
import {
  canSyncAccount,
  enabledInboxProviders,
  inboxCredentials,
  type InboxConnection,
} from '../inbox/access.js';
import type { PublicReplySource } from './public.js';

export type ReplyActor = { userId: string; sessionId: string };
export type ReplyContext = InboxConnection & {
  tasks: string[];
  business_name: string;
  thread_id: string;
  post_id: string;
  post_external_id: string;
  comment_id: string;
  comment_external_id: string;
  provider_thread_id: string | null;
  parent_external_id: string | null;
  author_name: string;
  body: string;
  updated_at: string;
};

export const changedReply = () =>
  new ApiError(409, 'reply_changed', 'The comment or delivery route changed. Review it again.');
export const unavailableReply = () =>
  new ApiError(404, 'reply_unavailable', 'This comment or reply is unavailable.');

export async function requireReplyStaff(actor: ReplyActor, business: string) {
  const member = await resolveOwnedPublisher(actor.userId, { type: 'business', id: business });
  if (member.role !== 'owner' && member.role !== 'admin')
    throw new ApiError(403, 'reply_role', 'Only a business owner or admin can send Social Inbox replies.');
  return member;
}

export async function replyContext(
  actor: ReplyActor,
  business: string,
  thread: string,
  comment: string,
  tx?: TransactionSql,
) {
  const query = tx ?? sql;
  const [context] = await query<
    ReplyContext[]
  >`SELECT c.id,c.business_id,c.provider,c.external_id,c.name,c.scopes,c.tasks,
    c.config_id,c.expires_at,c.needs_reconnect,b.name AS business_name,t.id AS thread_id,p.id AS post_id,
    p.external_id AS post_external_id, target_comment.id AS comment_id,target_comment.external_id AS comment_external_id,
    target_comment.parent_external_id,target_comment.provider_thread_id,target_comment.author_name,target_comment.body,target_comment.updated_at
    FROM social_inbox_threads t
    JOIN social_inbox_posts p ON p.id=t.post_id AND p.sync_status NOT IN ('disabled','needs_reconnect')
    JOIN social_studio_targets published ON published.id=p.id AND published.business_id=p.business_id
      AND published.provider=p.provider AND published.external_id=p.account_id
      AND published.remote_id=p.external_id AND published.state='published'
    JOIN social_studio_connections c ON c.id=p.connection_id AND c.business_id=p.business_id
      AND c.provider=p.provider AND c.external_id=p.account_id
    JOIN providers b ON b.id=p.business_id AND b.status='active'
    JOIN provider_memberships m ON m.provider_id=b.id AND m.mobile_user_id=${
      actor.userId
    } AND m.role IN ('owner','admin')
    JOIN mobile_users viewer ON viewer.id=m.mobile_user_id AND viewer.is_active
    JOIN mobile_auth_sessions s ON s.id=${
      actor.sessionId
    } AND s.user_id=viewer.id AND s.revoked_at IS NULL AND s.expires_at>now()
    JOIN social_inbox_comments root ON root.thread_id=t.id AND root.post_id=p.id AND root.external_id=t.root_external_id
      AND root.parent_external_id IS NULL AND NOT root.deleted
    JOIN social_inbox_comments target_comment ON target_comment.id=${comment} AND target_comment.post_id=p.id
      AND target_comment.thread_id=t.id AND NOT target_comment.deleted
    WHERE t.id=${thread} AND p.business_id=${business}
    ${tx ? query`FOR SHARE OF t,p,published,c,b,m,viewer,s,root,target_comment` : query``}`;
  if (!context || !canSyncAccount(context)) throw unavailableReply();
  return context;
}

export function replyDigest(value: unknown) {
  const key = process.env.SOCIAL_STUDIO_TOKEN_KEY?.trim() ?? '';
  if (!/^[0-9a-f]{64}$/i.test(key)) throw new ApiError(503, 'reply_unavailable', 'Replies are unavailable.');
  return createHmac('sha256', Buffer.from(key, 'hex')).update(JSON.stringify(value)).digest('base64url');
}

export function pinnedComment(context: ReplyContext) {
  return replyDigest([
    context.comment_id,
    context.post_id,
    context.id,
    context.external_id,
    context.comment_external_id,
    context.parent_external_id,
    context.author_name,
    context.body,
  ]);
}

export function replyEnabled(provider: SocialInboxProvider, lane: SocialInboxReplyLane) {
  if (!enabledInboxProviders().includes(provider)) return false;
  return lane === 'private'
    ? process.env.SOCIAL_STUDIO_PRIVATE_REPLY_ENABLED === 'true'
    : process.env['SOCIAL_STUDIO_' + provider.toUpperCase() + '_REPLY_ENABLED'] === 'true';
}

export function publicLocalIssue(context: ReplyContext, scopes = context.scopes, tasks?: string[]) {
  if (!replyEnabled(context.provider, 'public')) return 'Public replies are off for this platform.';
  if (context.provider === 'facebook') {
    if (!scopes.includes('pages_manage_engagement'))
      return 'Reconnect Facebook with Page engagement permission.';
    if (
      !(tasks ?? context.tasks).some((task) =>
        ['MODERATE', 'MANAGE', 'PROFILE_PLUS_MODERATE', 'PROFILE_PLUS_FULL_CONTROL'].includes(task),
      )
    )
      return 'Facebook Page moderation access is required.';
  }
  if (context.provider !== 'facebook' && context.parent_external_id)
    return 'Select the original comment to reply on this platform.';
  return null;
}

export async function takeReplyQuota(units: number) {
  const raw = Number(process.env.SOCIAL_STUDIO_YOUTUBE_REPLY_DAILY_QUOTA);
  const budget = Number.isSafeInteger(raw) && raw > 0 && raw <= 100000 ? raw : 1500;
  if (!Number.isSafeInteger(units) || units <= 0 || units > budget) return false;
  const [reserved] = await sql`INSERT INTO social_reply_youtube_quota(day,used)
    VALUES ((now() AT TIME ZONE 'America/Los_Angeles')::date,${units})
    ON CONFLICT(day) DO UPDATE SET used=social_reply_youtube_quota.used+excluded.used
      WHERE social_reply_youtube_quota.used+excluded.used<=${budget} RETURNING day`;
  return !!reserved;
}

export async function liveReplySource(context: ReplyContext): Promise<PublicReplySource> {
  if (context.provider === 'youtube' && !(await takeReplyQuota(1)))
    throw new ApiError(429, 'reply_quota', 'YouTube reply quota is used for today.');
  const connection = await inboxCredentials(context.business_id, context.id, context.external_id, true);
  const aliases =
    context.provider === 'facebook'
      ? await sql`SELECT object_id FROM social_inbox_aliases
    WHERE post_id=${context.post_id} AND provider='facebook' AND account_id=${context.external_id}`
      : [];
  return {
    provider: context.provider,
    accountId: context.external_id,
    postId: context.post_external_id,
    commentId: context.comment_external_id,
    parentId: context.parent_external_id,
    credentials: connection.credentials,
    ...(aliases.length ? { postAliases: aliases.map((row) => row.object_id as string) } : {}),
    ...(context.provider === 'youtube' ? { takeYoutubeQuota: takeReplyQuota } : {}),
    ...(context.provider === 'youtube' && context.provider_thread_id
      ? { youtubeThreadId: context.provider_thread_id }
      : {}),
  };
}
