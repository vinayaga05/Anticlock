import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { mobileUsers } from './schema.js';

export interface ReferralOffer {
  referrerRewardPaise: number;
  newUserRewardPaise: number;
  qualificationDays: number;
  creditExpiryDays: number;
  minimumPaidPaise: number;
  eligibleCategoryIds: string[];
  refundHoldHours: number;
  startsAt: string;
  endsAt: string | null;
}

export type ClaimStatus = 'waiting_for_booking' | 'processing' | 'rewarded' | 'expired' | 'ineligible';
export type LedgerKind = 'grant' | 'redemption' | 'expiration' | 'adjustment' | 'restoration';

const time = (name: string) => timestamp(name, { withTimezone: true });
const user = (name: string) => uuid(name).references(() => mobileUsers.id, { onDelete: 'set null' });

export const referralCampaigns = pgTable('knock_referral_campaigns', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  paused: boolean('paused').notNull().default(true),
  referrerRewardPaise: integer('referrer_reward_paise').notNull(),
  newUserRewardPaise: integer('new_user_reward_paise').notNull(),
  qualificationDays: integer('qualification_days').notNull(),
  creditExpiryDays: integer('credit_expiry_days').notNull(),
  minimumPaidPaise: integer('minimum_paid_paise').notNull(),
  eligibleCategoryIds: text('eligible_category_ids').array().notNull(),
  refundHoldHours: integer('refund_hold_hours').notNull(),
  perUserCap: integer('per_user_cap').notNull(),
  budgetPaise: integer('budget_paise').notNull(),
  reservedPaise: integer('reserved_paise').notNull().default(0),
  issuedPaise: integer('issued_paise').notNull().default(0),
  startsAt: time('starts_at').notNull(),
  endsAt: time('ends_at'),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

export const referralCodes = pgTable('knock_referral_codes', {
  code: text('code').primaryKey(),
  campaignId: uuid('campaign_id').notNull().references(() => referralCampaigns.id),
  ownerId: user('owner_id'),
  createdAt: time('created_at').notNull().defaultNow(),
});

export const referralClaims = pgTable('knock_referral_claims', {
  id: uuid('id').defaultRandom().primaryKey(),
  campaignId: uuid('campaign_id').notNull().references(() => referralCampaigns.id),
  code: text('code').notNull().references(() => referralCodes.code),
  referrerId: user('referrer_id'),
  newUserId: user('new_user_id').unique(),
  terms: jsonb('terms').$type<ReferralOffer>().notNull(),
  status: text('status').$type<ClaimStatus>().notNull(),
  reason: text('reason'),
  bookingId: uuid('booking_id').unique(),
  qualifiesBy: time('qualifies_by').notNull(),
  availableAt: time('available_at'),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

export const referralBookingFacts = pgTable('knock_referral_booking_facts', {
  bookingId: uuid('booking_id').primaryKey(),
  claimId: uuid('claim_id').notNull().references(() => referralClaims.id),
  qualificationAt: time('qualification_at'),
  netPaidPaise: integer('net_paid_paise').notNull(),
  maxPaidPaise: integer('max_paid_paise').notNull(),
  everQualified: boolean('ever_qualified').notNull(),
  reason: text('reason'),
});

export const referralCreditLots = pgTable('knock_credit_lots', {
  id: uuid('id').defaultRandom().primaryKey(),
  claimId: uuid('claim_id').notNull().references(() => referralClaims.id),
  beneficiary: text('beneficiary').$type<'referrer' | 'new_user'>().notNull(),
  userId: user('user_id'),
  amountPaise: integer('amount_paise').notNull(),
  remainingPaise: integer('remaining_paise').notNull(),
  issuedAt: time('issued_at').notNull(),
  expiresAt: time('expires_at').notNull(),
  revokedAt: time('revoked_at'),
  notificationSentAt: time('notification_sent_at'),
});

export const referralCreditReservations = pgTable('knock_credit_reservations', {
  bookingId: uuid('booking_id').primaryKey(),
  userId: user('user_id'),
  amountPaise: integer('amount_paise').notNull(),
  bookingAmountPaise: integer('booking_amount_paise').notNull(),
  status: text('status').$type<'reserved' | 'spent' | 'released'>().notNull(),
  expiresAt: time('expires_at').notNull(),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

export const referralCreditAllocations = pgTable('knock_credit_allocations', {
  reservationBookingId: uuid('reservation_booking_id').notNull().references(() => referralCreditReservations.bookingId),
  lotId: uuid('lot_id').notNull().references(() => referralCreditLots.id),
  amountPaise: integer('amount_paise').notNull(),
  restoredPaise: integer('restored_paise').notNull().default(0),
});

export const referralCreditLedger = pgTable('knock_credit_ledger', {
  id: uuid('id').defaultRandom().primaryKey(),
  lotId: uuid('lot_id').notNull().references(() => referralCreditLots.id),
  bookingId: uuid('booking_id'),
  eventKey: text('event_key').notNull().unique(),
  kind: text('kind').$type<LedgerKind>().notNull(),
  amountPaise: integer('amount_paise').notNull(),
  reason: text('reason'),
  createdAt: time('created_at').notNull().defaultNow(),
});

export const referralAudit = pgTable('knock_referral_audit', {
  id: uuid('id').defaultRandom().primaryKey(),
  claimId: uuid('claim_id').notNull().references(() => referralClaims.id),
  actorId: uuid('actor_id'),
  type: text('type').notNull(),
  reason: text('reason'),
  createdAt: time('created_at').notNull().defaultNow(),
});

export const referralAnalytics = pgTable('knock_referral_analytics', {
  id: uuid('id').defaultRandom().primaryKey(),
  campaignId: uuid('campaign_id').notNull().references(() => referralCampaigns.id),
  type: text('type').$type<'share' | 'open'>().notNull(),
  channel: text('channel'),
  createdAt: time('created_at').notNull().defaultNow(),
});
