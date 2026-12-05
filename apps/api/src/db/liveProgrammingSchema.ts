import { boolean, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { liveSessions, type LiveAudience, type LiveProfileType } from './liveSchema.js';
import { mobileUsers } from './schema.js';

const time = (name: string) => timestamp(name, { withTimezone: true });
const user = (name: string) => uuid(name).notNull().references(() => mobileUsers.id, { onDelete: 'cascade' });

export const liveSchedules = pgTable('knock_live_schedules', {
  id: uuid('id').primaryKey(),
  hostUserId: user('host_user_id'),
  hostProfileType: text('host_profile_type').$type<LiveProfileType>().notNull(),
  hostProfileId: uuid('host_profile_id').notNull(),
  title: text('title').notNull(),
  audience: text('audience').$type<LiveAudience>().notNull(),
  startsAt: time('starts_at').notNull(),
  timezone: text('timezone').notNull(),
  sessionId: uuid('session_id').references(() => liveSessions.id, { onDelete: 'set null' }),
  preparingAt: time('preparing_at'),
  canceledAt: time('canceled_at'),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

export const liveScheduleReminders = pgTable('knock_live_schedule_reminders', {
  scheduleId: uuid('schedule_id').notNull().references(() => liveSchedules.id, { onDelete: 'cascade' }),
  userId: user('user_id'),
  profileType: text('profile_type').$type<LiveProfileType>().notNull(),
  profileId: uuid('profile_id').notNull(),
  notifiedAt: time('notified_at'),
}, table => [primaryKey({ columns: [table.scheduleId, table.userId] })]);

export const liveFollowerFanout = pgTable('knock_live_follower_fanout', {
  sessionId: uuid('session_id').primaryKey().references(() => liveSessions.id, { onDelete: 'cascade' }),
  afterFollowId: uuid('after_follow_id'),
  complete: boolean('complete').notNull().default(false),
});

export type LiveRecordingStatus = 'starting' | 'recording' | 'processing' | 'ready' | 'failed' | 'discarded';
export type LiveRecordingDisposition = 'pending' | 'private' | 'published';
export const liveRecordings = pgTable('knock_live_recordings', {
  sessionId: uuid('session_id').primaryKey().references(() => liveSessions.id, { onDelete: 'cascade' }),
  status: text('status').$type<LiveRecordingStatus>().notNull(),
  disposition: text('disposition').$type<LiveRecordingDisposition>().notNull().default('pending'),
  storageKey: text('storage_key'),
  providerSessionId: text('provider_session_id'),
  providerFilename: text('provider_filename'),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
  nextAttemptAt: time('next_attempt_at').notNull().defaultNow(),
});

export type LiveGuestStatus = 'requested' | 'invited' | 'approved' | 'active' | 'removed';
export const liveGuestSeats = pgTable('knock_live_guest_seats', {
  sessionId: uuid('session_id').notNull().references(() => liveSessions.id, { onDelete: 'cascade' }),
  userId: user('user_id'),
  status: text('status').$type<LiveGuestStatus>().notNull(),
  updatedAt: time('updated_at').notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.sessionId, table.userId] })]);

export type LiveSchedule = typeof liveSchedules.$inferSelect;
