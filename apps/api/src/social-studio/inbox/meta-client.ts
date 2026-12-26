import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { ApiError } from '../../lib/httpError.js';
import { configured, graphVersion } from '../oauth/config.js';
import type { Credentials } from '../oauth/providers.js';
import { metaId, metaInboxEnabled, type MetaInboxProvider, type MetaWebhookEvent } from './meta-webhook.js';

export type MetaComment = {
  id: string;
  parentId: string | null;
  authorId: string | null;
  authorName: string | null;
  text: string;
  publishedAt: string | null;
  updatedAt: string;
  deleted: boolean;
  replyCount: number | null;
};

type Access = {
  provider: MetaInboxProvider;
  accountId: string;
  credentials: Credentials;
};

function forbidden() {
  return new ApiError(403, 'inbox_meta_permission', 'Meta comment access needs to be approved again.');
}

function unavailable() {
  return new ApiError(503, 'inbox_meta_unavailable', 'Meta comment sync is temporarily unavailable.');
}

function missing() {
  return new ApiError(404, 'inbox_meta_missing', 'The Meta content is unavailable.');
}

function safeId(value: string) {
  if (!metaId.safeParse(value).success) throw unavailable();
  return value;
}

const providerError = z.object({
  error: z.object({
    code: z.number().optional(),
    error_subcode: z.number().optional(),
    is_transient: z.boolean().optional(),
  }),
});

