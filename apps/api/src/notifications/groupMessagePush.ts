import { and, asc, eq, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { groupConversations, groupMemberships, mobileUsers, notifications } from '../db/schema.js';
import { resolveOwnedPublisher } from '../publishing/publisher.js';
import { notificationIdForEvent, notificationService } from './NotificationService.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const groupMessageDataSchema = z.object({
  kind: z.literal('group_message'),
  conversationId: z.string().uuid(),
  membershipId: z.string().uuid(),
  sequence: z.number().int().positive(),
  viewerProfile: z.object({ id: z.string().uuid(), type: z.enum(['personal', 'business']) }),
});
type GroupMessageData = z.infer<typeof groupMessageDataSchema>;

const groupMessageKind = sql`${notifications.data}->>'kind' = 'group_message'`;

/** Queue recipient records within the message transaction, before the worker can see them. */
export async function enqueueGroupMessagePush(tx: Transaction, message: {
  groupId: string; messageId: string; sequence: number; senderUserId: string;
  senderProfileId: string; senderProfileType: GroupMessageData['viewerProfile']['type'];
  preview?: string;
}) {
  const recipients = await tx.select({
    id: groupMemberships.id,
    userId: groupMemberships.userId,
    profileId: groupMemberships.profileId,
    profileType: groupMemberships.profileType,
  }).from(groupMemberships).innerJoin(mobileUsers, eq(groupMemberships.userId, mobileUsers.id)).where(and(
    eq(groupMemberships.groupId, message.groupId),
    isNull(groupMemberships.leftAt),
    ne(groupMemberships.userId, message.senderUserId),
    or(ne(groupMemberships.profileId, message.senderProfileId), ne(groupMemberships.profileType, message.senderProfileType)),
    eq(groupMemberships.muted, false),
    lte(groupMemberships.joinSequence, message.sequence),
    lt(groupMemberships.readSequence, message.sequence),
    eq(mobileUsers.isActive, true),
  ));
  if (recipients.length === 0) return;

  await tx.insert(notifications).values(recipients.map(recipient => ({
    id: notificationIdForEvent(recipient.userId, `group-chat:${recipient.id}:${message.messageId}`),
    mobileUserId: recipient.userId,
    type: 'new_message',
    title: 'New group message',
    body: message.preview ?? 'Open Messages to read your message.',
    data: {
      kind: 'group_message',
      conversationId: message.groupId,
      membershipId: recipient.id,
      sequence: message.sequence,
      viewerProfile: { id: recipient.profileId, type: recipient.profileType },
    },
    pushDelivery: { status: 'queued' },
  }))).onConflictDoNothing({ target: notifications.id });
}

async function mayAccessGroupNotification(userId: string, data: GroupMessageData, sendingPush: boolean) {
  try {
    await resolveOwnedPublisher(userId, data.viewerProfile);
  } catch (error) {
    if ([403, 404].includes(Number((error as { status?: number })?.status))) return false;
    throw error;
  }

  const [membership] = await db.select({ id: groupMemberships.id })
    .from(groupMemberships)
    .innerJoin(groupConversations, eq(groupMemberships.groupId, groupConversations.id))
    .innerJoin(mobileUsers, eq(mobileUsers.id, groupMemberships.userId))
    .where(and(
      eq(groupMemberships.id, data.membershipId),
      eq(groupMemberships.groupId, data.conversationId),
      eq(groupMemberships.userId, userId),
      eq(groupMemberships.profileId, data.viewerProfile.id),
      eq(groupMemberships.profileType, data.viewerProfile.type),
      isNull(groupMemberships.leftAt),
      lte(groupMemberships.joinSequence, data.sequence),
      eq(groupConversations.status, 'active'),
      eq(mobileUsers.isActive, true),
      sendingPush ? eq(groupMemberships.muted, false) : undefined,
      sendingPush ? lt(groupMemberships.readSequence, data.sequence) : undefined,
    ));
  return Boolean(membership);
}

/** Downgrade stale taps to an inbox fallback, without returning an inaccessible ID or profile. */
export async function groupNotificationDataForViewer(userId: string, data: Record<string, unknown> | null) {
  if (data?.kind !== 'group_message') return data;
  const parsed = groupMessageDataSchema.safeParse(data);
  if (!parsed.success || !await mayAccessGroupNotification(userId, parsed.data, false)) {
    return { kind: 'group_unavailable' };
  }
  const { kind, conversationId, viewerProfile } = parsed.data;
  return { kind, conversationId, viewerProfile };
}

async function claimGroupMessagePushes() {
  return db.transaction(async tx => {
    // A crashed worker can be retried after the lease expires. FCM uses the same
    // notification identity on each attempt to collapse a retried tray entry.
    const pending = await tx.select({
      id: notifications.id,
      userId: notifications.mobileUserId,
      body: notifications.body,
      data: notifications.data,
    }).from(notifications).where(and(
      groupMessageKind,
      sql`${notifications.pushDelivery}->>'status' in ('queued', 'sending')`,
      sql`(${notifications.pushDelivery}->>'status' = 'queued' OR
        (${notifications.pushDelivery}->>'attemptedAt')::timestamptz < now() - interval '2 minutes')`,
    )).orderBy(asc(notifications.createdAt)).limit(12).for('update', { skipLocked: true });

    if (pending.length) {
      await tx.update(notifications).set({ pushDelivery: { status: 'sending', attemptedAt: new Date().toISOString() } })
        .where(inArray(notifications.id, pending.map(record => record.id)));
    }
    return pending;
  });
}

export async function deliverQueuedGroupMessagePushes() {
  const pending = await claimGroupMessagePushes();
  const results = await Promise.allSettled(pending.map(async record => {
    const parsed = groupMessageDataSchema.safeParse(record.data);
    if (!parsed.success || !await mayAccessGroupNotification(record.userId, parsed.data, true)) {
      await db.update(notifications).set({ pushDelivery: { status: 'suppressed', attemptedAt: new Date().toISOString() } })
        .where(eq(notifications.id, record.id));
      return;
    }
    await notificationService.deliverGroupMessagePush(record.id, record.userId, record.body, () => mayAccessGroupNotification(record.userId, parsed.data, true));
  }));
  if (results.some(result => result.status === 'rejected')) {
    console.error('[Group chat] Queued push will be retried');
  }
}

export function startGroupMessagePushJob() {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void deliverQueuedGroupMessagePushes().catch(() => console.error('[Group chat] Could not process push queue'))
      .finally(() => { running = false; });
  };
  const timer = setInterval(tick, 2_000);
  timer.unref();
  tick();
  return () => clearInterval(timer);
}
