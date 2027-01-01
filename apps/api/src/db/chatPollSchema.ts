import { sql } from 'drizzle-orm';
import { check, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const chatPollVotes = pgTable('chat_poll_votes', {
  conversationType: text('conversation_type').$type<'direct' | 'group'>().notNull(),
  conversationId: text('conversation_id').notNull(),
  messageId: uuid('message_id').notNull(),
  voterProfileType: text('voter_profile_type').$type<'personal' | 'business'>().notNull(),
  voterProfileId: uuid('voter_profile_id').notNull(),
  choices: integer('choices').array().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [
  primaryKey({ name: 'chat_poll_votes_pkey', columns: [table.conversationType, table.conversationId, table.messageId, table.voterProfileType, table.voterProfileId] }),
  check('chat_poll_votes_conversation_type_check', sql`${table.conversationType} IN ('direct', 'group')`),
  check('chat_poll_votes_voter_profile_type_check', sql`${table.voterProfileType} IN ('personal', 'business')`),
  check('chat_poll_votes_choices_check', sql`cardinality(${table.choices}) BETWEEN 1 AND 10`),
]);

export const chatPollAddedOptions = pgTable('chat_poll_added_options', {
  conversationType: text('conversation_type').$type<'direct' | 'group'>().notNull(),
  conversationId: text('conversation_id').notNull(),
  messageId: uuid('message_id').notNull(),
  optionIndex: integer('option_index').notNull(),
  label: text('label').notNull(),
}, table => [
  primaryKey({ name: 'chat_poll_added_options_pkey', columns: [table.conversationType, table.conversationId, table.messageId, table.optionIndex] }),
  check('chat_poll_added_options_conversation_type_check', sql`${table.conversationType} IN ('direct', 'group')`),
  check('chat_poll_added_options_index_check', sql`${table.optionIndex} BETWEEN 2 AND 9`),
  check('chat_poll_added_options_label_check', sql`char_length(${table.label}) BETWEEN 1 AND 80 AND btrim(${table.label}) = ${table.label}`),
]);
