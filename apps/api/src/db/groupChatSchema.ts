import { sql } from 'drizzle-orm';
import { boolean, check, customType, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { ChatSharePayload, GroupAttachment, GroupMessageReactionType, GroupProfile, GroupProfileRef } from '@anticlock/contracts';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
const profileType = (name: string) => text(name).$type<GroupProfileRef['type']>();
const createdAt = () => timestamp('created_at', { withTimezone: true }).defaultNow().notNull();

export const groupConversations = pgTable('group_conversations', {
  id: uuid('id').defaultRandom().primaryKey(),
  creatorProfileId: uuid('creator_profile_id').notNull(),
  creatorProfileType: profileType('creator_profile_type').notNull(),
  requestId: uuid('request_id').notNull(),
  firstMessageId: uuid('first_message_id'),
  latestMessageId: uuid('latest_message_id'),
  lastSequence: integer('last_sequence').notNull().default(0),
  status: text('status').$type<'active' | 'archived'>().notNull().default('active'),
  name: text('name'),
  photoId: uuid('photo_id'),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [
  unique('group_conversations_create_key').on(table.creatorProfileId, table.creatorProfileType, table.requestId),
  check('group_conversations_status_check', sql`${table.status} IN ('active', 'archived')`),
]);

export const groupMemberships = pgTable('group_memberships', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id').notNull().references(() => groupConversations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  profileId: uuid('profile_id').notNull(),
  profileType: profileType('profile_type').notNull(),
  profile: jsonb('profile').$type<GroupProfile>().notNull(),
  role: text('role').$type<'admin' | 'member'>().notNull().default('member'),
  joinSequence: integer('join_sequence').notNull(),
  leaveSequence: integer('leave_sequence'),
  readSequence: integer('read_sequence').notNull(),
  muted: boolean('muted').notNull().default(false),
  joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  leftAt: timestamp('left_at', { withTimezone: true }),
}, table => [
  uniqueIndex('group_memberships_active_profile').on(table.groupId, table.profileType, table.profileId).where(sql`${table.leftAt} IS NULL`),
  uniqueIndex('group_memberships_active_account').on(table.groupId, table.userId).where(sql`${table.leftAt} IS NULL`),
  index('group_memberships_inbox').on(table.profileType, table.profileId, table.groupId).where(sql`${table.leftAt} IS NULL`),
  index('group_memberships_group_join_idx').on(table.groupId, table.joinSequence),
  check('group_memberships_role_check', sql`${table.role} IN ('admin', 'member')`),
  check('group_memberships_sequence_check', sql`${table.joinSequence} > 0 AND ${table.readSequence} >= ${table.joinSequence} - 1 AND ((${table.leftAt} IS NULL AND ${table.leaveSequence} IS NULL) OR (${table.leftAt} IS NOT NULL AND ${table.leaveSequence} IS NOT NULL AND ${table.leaveSequence} >= ${table.readSequence}))`),
]);

export const groupInvitations = pgTable('group_invitations', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id').notNull().references(() => groupConversations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  profileId: uuid('profile_id').notNull(),
  profileType: profileType('profile_type').notNull(),
  profile: jsonb('profile').$type<GroupProfile>().notNull(),
  inviter: jsonb('inviter').$type<GroupProfile>().notNull(),
  status: text('status').$type<'pending' | 'accepted' | 'declined' | 'canceled'>().notNull().default('pending'),
  createdAt: createdAt(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
}, table => [
  uniqueIndex('group_invitations_pending_profile').on(table.groupId, table.profileType, table.profileId).where(sql`${table.status} = 'pending'`),
  uniqueIndex('group_invitations_pending_account').on(table.groupId, table.userId).where(sql`${table.status} = 'pending'`),
  index('group_invitations_inbox').on(table.profileType, table.profileId, table.groupId).where(sql`${table.status} = 'pending'`),
  check('group_invitations_status_check', sql`${table.status} IN ('pending', 'accepted', 'declined', 'canceled')`),
]);

export const groupMessages = pgTable('group_messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id').notNull().references(() => groupConversations.id, { onDelete: 'cascade' }),
  sequence: integer('sequence').notNull(),
  senderUserId: uuid('sender_user_id').notNull(),
  senderProfileId: uuid('sender_profile_id').notNull(),
  senderProfileType: profileType('sender_profile_type').notNull(),
  senderProfile: jsonb('sender_profile').$type<GroupProfile>().notNull(),
  clientMessageId: uuid('client_message_id'),
  kind: text('kind').$type<'message' | 'system'>().notNull(),
  text: text('text').notNull(),
  payload: jsonb('payload').$type<ChatSharePayload>(),
  replyToId: uuid('reply_to_id'),
  createdAt: createdAt(),
}, table => [
  unique('group_messages_sequence_key').on(table.groupId, table.sequence),
  unique('group_messages_client_key').on(table.groupId, table.senderProfileType, table.senderProfileId, table.clientMessageId),
  check('group_messages_sequence_check', sql`${table.sequence} > 0`),
  check('group_messages_kind_check', sql`${table.kind} IN ('message', 'system')`),
]);

