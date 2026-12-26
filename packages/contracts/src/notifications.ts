import { z } from 'zod';
import { ContentPublisherSchema, PublisherProfileTypeSchema } from './publishing.js';
import { ProfileRefSchema } from './profile-follows.js';

export const NotificationTypeSchema = z.enum([
  'provider_application_submitted',
  'provider_application_approved',
  'provider_application_rejected',
  'provider_application_changes_requested',
  'booking_created',
  'booking_confirmed',
  'booking_rejected',
  'booking_rescheduled',
  'booking_cancelled',
  'booking_reminder',
  'booking_completed',
  'provider_assigned',
  'status_update',
  'new_message',
  'social_comment',
  'community_post_comment',
  'community_post_like',
  'content_post_like',
  'order_confirmed',
  'order_shipped',
  'order_delivered',
  'explore_submission_received',
  'explore_changes_requested',
  'explore_approved',
  'explore_rejected',
  'explore_suspended',
  'event_registration',
  'follow_request',
  'follow_accepted',
  'new_follower',
  'fitness_plan_updated',
  'fitness_support_requested',
  'fitness_workout_reminder',
  'fitness_meal_reminder',
  'fitness_water_reminder',
  'fitness_habit_reminder',
  'fitness_weekly_summary',
  'fitness_consultation_starting',
  'system',
]);
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

export const ContentPostLikeNotificationDataSchema = z.object({
  kind: z.literal('content_post_like'),
  postId: z.string().uuid(),
  format: z.enum(['flash', 'clip']),
  actorProfile: ProfileRefSchema,
  recipientProfile: z.object({
    id: z.string().uuid(),
    type: ContentPublisherSchema.shape.type,
  }).strict(),
  viewerProfile: ProfileRefSchema,
}).strict();
export type ContentPostLikeNotificationData = z.infer<typeof ContentPostLikeNotificationDataSchema>;

export const PlatformSchema = z.enum(['android', 'ios']);
export type Platform = z.infer<typeof PlatformSchema>;

export const NotificationSchema = z.object({
  id: z.string().uuid(),
  mobileUserId: z.string().uuid(),
  type: NotificationTypeSchema,
  title: z.string(),
  body: z.string(),
  data: z.record(z.unknown()).optional().nullable(),
  actor: ContentPublisherSchema.pick({ displayName: true, avatarUrl: true, handle: true, verified: true })
    .extend({ id: z.string().uuid(), type: PublisherProfileTypeSchema }).nullable().optional(),
  contentPreviewUrl: z.string().url().optional(),
  messagingViewer: z.object({ id: z.string().uuid(), type: PublisherProfileTypeSchema }).optional(),
  followRequest: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('pending'),
      id: z.string().uuid(),
      target: z.object({ id: z.string().uuid(), type: PublisherProfileTypeSchema }),
    }),
    z.object({ status: z.enum(['accepted', 'unavailable']) }),
  ]).optional(),
  readAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type Notification = z.infer<typeof NotificationSchema>;

export const DeviceTokenSchema = z.object({
  id: z.string().uuid(),
  mobileUserId: z.string().uuid(),
  token: z.string(),
  platform: PlatformSchema,
  lastSeenAt: z.string().datetime(),
  createdAt: z.string().datetime(),
});
export type DeviceToken = z.infer<typeof DeviceTokenSchema>;

export const RegisterDeviceRequestSchema = z.object({
  token: z.string().min(1).max(4096),
  platform: PlatformSchema,
  previousToken: z.string().min(1).max(4096).optional(),
  supportsGroupChat: z.boolean().default(false),
});
export type RegisterDeviceRequest = z.infer<typeof RegisterDeviceRequestSchema>;

export const UnregisterDeviceRequestSchema = z.object({
  token: z.string().min(1).max(4096),
});
export type UnregisterDeviceRequest = z.infer<typeof UnregisterDeviceRequestSchema>;

export const NotificationListQuerySchema = z.object({
  limit: z.number().int().positive().max(100).optional(),
  cursor: z.string().optional(),
  unreadOnly: z.boolean().optional(),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuerySchema>;

export const NotificationListResponseSchema = z.object({
  notifications: z.array(NotificationSchema),
  nextCursor: z.string().nullable(),
  unreadCount: z.number().int().nonnegative(),
});
export type NotificationListResponse = z.infer<typeof NotificationListResponseSchema>;

export const MarkNotificationReadRequestSchema = z.object({
  notificationId: z.string().uuid(),
});
export type MarkNotificationReadRequest = z.infer<typeof MarkNotificationReadRequestSchema>;

export const SendTestNotificationRequestSchema = z.object({
  userId: z.string().uuid(),
  title: z.string().min(1).max(100),
  body: z.string().min(1).max(500),
  type: NotificationTypeSchema.optional(),
  data: z.record(z.unknown()).optional(),
});
export type SendTestNotificationRequest = z.infer<typeof SendTestNotificationRequestSchema>;
