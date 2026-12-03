import { integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { bookings, users } from '../db/schema.js';

export const bookingSettlements = pgTable('booking_settlements', {
  reference: text('reference').notNull(),
  type: text('type').$type<'payment' | 'refund' | 'chargeback' | 'failure'>().notNull(),
  bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'set null' }),
  amountPaise: integer('amount_paise').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  reason: text('reason').notNull(),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [primaryKey({ columns: [table.type, table.reference] })]);
