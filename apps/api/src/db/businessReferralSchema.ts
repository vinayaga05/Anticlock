import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { auditLogs, mobileUsers } from './schema.js';

export const businessReferralEarnings = pgTable('business_referral_earnings', {
  id: uuid('id').defaultRandom().primaryKey(),
  businessId: uuid('business_id').notNull().unique(),
  businessName: text('business_name').notNull(),
  influencerId: uuid('influencer_id').references(() => mobileUsers.id, { onDelete: 'set null' }),
  approvalId: uuid('approval_id').notNull().references(() => auditLogs.id),
  amountPaise: integer('amount_paise').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const businessReferralEarningEvents = pgTable('business_referral_earning_events', {
  id: uuid('id').defaultRandom().primaryKey(),
  earningId: uuid('earning_id').notNull().references(() => businessReferralEarnings.id),
  kind: text('kind').$type<'payout' | 'reversal'>().notNull(),
  amountPaise: integer('amount_paise').notNull(),
  reference: text('reference').unique(),
  reason: text('reason'),
  auditId: uuid('audit_id').notNull().references(() => auditLogs.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