async function graph<T>(
  access: Access,
  path: string,
  params: Record<string, string>,
  schema: z.ZodType<T>,
  method: 'GET' | 'POST' = 'GET',
) {
  if (!metaInboxEnabled(access.provider)) {
    throw new ApiError(503, 'inbox_paused', 'Meta comment sync is paused.');
  }
  const config = configured(access.provider);
  const token = access.provider === 'facebook' ? access.credentials.pageAccess : access.credentials.access;
  if (!token) throw forbidden();
  const url = new URL('https://graph.facebook.com/' + graphVersion + '/' + path);
  const query = new URLSearchParams({
    ...params,
    appsecret_proof: createHmac('sha256', config.secret).update(token).digest('hex'),
  });
  if (method === 'GET') url.search = query.toString();
  let response: Response;
  let result: unknown;
  try {
    response = await fetch(url, {
      method,
      headers: { authorization: 'Bearer ' + token },
      body: method === 'POST' ? query : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    result = await response.json().catch(() => null);
  } catch {
    throw unavailable();
  }
  if (!response.ok) {
    const error = providerError.safeParse(result);
    const details = error.success ? error.data.error : undefined;
    const code = details?.code ?? 0;
    if (response.status === 429 || [4, 17, 32, 613, 80001, 80004].includes(code)) {
      throw new ApiError(429, 'inbox_meta_rate_limit', 'Meta is limiting comment sync requests.');
    }
    if (details?.is_transient) throw unavailable();
    if ([401, 403].includes(response.status) || [10, 102, 190, 200, 283, 459].includes(code)) {
      throw forbidden();
    }
    // Graph subcode 33 can mean deleted or no longer visible. A caller must
    // never infer deletion solely from this response.
    if (response.status === 404 || (code === 100 && details?.error_subcode === 33)) throw missing();
    throw unavailable();
  }
  const parsed = schema.safeParse(result);
  if (!parsed.success) throw unavailable();
  return parsed.data;
}

const fbFields = 'id,message,from,created_time,parent,is_hidden,is_private,comment_count';
const igFields = 'id,text,from,username,timestamp,parent_id,hidden';
const igNodeFields = igFields + ',media,user';

const author = z.object({
  id: metaId.optional(),
  name: z.string().optional(),
  username: z.string().optional(),
});
const source = z.object({ id: metaId });
const commentSchema = z.object({
  id: metaId,
  parent: source.nullish(),
  parent_id: metaId.nullish(),
  from: author.nullish(),
  user: z.union([metaId, source]).nullish(),
  username: z.string().nullish(),
  message: z.string().nullish(),
  text: z.string().nullish(),
  timestamp: z.string().nullish(),
  created_time: z.string().nullish(),
  hidden: z.boolean().nullish(),
  is_hidden: z.boolean().nullish(),
  is_private: z.boolean().nullish(),
  comment_count: z.number().int().nonnegative().nullish(),
  media: source.nullish(),
});
const commentsPage = z.object({
  data: z.array(commentSchema).max(50),
  paging: z
    .object({
      next: z.string().optional(),
      cursors: z.object({ after: z.string().min(1).max(8192).optional() }).optional(),
    })
    .optional(),
});
type RawComment = z.infer<typeof commentSchema>;

function timestamp(value?: string | null) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function tombstone(id: string, parentId: string | null, updatedAt: string): MetaComment {
  return {
    id,
    parentId,
    updatedAt,
    authorId: null,
    authorName: null,
    text: '',
    publishedAt: null,
    deleted: true,
    replyCount: null,
  };
}

function normalize(
  access: Access,
  comment: RawComment,
  postId: string,
  fallbackParentId: string | null,
  updatedAt: string,
): MetaComment {
  const rawParent = comment.parent_id ?? comment.parent?.id ?? fallbackParentId;
  const parentIsPost =
    rawParent === postId ||
    (rawParent &&
      access.provider === 'facebook' &&
      (rawParent === access.accountId + '_' + postId || postId === access.accountId + '_' + rawParent));
  const parentId = parentIsPost ? null : rawParent;
  if (comment.hidden || comment.is_hidden || comment.is_private)
    return tombstone(comment.id, parentId, updatedAt);
  const accountAuthor = typeof comment.user === 'string' ? comment.user : comment.user?.id;
  const name =
    access.provider === 'facebook' ? comment.from?.name : comment.from?.username ?? comment.username;
  return {
    id: comment.id,
    parentId,
    // Instagram makes consumer IDs Instagram-scoped. Use the verified own
    // account ID only when Graph explicitly returns it on the user field.
    authorId: accountAuthor === access.accountId ? access.accountId : comment.from?.id ?? null,
    authorName: name?.trim().slice(0, 512) || null,
    text: comment.message ?? comment.text ?? '',
    publishedAt: timestamp(comment.created_time ?? comment.timestamp),
    updatedAt,
    deleted: false,
    replyCount: comment.comment_count ?? null,
  };
}

async function readComment(access: Access, commentId: string) {
  return graph(
    access,
    safeId(commentId),
    { fields: access.provider === 'facebook' ? fbFields : igNodeFields },
    commentSchema,
  );
}

export async function fetchMetaComment(
  event: MetaWebhookEvent & { credentials: Credentials },
): Promise<MetaComment> {
  const { commentId, parentId, postId, occurredAt } = event;
  if (event.kind === 'delete') return tombstone(commentId, parentId, occurredAt);
  const comment = await readComment(event, commentId);
  if (comment.id !== commentId || (event.provider === 'instagram' && comment.media?.id !== postId)) {
    throw missing();
  }
  return normalize(event, comment, postId, parentId, occurredAt);
}

export async function listMetaComments(
  access: Access & { postId: string; parentId?: string | null; cursor?: string | null; observedAt?: string },
): Promise<{ comments: MetaComment[]; next: string | null; seenIds: string[] }> {
  const { provider, postId, parentId = null, cursor, observedAt = new Date().toISOString() } = access;
  const facebook = provider === 'facebook';
  const edge = parentId && !facebook ? 'replies' : 'comments';
  const page = await graph(
    access,
    safeId(parentId ?? postId) + '/' + edge,
    {
      fields: facebook ? fbFields : igFields,
      // Instagram's comments edge can include comments on ad variants of
      // the same media. Direct node reads check original media ownership.
      limit: facebook ? '50' : '10',
      ...(facebook ? { filter: 'toplevel', order: 'reverse_chronological' } : {}),
      ...(cursor ? { after: cursor } : {}),
    },
    commentsPage,
  );
  const next = page.paging?.next ? page.paging.cursors?.after : null;
  if (page.paging?.next && (!next || next === cursor)) throw unavailable();
  const comments: MetaComment[] = [];
  if (facebook) {
    for (const comment of page.data) comments.push(normalize(access, comment, postId, parentId, observedAt));
  } else {
    if (page.data.length > 10) throw unavailable();
    // Verify at most ten original media IDs per page.
    for (let i = 0; i < page.data.length; i += 5) {
      const verified = await Promise.all(
        page.data.slice(i, i + 5).map(async ({ id }) => {
          try {
            const comment = await readComment(access, id);
            if (comment.id !== id) throw unavailable();
            return comment;
          } catch (error) {
            if (error instanceof ApiError && error.code === 'inbox_meta_missing') return null;
            throw error;
          }
        }),
      );
      for (const comment of verified) {
        if (comment?.media?.id === postId)
          comments.push(normalize(access, comment, postId, parentId, observedAt));
      }
    }
  }
  return { comments, next: next ?? null, seenIds: page.data.map(({ id }) => id) };
}

const pageSubscriptions = z.object({
  data: z
    .array(
      z.object({
        id: metaId,
        subscribed_fields: z.array(z.string().regex(/^[a-z0-9_]{1,128}$/)).optional(),
      }),
    )
    .max(1000),
  paging: z.object({ next: z.string().optional() }).optional(),
});
const subscribed = z.object({ success: z.union([z.literal(true), z.literal('true')]) });

export async function subscribeMetaAccount(access: Access): Promise<void> {
  const path = safeId(access.accountId) + '/subscribed_apps';
  let fields = ['comments'];
  if (access.provider === 'facebook') {
    const appId = configured('facebook').clientId;
    const subscriptions = await graph(
      access,
      path,
      { fields: 'id,subscribed_fields', limit: '100' },
      pageSubscriptions,
    );
    const studio = subscriptions.data.find((app) => app.id === appId);
    if (!studio && subscriptions.paging?.next) throw unavailable();
    if (studio && !studio.subscribed_fields) throw unavailable();
    if (studio?.subscribed_fields?.includes('feed')) return;
    // Preserve fields already enabled for this app and Page.
    fields = [...new Set([...(studio?.subscribed_fields ?? []), 'feed'])];
  }
  await graph(access, path, { subscribed_fields: fields.join(',') }, subscribed, 'POST');
}
