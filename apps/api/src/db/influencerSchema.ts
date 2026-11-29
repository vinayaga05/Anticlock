import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { contentPosts, mediaAssets, mobileUsers, products, providers } from './schema.js';

export const influencerProfiles = pgTable('influencer_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  mobileUserId: uuid('mobile_user_id').notNull().unique().references(() => mobileUsers.id),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  photoMediaId: uuid('photo_media_id').references(() => mediaAssets.id),
  bio: text('bio').notNull(),
  categories: jsonb('categories').$type<string[]>().notNull(),
  portfolioMediaId: uuid('portfolio_media_id').references(() => mediaAssets.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const influencerOffers = pgTable('influencer_offers', {
  id: uuid('id').primaryKey().defaultRandom(),
  sellerProviderId: uuid('seller_provider_id').notNull().references(() => providers.id),
  productId: uuid('product_id').notNull().references(() => products.id),
  commissionBps: integer('commission_bps').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  requirements: text('requirements').notNull(),
  status: text('status').$type<'active' | 'paused' | 'ended'>().notNull().default('active'),
  stateReason: text('state_reason'),
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  pausedByAdmin: boolean('paused_by_admin').notNull().default(false),
  expiredNoticeAt: timestamp('expired_notice_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const influencerCollaborations = pgTable('influencer_collaborations', {
  id: uuid('id').primaryKey().defaultRandom(),
  offerId: uuid('offer_id').notNull().references(() => influencerOffers.id),
  influencerProfileId: uuid('influencer_profile_id').notNull().references(() => influencerProfiles.id),
  status: text('status').$type<'applied' | 'invited' | 'approved' | 'declined'>().notNull(),
  reason: text('reason'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const influencerPromotions = pgTable('influencer_promotions', {
  id: uuid('id').primaryKey().defaultRandom(),
  collaborationId: uuid('collaboration_id').notNull().unique().references(() => influencerCollaborations.id),
  clipId: uuid('clip_id').unique().references(() => contentPosts.id),
  mediaId: uuid('media_id').references(() => mediaAssets.id),
  caption: text('caption').notNull(),
  status: text('status').$type<'draft' | 'submitted' | 'changes_requested' | 'approved' | 'published' | 'removed'>().notNull().default('draft'),
  reason: text('reason'),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  removedAt: timestamp('removed_at', { withTimezone: true }),
  removedByOwner: boolean('removed_by_owner').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const influencerReviews = pgTable('influencer_reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  collaborationId: uuid('collaboration_id').notNull().unique().references(() => influencerCollaborations.id),
  rating: integer('rating').notNull(),
  communication: integer('communication').notNull(),
  contentQuality: integer('content_quality').notNull(),
  reliability: integer('reliability').notNull(),
  body: text('body'),
  hiddenAt: timestamp('hidden_at', { withTimezone: true }),
  moderationReason: text('moderation_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const influencerDisputes = pgTable('influencer_disputes', {
  id: uuid('id').primaryKey().defaultRandom(),
  collaborationId: uuid('collaboration_id').notNull().unique().references(() => influencerCollaborations.id),
  openedByMobileUserId: uuid('opened_by_mobile_user_id').references(() => mobileUsers.id),
  reason: text('reason').notNull(),
  outcome: text('outcome').$type<'seller_caused' | 'influencer_at_fault' | 'resolved'>(),
  resolution: text('resolution'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const influencerMessages = pgTable('influencer_collaboration_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  collaborationId: uuid('collaboration_id').notNull().references(() => influencerCollaborations.id),
  senderRole: text('sender_role').$type<'seller' | 'influencer'>().notNull(),
  message: text('message').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
