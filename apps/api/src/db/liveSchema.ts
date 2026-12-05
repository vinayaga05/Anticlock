import { boolean, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { mobileUsers } from './schema.js';

export type LiveProfileType = 'personal' | 'business';
export type LiveProfile = { type: LiveProfileType; id: string };
export type LiveAudience = 'public' | 'followers';
export type LiveStatus = 'backstage' | 'starting' | 'live' | 'ending' | 'ended' | 'failed' | 'canceled';
export type LiveReaction = 'heart' | 'like' | 'fire' | 'clap' | 'wow';

const time = (name: string) => timestamp(name, { withTimezone: true });
const user = (name: string) => uuid(name).references(() => mobileUsers.id, { onDelete: 'cascade' });

export const liveSettings = pgTable('knock_live_settings', {
  id: text('id').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  reconnectGraceSeconds: integer('reconnect_grace_seconds').notNull().default(90),
  viewerCapacity: integer('viewer_capacity'),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

export const liveHostEligibility = pgTable('knock_live_host_eligibility', {
  profileType: text('profile_type').$type<LiveProfileType>().notNull(),
  profileId: uuid('profile_id').notNull(),
  approved: boolean('approved').notNull(),
  updatedAt: time('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
}, table => [primaryKey({ columns: [table.profileType, table.profileId] })]);

export const liveSessions = pgTable('knock_live_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  clientRequestId: uuid('client_request_id').notNull(),
  title: text('title').notNull(),
  hostUserId: user('host_user_id').notNull(),
  hostProfileType: text('host_profile_type').$type<LiveProfileType>().notNull(),
  hostProfileId: uuid('host_profile_id').notNull(),
  audience: text('audience').$type<LiveAudience>().notNull(),
  testViewerUserId: uuid('test_viewer_user_id'),
  practice: boolean('practice').notNull().default(false),
  status: text('status').$type<LiveStatus>().notNull().default('backstage'),
  commentsEnabled: boolean('comments_enabled').notNull().default(true),
  startedAt: time('started_at'),
  endedAt: time('ended_at'),
  hostHeartbeatAt: time('host_heartbeat_at').notNull().defaultNow(),
  peakViewerCount: integer('peak_viewer_count').notNull().default(0),
  commentCount: integer('comment_count').notNull().default(0),
  reactionCount: integer('reaction_count').notNull().default(0),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

const session = () => uuid('session_id').notNull().references(() => liveSessions.id, { onDelete: 'cascade' });

export const liveParticipants = pgTable('knock_live_participants', {
  sessionId: session(),
  userId: user('user_id').notNull(),
  profileType: text('profile_type').$type<LiveProfileType>().notNull(),
  profileId: uuid('profile_id').notNull(),
  leaseExpiresAt: time('lease_expires_at'),
  firstJoinedAt: time('first_joined_at'),
  restrictedAt: time('restricted_at'),
  removedAt: time('removed_at'),
  providerRevokedAt: time('provider_revoked_at'),
}, table => [primaryKey({ columns: [table.sessionId, table.userId] })]);

export const liveSessionModerators = pgTable('knock_live_session_moderators', {
  sessionId: session(),
  userId: user('user_id').notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
}, table => [primaryKey({ columns: [table.sessionId, table.userId] })]);

export const liveViewerConnections = pgTable('knock_live_viewer_connections', {
  sessionId: session(),
  userId: user('user_id').notNull(),
  connectionId: text('connection_id').notNull(),
  expiresAt: time('expires_at').notNull(),
}, table => [primaryKey({ columns: [table.sessionId, table.userId, table.connectionId] })]);

export const liveComments = pgTable('knock_live_comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: session(),
  userId: user('user_id').notNull(),
  profileType: text('profile_type').$type<LiveProfileType>().notNull(),
  profileId: uuid('profile_id').notNull(),
  clientRequestId: uuid('client_request_id').notNull(),
  body: text('body').notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
  pinnedAt: time('pinned_at'),
  deletedAt: time('deleted_at'),
});

export const liveReactions = pgTable('knock_live_reactions', {
  sessionId: session(),
  userId: user('user_id').notNull(),
  clientRequestId: uuid('client_request_id').notNull(),
  reaction: text('reaction').$type<LiveReaction>().notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.sessionId, table.userId, table.clientRequestId] })]);

export const liveReports = pgTable('knock_live_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: session(),
  reporterUserId: user('reporter_user_id').notNull(),
  commentId: uuid('comment_id').references(() => liveComments.id, { onDelete: 'set null' }),
  reason: text('reason').notNull(),
  status: text('status').$type<'open' | 'resolved' | 'dismissed'>().notNull().default('open'),
  resolutionNote: text('resolution_note'),
  resolvedBy: uuid('resolved_by'),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

export const liveModerationEvents = pgTable('knock_live_moderation_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: session(),
  actorKind: text('actor_kind').$type<'mobile' | 'admin' | 'system'>().notNull(),
  actorUserId: uuid('actor_user_id'),
  targetUserId: uuid('target_user_id'),
  commentId: uuid('comment_id'),
  action: text('action').notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
});

export const liveWebhookEvents = pgTable('knock_live_webhook_events', {
  eventId: text('event_id').primaryKey(),
  sessionId: session(),
  createdAt: time('created_at').notNull().defaultNow(),
});

export type LiveSessionRow = typeof liveSessions.$inferSelect;