// A cursor advance records one interval, even when it covers many messages.
export const groupReadAdvances = pgTable('group_read_advances', {
  membershipId: uuid('membership_id').notNull().references(() => groupMemberships.id, { onDelete: 'cascade' }),
  afterSequence: integer('after_sequence').notNull(),
  throughSequence: integer('through_sequence').notNull(),
  readAt: timestamp('read_at', { withTimezone: true }).notNull(),
}, table => [
  primaryKey({ columns: [table.membershipId, table.throughSequence], name: 'group_read_advances_pkey' }),
  check('group_read_advances_sequence_check', sql`${table.throughSequence} > ${table.afterSequence}`),
]);

export const groupMessageReactions = pgTable('group_message_reactions', {
  messageId: uuid('message_id').notNull().references(() => groupMessages.id, { onDelete: 'cascade' }),
  profileType: profileType('profile_type').notNull(),
  profileId: uuid('profile_id').notNull(),
  reaction: text('reaction').$type<GroupMessageReactionType>().notNull(),
}, table => [
  primaryKey({ name: 'group_message_reactions_key', columns: [table.messageId, table.profileType, table.profileId] }),
  check('group_message_reactions_profile_check', sql`${table.profileType} IN ('personal', 'business')`),
  check('group_message_reactions_type_check', sql`
    ${table.reaction} IN ('like', 'love', 'laugh', 'wow', 'sad', 'thanks')
    OR ${table.reaction} ~ '^U[+][A-F0-9]{4,6}(-U[+][A-F0-9]{4,6}){0,15}$'
  `),
]);

export const directChatShares = pgTable('direct_chat_shares', {
  id: uuid('id').primaryKey(),
  channelId: text('channel_id').notNull(),
  ownerUserId: uuid('owner_user_id').notNull(),
  ownerProfileId: uuid('owner_profile_id').notNull(),
  ownerProfileType: profileType('owner_profile_type').notNull(),
  clientMessageId: uuid('client_message_id').notNull(),
  text: text('text').notNull(),
  preview: text('preview').notNull(),
  replyToId: text('reply_to_id'),
  payload: jsonb('payload').$type<ChatSharePayload>(),
  createdAt: createdAt(),
  publishedAt: timestamp('published_at', { withTimezone: true }),
}, table => [
  unique('direct_chat_shares_client_key').on(table.channelId, table.ownerUserId, table.clientMessageId),
  index('direct_chat_shares_channel_idx').on(table.channelId, table.createdAt),
]);

export const groupAttachments = pgTable('group_attachments', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id').references(() => groupConversations.id, { onDelete: 'cascade' }),
  messageId: uuid('message_id').references(() => groupMessages.id, { onDelete: 'cascade' }),
  ownerUserId: uuid('owner_user_id').notNull(),
  ownerProfileId: uuid('owner_profile_id').notNull(),
  ownerProfileType: profileType('owner_profile_type').notNull(),
  kind: text('kind').$type<GroupAttachment['kind']>().notNull(),
  name: text('name').notNull(),
  mimeType: text('mime_type').notNull(),
  size: integer('size').notNull(),
  bytes: bytea('bytes'),
  directShareId: uuid('direct_share_id').references(() => directChatShares.id, { onDelete: 'cascade' }),
  clientUploadId: uuid('client_upload_id'),
  objectKey: text('object_key'),
  thumbnailKey: text('thumbnail_key'),
  durationMs: integer('duration_ms'),
  waveform: integer('waveform').array(),
  caption: text('caption'),
  uploadStatus: text('upload_status').$type<'pending' | 'ready'>().notNull().default('ready'),
  expectedSize: integer('expected_size'),
  position: integer('position').notNull().default(0),
  createdAt: createdAt(),
}, table => [
  index('group_attachments_message_idx').on(table.messageId),
  index('chat_attachments_direct_idx').on(table.directShareId),
  unique('chat_attachments_client_key').on(table.ownerUserId, table.clientUploadId),
  index('chat_attachments_staged_idx').on(table.ownerUserId, table.createdAt).where(sql`${table.groupId} IS NULL AND ${table.directShareId} IS NULL`),
  index('chat_attachments_expiry_idx').on(table.createdAt).where(sql`${table.groupId} IS NULL AND ${table.directShareId} IS NULL`),
  check('group_attachments_size_check', sql`${table.size} > 0 AND ${table.size} <= 41943040`),
]);
