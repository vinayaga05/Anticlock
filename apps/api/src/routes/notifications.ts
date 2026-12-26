import { Hono } from "hono";
import { z } from 'zod';
import {
  NotificationListQuerySchema,
  RegisterDeviceRequestSchema,
  UnregisterDeviceRequestSchema,
  SendTestNotificationRequestSchema,
} from "@anticlock/contracts";
import { notificationService } from "../notifications/NotificationService.js";
import { groupNotificationDataForViewer } from '../notifications/groupMessagePush.js';
import { socialNotificationDataForViewer } from '../social-studio/inbox/push.js';
import { presentNotificationInbox } from '../notifications/inboxPresentation.js';
import { presentContentActivity } from '../notifications/contentActivityPresentation.js';
import {
  requireAuth,
  requirePermission,
  type AppEnv,
} from "../middleware/auth.js";
import type { AuthClaims } from "../lib/auth.js";
import { httpError } from '../lib/httpError.js';

function requireMobileAuth(c: {
  get: (k: "auth") => AuthClaims;
}) {
  const auth = c.get("auth");
  if (auth.kind !== "mobile") {
    throw Object.assign(new Error("Mobile session required"), {
      code: "forbidden",
      status: 403,
    });
  }
  return auth;
}

export const notificationsMobileRoutes = new Hono<AppEnv>();
notificationsMobileRoutes.use("*", requireAuth);

notificationsMobileRoutes.get("/", async (c) => {
  try {
    const auth = requireMobileAuth(c);
    const query = {
      limit: c.req.query("limit") ? Number(c.req.query("limit")) : undefined,
      cursor: c.req.query("cursor"),
      unreadOnly: c.req.query("unreadOnly") === "true",
    };
    const validated = NotificationListQuerySchema.parse(query);
    const result = await notificationService.listNotifications(
      auth.sub,
      validated
    );
    const [inbox, content] = await Promise.all([
      presentNotificationInbox(auth.sub, result.notifications),
      presentContentActivity(auth.sub, result.notifications),
    ]);
    const notifications = await Promise.all(inbox.map(async (row, index) => {
      if(row.type === 'content_post_like') return content[index]!;
      if(row.type === 'social_comment') return {...row,data:await socialNotificationDataForViewer(auth.sub,row.data)};
      return row;
    }));
    c.header('Cache-Control', 'private, no-store');
    return c.json({ ...result, notifications });
  } catch (err) {
    const { status, body } = httpError(err, 'notifications');
    return c.json(body, status);
  }
});

notificationsMobileRoutes.get("/unread-count", async (c) => {
  try {
    const auth = requireMobileAuth(c);
    return c.json(await notificationService.getUnreadCounts(auth.sub));
  } catch (err) {
    const { status, body } = httpError(err, 'notifications');
    return c.json(body, status);
  }
});

notificationsMobileRoutes.post('/messages/read', async c => {
  try {
    const auth = requireMobileAuth(c);
    const body = z.object({
      channelId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
      messageIds: z.array(z.string().min(1).max(256)).min(1).max(100),
    }).strict().parse(await c.req.json());
    return c.json({ count: await notificationService.markChatMessagesRead(auth.sub, body.channelId, body.messageIds) });
  } catch (error) {
    const { status, body } = httpError(error, 'notifications');
    return c.json(body, status);
  }
});

notificationsMobileRoutes.get('/:id', async c => {
  try {
    const auth = requireMobileAuth(c);
    const notification = await notificationService.getNotification(c.req.param('id'), auth.sub);
    if (!notification) return c.json({ error: { code: 'not_found', message: 'Notification not found' } }, 404);
    c.header('Cache-Control', 'private, no-store');
    if (notification.type === 'content_post_like') {
      const [content] = await presentContentActivity(auth.sub, [notification]);
      return c.json(content);
    }
    const data = notification.type === 'social_comment'
      ? await socialNotificationDataForViewer(auth.sub,notification.data)
      : await groupNotificationDataForViewer(auth.sub, notification.data);
    return c.json({ ...notification, data });
  } catch (error) {
    const { status, body } = httpError(error, 'notifications');
    return c.json(body, status);
  }
});

