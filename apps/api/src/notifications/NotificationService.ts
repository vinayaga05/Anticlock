import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { cert, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { db } from '../db/client.js';
import { notifications, messageNotificationReads, deviceTokens, mobileAuthSessions, mobileUsers } from '../db/schema.js';
import type { NotificationType } from '@anticlock/contracts';
import { ApiError } from '../lib/httpError.js';
import { parseCursorIso } from '../lib/cursor.js';

let firebaseApp: App | null | undefined;

function messaging() {
  if (firebaseApp === undefined) {
    firebaseApp = null;
    const credentials = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (credentials?.trim()) {
      try {
        firebaseApp = initializeApp({ credential: cert(JSON.parse(credentials)) }, 'anticlock-push');
      } catch {
        console.error('[Notifications] Invalid Firebase service account configuration');
      }
    }
  }
  return firebaseApp ? getMessaging(firebaseApp) : null;
}

function channelFor(type: NotificationType, data?: Record<string, unknown>) {
  if (type === 'new_message' || type === 'social_comment') return 'messages';
  if (type.startsWith('booking_') || type === 'provider_assigned' || data?.kind === 'booking') return 'bookings';
  return 'activity';
}

function errorCode(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'unknown';
}

const invalidTokens = new Set(['messaging/invalid-registration-token', 'messaging/registration-token-not-registered']);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Group receipts follow the profile membership cursor and are excluded from the legacy account notification lists and counts.
const legacyNotification = sql`${notifications.data}->>'kind' IS DISTINCT FROM 'group_message'`;

export function notificationIdForEvent(userId: string, eventKey: string) {
  const digest = createHash('sha256').update(`${userId}:${eventKey}`).digest('hex').slice(0, 32);
  return `${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-a${digest.slice(17,20)}-${digest.slice(20)}`;
}

export interface NotifyUserPayload {
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  /** Server-owned event identity; retries must not create duplicate pushes. */
  idempotencyKey?: string;
}

const chatPreviewLabels = new Set([
  'Photo', 'Video', 'Audio', 'Voice message', 'Document', 'Album', 'Attachments',
  'Shared a location', 'Shared live location', 'Contact', 'Poll', 'GIF', 'Sticker', 'Shared Knock content', 'Knock Live',
]);

export function notificationChatPreview(value: unknown) {
  return typeof value === 'string' && chatPreviewLabels.has(value) ? value : undefined;
}

class NotificationService {
  /**
   * Send a notification to a user. Creates a notification record and sends push
   * notifications to all registered devices via Firebase Cloud Messaging.
   * Invalid tokens are automatically removed.
   */
  async notifyUser(
    userId: string,
    payload: NotifyUserPayload
  ): Promise<{ notificationId: string; pushSent: boolean }> {
    const eventId = payload.idempotencyKey ? notificationIdForEvent(userId, payload.idempotencyKey) : undefined;
    const channelId = typeof payload.data?.channelId === 'string' ? payload.data.channelId : null;
    const messageId = typeof payload.data?.messageId === 'string' ? payload.data.messageId : null;
    // An exact-message receipt can arrive before its signed webhook.
    const notification = await db.transaction(async transaction => {
      let readAt: Date | null = null;
      if (payload.type === 'new_message' && channelId && messageId) {
        await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${userId}:${channelId}:${messageId}`}, 0))`);
        const [receipt] = await transaction.select({ readAt: messageNotificationReads.readAt }).from(messageNotificationReads)
          .where(and(eq(messageNotificationReads.mobileUserId, userId), eq(messageNotificationReads.channelId, channelId), eq(messageNotificationReads.messageId, messageId)));
        readAt = receipt?.readAt ?? null;
      }
      const [record] = await transaction
      .insert(notifications)
      .values({
        ...(eventId ? { id: eventId } : {}),
        mobileUserId: userId,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        data: payload.data ?? null,
        readAt,
        pushDelivery: { status: 'pending' },
      })
      .onConflictDoNothing({ target: notifications.id })
      .returning({ id: notifications.id, readAt: notifications.readAt });
      return record;
    });

    if (!notification) {
      if (eventId) return { notificationId: eventId, pushSent: false };
      throw new Error("Failed to create notification record");
    }
    if (notification.readAt) return { notificationId: notification.id, pushSent: false };

    return this.deliverPush(notification.id, userId, payload);
  }

  async deliverGroupMessagePush(notificationId: string, userId: string, preview: string, mayDeliver: () => Promise<boolean>) {
    return this.deliverPush(notificationId, userId, { type: 'new_message', body: preview }, mayDeliver);
  }

  async deliverLivePush(notificationId: string, userId: string, kind: 'live' | 'live_scheduled', mayDeliver: () => Promise<boolean>) {
    return this.deliverPush(notificationId, userId, { type: 'status_update', data: { kind }, body: '' }, mayDeliver);
  }

  async deliverSocialCommentPush(notificationId: string, userId: string, mayDeliver: () => Promise<boolean>) {
    return this.deliverPush(notificationId, userId, { type: 'social_comment', body: '' }, mayDeliver);
  }

  private async deliverPush(notificationId: string, userId: string, payload: Pick<NotifyUserPayload, 'type' | 'data' | 'body'>, mayDeliver?: () => Promise<boolean>) {
    let accepted = 0;
    try {
      const live = payload.data?.kind === 'live' || payload.data?.kind === 'live_scheduled' ? payload.data.kind : undefined;
      const tokens = await this.getUserDeviceTokens(userId, Boolean(mayDeliver && !live));
      const fcm = tokens.length ? messaging() : null;
      let failed = 0;
      let suppressed = false;
      const errors = new Set<string>();
      const attemptedAt = new Date().toISOString();
      const channel = channelFor(payload.type, payload.data);
      const messagePreview = payload.type === 'new_message' ? notificationChatPreview(payload.body) : undefined;
      const relatedId = channel === 'bookings' ? payload.data?.bookingId
        : channel === 'messages' ? payload.data?.channelId : undefined;
      const pushData = { notificationId, type: payload.type } as Record<string, string>;
      if (mayDeliver) pushData.kind = 'group_message';
      if (payload.type === 'social_comment') pushData.kind = 'social-inbox-thread';
      if (live) pushData.kind = live;
      if (payload.data?.kind === 'knock_rewards') pushData.kind = 'knock_rewards';
      if (payload.data?.kind === 'shop_quote' && typeof payload.data.enquiryId === 'string' && uuidPattern.test(payload.data.enquiryId)) {
        pushData.kind = 'shop_quote';
        pushData.enquiryId = payload.data.enquiryId;
        if (typeof payload.data.businessId === 'string' && uuidPattern.test(payload.data.businessId)) {
          pushData.businessId = payload.data.businessId;
        }
      }
      if (payload.data?.kind === 'shop_order' && typeof payload.data.orderId === 'string' && uuidPattern.test(payload.data.orderId)) {
        pushData.kind = 'shop_order';
        pushData.orderId = payload.data.orderId;
        if (typeof payload.data.businessId === 'string' && uuidPattern.test(payload.data.businessId)) {
          pushData.businessId = payload.data.businessId;
        }
      }
      if (typeof relatedId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(relatedId)) {
        pushData.entityId = relatedId;
      }


      if (fcm) {
        for (let offset = 0; offset < tokens.length; offset += 500) {
          if (mayDeliver && !await mayDeliver()) {
            suppressed = true;
            break;
          }
          const batch = tokens.slice(offset, offset + 500);
          try {
            const result = await fcm.sendEach(batch.map(device => ({
              token: device.token,
              notification: {
                title: 'Anticlock',
                body: live === 'live' ? 'A profile you follow is live on Knock.'
                  : live === 'live_scheduled' ? 'An upcoming Knock Live starts soon.'
                  : payload.type === 'social_comment' ? 'You have a comment in Social Inbox.'
                  : channel === 'messages' ? (messagePreview ?? 'You have a new message.')
                  : channel === 'bookings' ? 'You have a booking update.' : 'You have a new notification.',
              },
              data: pushData,
              android: { priority: 'high', notification: { channelId: channel, tag: notificationId } },
              apns: { ...(mayDeliver ? { headers: { 'apns-collapse-id': notificationId } } : {}), payload: { aps: { sound: 'default' } } },
            })));
            accepted += result.successCount;
            failed += result.failureCount;
            await Promise.allSettled(result.responses.map(async (response, index) => {
              if (response.success) return;
              const code = errorCode(response.error);
              errors.add(code);
              const device = batch[index];
              // A token may have been reassigned while this request was in flight.
              if (invalidTokens.has(code)) {
                await db.delete(deviceTokens).where(and(
                  eq(deviceTokens.id, device.id),
                  eq(deviceTokens.sessionId, device.sessionId!),
                  eq(deviceTokens.lastSeenAt, device.lastSeenAt),
                ));
              }
            }));
          } catch (error) {
            failed += batch.length;
            errors.add(errorCode(error));
          }
        }
      }

      const status = suppressed ? 'suppressed' : !tokens.length ? 'no_devices' : !fcm ? 'not_configured'
        : !failed ? 'accepted' : accepted ? 'partial' : 'failed';
      const delivery = { status, accepted, failed, errors: [...errors], attemptedAt };
      await db.update(notifications).set({ pushDelivery: delivery }).where(eq(notifications.id, notificationId));
      if (status !== 'no_devices' && status !== 'accepted' && status !== 'suppressed') {
        console.warn('[Notifications] Push delivery', notificationId, delivery);
      }
      return { notificationId, pushSent: accepted > 0 };
    } catch (error) {
      console.error('[Notifications] Delivery could not be recorded', notificationId, errorCode(error));
      return { notificationId, pushSent: accepted > 0 };
    }
  }

  async getNotification(notificationId: string, userId: string) {
    if (!uuidPattern.test(notificationId)) return undefined;
    const [record] = await db.select({
      id: notifications.id, type: notifications.type, data: notifications.data,
    }).from(notifications).where(and(eq(notifications.id, notificationId), eq(notifications.mobileUserId, userId)));
    return record;
  }

  async listNotifications(
    userId: string,
    options: { limit?: number; cursor?: string; unreadOnly?: boolean; includeDelivery?: boolean } = {}
  ) {
    const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
    const conditions = [eq(notifications.mobileUserId, userId), legacyNotification];

    if (options.cursor) {
      const [timestamp, id] = options.cursor.split('|');
      if (id && uuidPattern.test(id) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(timestamp)) {
        parseCursorIso(timestamp);
        conditions.push(sql`(${notifications.createdAt}, ${notifications.id}) < (${timestamp}::timestamptz, ${id}::uuid)`);
      } else {
        conditions.push(sql`${notifications.createdAt} < ${parseCursorIso(timestamp)}`);
      }
    }

    if (options.unreadOnly) {
      conditions.push(isNull(notifications.readAt));
    }

    const items = await db
      .select({ row: notifications, cursorTime: sql<string>`to_char(${notifications.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
      .from(notifications)
      .where(and(...conditions))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit + 1);

    const hasMore = items.length > limit;
    const results = hasMore ? items.slice(0, limit) : items;
    const last = results.at(-1);
    const nextCursor = hasMore && last ? `${last.cursorTime}|${last.row.id}` : null;

    // Get unread count
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(
        and(
          eq(notifications.mobileUserId, userId),
          isNull(notifications.readAt), legacyNotification
        )
      );

    return {
      notifications: results.map(({ row: n }) => ({
        id: n.id,
        mobileUserId: n.mobileUserId,
        type: n.type,
        title: n.title,
        body: n.body,
        data: n.data,
        ...(options.includeDelivery ? { pushDelivery: n.pushDelivery } : {}),
        readAt: n.readAt?.toISOString() ?? null,
        createdAt: n.createdAt.toISOString(),
      })),
      nextCursor,
      unreadCount: count,
    };
  }

  async getUnreadCount(userId: string): Promise<number> {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(
        and(
          eq(notifications.mobileUserId, userId),
          isNull(notifications.readAt), legacyNotification
        )
      );
    return count;
  }

  async getUnreadCounts(userId: string) {
    const [counts] = await db.select({
      unreadCount: sql<number>`count(*)::int`,
      messageUnreadCount: sql<number>`count(*) filter (where ${notifications.type} = 'new_message')::int`,
      activityUnreadCount: sql<number>`count(*) filter (where ${notifications.type} NOT IN ('new_message', 'social_comment'))::int`,
    }).from(notifications).where(and(eq(notifications.mobileUserId, userId), isNull(notifications.readAt), legacyNotification));
    return counts;
  }

  async markChatMessagesRead(userId: string, channelId: string, messageIds: string[]) {
    const ids = [...new Set(messageIds)].sort();
    return db.transaction(async transaction => {
      for (const messageId of ids) {
        await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${userId}:${channelId}:${messageId}`}, 0))`);
      }
      await transaction.insert(messageNotificationReads).values(ids.map(messageId => ({ mobileUserId: userId, channelId, messageId }))).onConflictDoNothing();
      const legacyIds = ids.map(messageId => notificationIdForEvent(userId, `stream-chat:messaging:${channelId}:${messageId}`));
      const result = await transaction.update(notifications).set({ readAt: sql`coalesce(${notifications.readAt}, now())` })
        .where(and(eq(notifications.mobileUserId, userId), eq(notifications.type, 'new_message'),
          sql`${notifications.data}->>'channelId' = ${channelId}`,
          sql`(${inArray(sql`${notifications.data}->>'messageId'`, ids)} OR ${inArray(notifications.id, legacyIds)})`,
          isNull(notifications.readAt)))
        .returning({ id: notifications.id });
      return result.length;
    });
  }

  async markRead(notificationId: string, userId: string): Promise<boolean> {
    if (!uuidPattern.test(notificationId)) return false;
    const result = await db
      .update(notifications)
      .set({ readAt: sql`coalesce(${notifications.readAt}, now())` })
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.mobileUserId, userId), legacyNotification
        )
      )
      .returning({ id: notifications.id });

    return result.length > 0;
  }

  async markAllRead(userId: string): Promise<number> {
    const result = await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.mobileUserId, userId),
          isNull(notifications.readAt), legacyNotification
        )
      )
      .returning({ id: notifications.id });

    return result.length;
  }

  async deleteNotification(notificationId: string, userId: string): Promise<boolean> {
    if (!uuidPattern.test(notificationId)) return false;
    const result = await db
      .delete(notifications)
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.mobileUserId, userId)
        )
      )
      .returning({ id: notifications.id });

    return result.length > 0;
  }

  async registerDeviceToken(
    userId: string,
    token: string,
    platform: "android" | "ios",
    sessionId: string,
    previousToken?: string,
    supportsGroupChat = false,
  ): Promise<void> {
    const lastSeenAt = new Date();
    await db.transaction(async tx => {
      const [session] = await tx.select({ id: mobileAuthSessions.id }).from(mobileAuthSessions)
        .where(and(
          eq(mobileAuthSessions.id, sessionId), eq(mobileAuthSessions.userId, userId),
          isNull(mobileAuthSessions.revokedAt), sql`${mobileAuthSessions.expiresAt} > now()`,
        )).for('update');
      if (!session) throw new ApiError(401, 'invalid_session', 'Sign in again to register for push');
      if (previousToken && previousToken !== token) {
        await tx.delete(deviceTokens).where(and(
          eq(deviceTokens.token, previousToken), eq(deviceTokens.sessionId, sessionId),
        ));
      }
      await tx.insert(deviceTokens)
        .values({ mobileUserId: userId, token, platform, sessionId, lastSeenAt, supportsGroupChat })
        .onConflictDoUpdate({
          target: deviceTokens.token,
          set: { mobileUserId: userId, platform, sessionId, lastSeenAt, supportsGroupChat },
        });
    });
  }

  async unregisterDeviceToken(userId: string, token: string): Promise<boolean> {
    const result = await db
      .delete(deviceTokens)
      .where(
        and(
          eq(deviceTokens.token, token),
          eq(deviceTokens.mobileUserId, userId)
        )
      )
      .returning({ id: deviceTokens.id });

    return result.length > 0;
  }

  async getUserDeviceTokens(userId: string, requiresGroupSupport = false) {
    const rows = await db.select({ device: deviceTokens }).from(deviceTokens)
      .innerJoin(mobileAuthSessions, and(
        eq(deviceTokens.sessionId, mobileAuthSessions.id),
        eq(deviceTokens.mobileUserId, mobileAuthSessions.userId),
        isNull(mobileAuthSessions.revokedAt),
        sql`${mobileAuthSessions.expiresAt} > now()`,
      ))
      .innerJoin(mobileUsers, eq(deviceTokens.mobileUserId, mobileUsers.id))
      .where(and(eq(deviceTokens.mobileUserId, userId), eq(mobileUsers.isActive, true),
        requiresGroupSupport ? eq(deviceTokens.supportsGroupChat, true) : undefined));
    return rows.map(({ device }) => device);
  }
}

export const notificationService = new NotificationService();
