import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { mobileUsers } from '../db/schema.js';
import { getStreamClient, isStreamConfigured } from '../lib/stream.js';
import { notificationChatPreview, notificationService } from '../notifications/NotificationService.js';

const messageEvent = z.object({
  cid: z.string().regex(/^messaging:[A-Za-z0-9_-]+$/),
  message: z.object({
    id: z.string().min(1),
    user: z.object({ id: z.string() }).optional(),
    user_id: z.string().optional(),
    type: z.string(),
    parent_id: z.string().nullish(),
    show_in_channel: z.boolean().optional(),
    shadowed: z.boolean().optional(),
    restricted_visibility: z.array(z.string()).nullish(),
    knock_share_preview: z.unknown().optional(),
  }),
  members: z.array(z.object({
    user_id: z.string().uuid().optional(),
    user: z.object({ id: z.string().uuid() }).optional(),
    notifications_muted: z.boolean().optional(),
  })),
});

export const streamChatNotificationRoutes = new Hono();
streamChatNotificationRoutes.post('/', bodyLimit({ maxSize: 512 * 1024 }), async c => {
  const signature = c.req.header('x-signature');
  if (!signature || !isStreamConfigured() || c.req.header('x-api-key') !== process.env.STREAM_API_KEY) {
    return c.json({ error: 'Unauthorized webhook' }, 401);
  }
  const raw = Buffer.from(await c.req.arrayBuffer());
  let event;
  try {
    event = getStreamClient().verifyAndParseWebhook(raw, signature);
  } catch {
    return c.json({ error: 'Unauthorized or invalid webhook' }, 401);
  }
  if (event?.type !== 'message.new') return c.json({ ok: true });

  const parsed = messageEvent.safeParse(event);
  if (!parsed.success) return c.json({ ok: true });
  const { cid, message, members } = parsed.data;
  const sender = message.user?.id ?? message.user_id;
  if (!sender || message.type !== 'regular' || message.shadowed || (message.parent_id && !message.show_in_channel)) {
    return c.json({ ok: true });
  }

  const recipientIds = [...new Set(members.flatMap(member => {
    const id = member.user?.id ?? member.user_id;
    if (!id || id === sender || member.notifications_muted) return [];
    if (message.restricted_visibility?.length && !message.restricted_visibility.includes(id)) return [];
    return [id];
  }))];
  if (!recipientIds.length) return c.json({ ok: true });

  const recipients = await db.select({ id: mobileUsers.id }).from(mobileUsers)
    .where(and(inArray(mobileUsers.id, recipientIds), eq(mobileUsers.isActive, true)));
  const channelId = cid.slice('messaging:'.length);
  const preview = notificationChatPreview(message.knock_share_preview);
  await Promise.all(recipients.map(({ id }) => notificationService.notifyUser(id, {
    type: 'new_message',
    title: 'New message',
    body: preview ?? 'Open the conversation to read your message.',
    data: { kind: 'message', channelId, messageId: message.id },
    idempotencyKey: `stream-chat:${cid}:${message.id}`,
  })));

  return c.json({ ok: true });
});
