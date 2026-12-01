import { index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { ChatLiveLocationPoint, ChatLiveLocationScope, GroupProfileRef } from '@anticlock/contracts';

type LocationRecipient = GroupProfileRef & { membershipId?: string };

export const chatLiveLocations = pgTable('chat_live_locations', {
  id: uuid('id').defaultRandom().primaryKey(),
  senderUserId: uuid('sender_user_id').notNull(),
  senderProfile: jsonb('sender_profile').$type<GroupProfileRef>().notNull(),
  scope: jsonb('scope').$type<ChatLiveLocationScope>().notNull(),
  scopeType: text('scope_type').$type<'direct' | 'group'>(),
  conversationId: text('conversation_id'),
  messageId: text('message_id'),
  durationMinutes: integer('duration_minutes').notNull(),
  audience: jsonb('audience').$type<LocationRecipient[]>(),
  senderMembershipId: uuid('sender_membership_id'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  point: jsonb('point').$type<ChatLiveLocationPoint>(),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
  writerHash: text('writer_hash'),
  writerSessionId: uuid('writer_session_id'),
}, table => [
  index('chat_live_locations_expiry_idx').on(table.expiresAt),
  index('chat_live_locations_conversation_idx').on(table.scopeType, table.conversationId),
  index('chat_live_locations_sender_idx').on(table.senderUserId),
]);
