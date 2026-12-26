import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

export type MetaInboxProvider = 'facebook' | 'instagram';

export type MetaWebhookEvent = {
  key: string;
  provider: MetaInboxProvider;
  accountId: string;
  postId: string;
  commentId: string;
  parentId: string | null;
  kind: 'upsert' | 'delete';
  occurredAt: string;
};

export const metaId = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);
const accountId = z.string().regex(/^\d{1,40}$/);
const envelope = z.object({
  object: z.string(),
  entry: z.array(z.unknown()).max(1000),
});
const entrySchema = z.object({
  id: accountId,
  // entry.time is when Meta sent the webhook and remains stable when retried.
  time: z.number().int().positive().max(253402300799999),
  changes: z.array(z.unknown()).max(1000),
});
const facebookChange = z.object({
  field: z.literal('feed'),
  value: z.object({
    item: z.literal('comment'),
    verb: z.enum(['add', 'edit', 'edited', 'update', 'remove', 'delete', 'hide', 'unhide']),
    post_id: metaId,
    comment_id: metaId,
    parent_id: metaId.nullish(),
    is_hidden: z.boolean().optional(),
    is_private: z.boolean().optional(),
  }),
});
const instagramChange = z.object({
  field: z.literal('comments'),
  value: z.object({
    // Unified Login documentation shows comment_id. The Graph webhook
    // reference also documents id for the same comment object.
    comment_id: metaId.optional(),
    id: metaId.optional(),
    parent_id: metaId.nullish(),
    media: z.object({
      id: metaId,
      ad_id: z.unknown().optional(),
      original_media_id: z.unknown().optional(),
    }),
  }),
});

function isInboxEnabled() {
  return process.env.SOCIAL_STUDIO_ENABLED === 'true' && process.env.SOCIAL_STUDIO_INBOX_ENABLED === 'true';
}

export function metaInboxEnabled(provider: MetaInboxProvider) {
  return (
    isInboxEnabled() && process.env['SOCIAL_STUDIO_' + provider.toUpperCase() + '_INBOX_ENABLED'] === 'true'
  );
}

function normalizeChange(
  provider: MetaInboxProvider,
  ownerId: string,
  change: unknown,
): Pick<MetaWebhookEvent, 'postId' | 'commentId' | 'parentId' | 'kind'> | null {
  if (provider === 'facebook') {
    const parsed = facebookChange.safeParse(change);
    if (!parsed.success) return null;
    const value = parsed.data.value;
    const parentId = value.parent_id;
    const parentIsPost =
      !parentId ||
      parentId === value.post_id ||
      ownerId + '_' + parentId === value.post_id ||
      parentId === ownerId + '_' + value.post_id;
    return {
      postId: value.post_id,
      commentId: value.comment_id,
      parentId: parentIsPost ? null : parentId,
      kind:
        value.is_hidden || value.is_private || ['remove', 'delete', 'hide'].includes(value.verb)
          ? 'delete'
          : 'upsert',
    };
  }
  const parsed = instagramChange.safeParse(change);
  if (!parsed.success) return null;
  const { media, comment_id, id, parent_id } = parsed.data.value;
  const commentId = comment_id ?? id;
  if (!commentId || (comment_id && id && comment_id !== id) || media.ad_id || media.original_media_id)
    return null;
  return {
    postId: media.id,
    commentId,
    parentId: parent_id ?? null,
    kind: 'upsert',
  };
}

export function parseMetaWebhook(payload: unknown): MetaWebhookEvent[] | null {
  const items = Array.isArray(payload) ? payload : [payload];
  if (items.length > 1000) return null;
  const events = new Map<string, MetaWebhookEvent>();
  let changes = 0;
  for (const item of items) {
    const parsed = envelope.safeParse(item);
    if (!parsed.success) return null;
    const { object, entry } = parsed.data;
    const provider = object === 'page' ? 'facebook' : object === 'instagram' ? 'instagram' : null;
    if (!provider || !metaInboxEnabled(provider)) continue;
    for (const candidate of entry) {
      const result = entrySchema.safeParse(candidate);
      if (!result.success) continue;
      const { id: accountId, time, changes: values } = result.data;
      changes += values.length;
      if (changes > 1000) return null;
      const milliseconds = time < 1_000_000_000_000 ? time * 1000 : time;
      const occurredAt = new Date(milliseconds).toISOString();
      for (const value of values) {
        const change = normalizeChange(provider, accountId, value);
        if (!change || change.commentId === change.parentId) continue;
        const key = createHash('sha256')
          .update(JSON.stringify([provider, accountId, occurredAt, change]))
          .digest('hex');
        events.set(key, { key, provider, accountId, occurredAt, ...change });
      }
    }
  }
  return [...events.values()];
}

function matches(left: Buffer, right: Buffer) {
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createMetaWebhookRoutes(enqueue: (events: MetaWebhookEvent[]) => Promise<void>) {
  const routes = new Hono();
  routes.get('/', (c) => {
    if (!isInboxEnabled()) return c.text('Not found', 404);
    const expected = process.env.SOCIAL_STUDIO_META_WEBHOOK_VERIFY_TOKEN?.trim();
    if (!expected) return c.text('Webhook unavailable', 503);
    const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = c.req.query();
    if (
      mode !== 'subscribe' ||
      !token ||
      !challenge ||
      !/^\d{1,128}$/.test(challenge) ||
      !matches(Buffer.from(token), Buffer.from(expected))
    )
      return c.text('Invalid verification', 403);
    c.header('Cache-Control', 'no-store');
    return c.text(challenge);
  });
  routes.post('/', bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
    if (!isInboxEnabled()) return c.text('Not found', 404);
    const secret = process.env.SOCIAL_STUDIO_META_APP_SECRET?.trim();
    if (!secret) return c.text('Webhook unavailable', 503);
    const signature = c.req.header('x-hub-signature-256')?.match(/^sha256=([0-9a-f]{64})$/i);
    if (!signature) return c.text('Invalid signature', 401);
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (!matches(createHmac('sha256', secret).update(bytes).digest(), Buffer.from(signature[1], 'hex'))) {
      return c.text('Invalid signature', 401);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(bytes.toString('utf8'));
    } catch {
      return c.text('Invalid event', 400);
    }
    const events = parseMetaWebhook(payload);
    if (!events) return c.text('Invalid event', 400);
    try {
      if (events.length) await enqueue(events);
    } catch {
      // Retrying the batch is safe. The store inserts with a unique event key.
      // Never send the webhook JSON or database/provider error to logs or clients.
      return c.text('Inbox temporarily unavailable', 503);
    }
    return c.text('OK');
  });
  return routes;
}