notificationsMobileRoutes.post("/:id/read", async (c) => {
  try {
    const auth = requireMobileAuth(c);
    const success = await notificationService.markRead(
      c.req.param("id"),
      auth.sub
    );
    if (!success) {
      return c.json(
        {
          error: {
            code: "not_found",
            message: "Notification not found",
          },
        },
        404
      );
    }
    return c.json({ success: true });
  } catch (err) {
    const { status, body } = httpError(err, 'notifications');
    return c.json(body, status);
  }
});

notificationsMobileRoutes.post("/read-all", async (c) => {
  try {
    const auth = requireMobileAuth(c);
    const count = await notificationService.markAllRead(auth.sub);
    return c.json({ count });
  } catch (err) {
    const { status, body } = httpError(err, 'notifications');
    return c.json(body, status);
  }
});

notificationsMobileRoutes.delete("/:id", async (c) => {
  try {
    const auth = requireMobileAuth(c);
    const success = await notificationService.deleteNotification(
      c.req.param("id"),
      auth.sub
    );
    if (!success) {
      return c.json(
        {
          error: {
            code: "not_found",
            message: "Notification not found",
          },
        },
        404
      );
    }
    return c.json({ success: true });
  } catch (err) {
    const { status, body } = httpError(err, 'notifications');
    return c.json(body, status);
  }
});

export const devicesMobileRoutes = new Hono<AppEnv>();
devicesMobileRoutes.use("*", requireAuth);

devicesMobileRoutes.post("/", async (c) => {
  try {
    const auth = requireMobileAuth(c);
    if (!auth.sid) return c.json({ error: { code: 'verified_session_required', message: 'Sign in again to register for push notifications' } }, 403);
    const body = RegisterDeviceRequestSchema.parse(await c.req.json());
    await notificationService.registerDeviceToken(
      auth.sub,
      body.token,
      body.platform,
      auth.sid,
      body.previousToken,
      body.supportsGroupChat,
    );
    return c.json({ success: true });
  } catch (err) {
    const { status, body } = httpError(err, 'notifications');
    return c.json(body, status);
  }
});

devicesMobileRoutes.delete("/", async (c) => {
  try {
    const auth = requireMobileAuth(c);
    const body = UnregisterDeviceRequestSchema.parse(await c.req.json());
    const success = await notificationService.unregisterDeviceToken(
      auth.sub,
      body.token
    );
    return c.json({ success });
  } catch (err) {
    const { status, body } = httpError(err, 'notifications');
    return c.json(body, status);
  }
});

devicesMobileRoutes.get("/", async (c) => {
  try {
    const auth = requireMobileAuth(c);
    const tokens = await notificationService.getUserDeviceTokens(auth.sub);
    return c.json({
      tokens: tokens.map((t) => ({
        id: t.id,
        mobileUserId: t.mobileUserId,
        token: t.token,
        platform: t.platform,
        lastSeenAt: t.lastSeenAt.toISOString(),
        createdAt: t.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    const { status, body } = httpError(err, 'notifications');
    return c.json(body, status);
  }
});

export const notificationsAdminRoutes = new Hono<AppEnv>();
notificationsAdminRoutes.use("*", requireAuth);

notificationsAdminRoutes.post(
  "/send-test",
  requirePermission("catalog.write"),
  async (c) => {
    try {
      const body = SendTestNotificationRequestSchema.parse(await c.req.json());
      const result = await notificationService.notifyUser(body.userId, {
        type: body.type ?? "system",
        title: body.title,
        body: body.body,
        data: body.data,
      });
      return c.json(result);
    } catch (err) {
      const { status, body } = httpError(err, 'notifications');
      return c.json(body, status);
    }
  }
);

notificationsAdminRoutes.get(
  "/recent",
  requirePermission("catalog.read"),
  async (c) => {
    try {
      const userId = c.req.query("userId");
      if (!userId) {
        return c.json(
          {
            error: {
              code: "validation_error",
              message: "userId query parameter is required",
            },
          },
          400
        );
      }

      const result = await notificationService.listNotifications(userId, {
        limit: 50,
        includeDelivery: true,
      });
      return c.json(result);
    } catch (err) {
      const { status, body } = httpError(err, 'notifications');
      return c.json(body, status);
    }
  }
);
