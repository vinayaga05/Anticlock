import { date, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { mediaAssets, mobileUsers } from './schema.js';

export type InfluencerApplicationStatus =
  | 'pending'
  | 'changes_requested'
  | 'approved'
  | 'rejected'
  | 'suspended';
export type InfluencerIdentityDocument = 'passport' | 'driving_licence';
export type InfluencerApplicationEvent =
  | 'submitted'
  | 'identity_viewed'
  | 'evidence_expired'
  | 'approve'
  | 'request_changes'
  | 'reject'
  | 'suspend';

export const influencerApplications = pgTable('influencer_applications', {
  id: uuid('id').primaryKey().defaultRandom(),
  mobileUserId: uuid('mobile_user_id').notNull().unique().references(() => mobileUsers.id, { onDelete: 'cascade' }),
  status: text('status').$type<InfluencerApplicationStatus>().notNull().default('pending'),
  version: integer('version').notNull().default(1),
  legalName: text('legal_name').notNull(),
  dateOfBirth: date('date_of_birth'),
  photoMediaId: uuid('photo_media_id').references(() => mediaAssets.id, { onDelete: 'set null' }),
  email: text('email'),
  phone: text('phone').notNull(),
  documentType: text('document_type').$type<InfluencerIdentityDocument>().notNull(),
  consentVersion: text('consent_version').notNull(),
  reason: text('reason'),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  identityVerifiedAt: timestamp('identity_verified_at', { withTimezone: true }),
});

export const influencerApplicationEvidence = pgTable('influencer_application_evidence', {
  applicationId: uuid('application_id').primaryKey().references(() => influencerApplications.id, { onDelete: 'cascade' }),
  mimeType: text('mime_type').$type<'image/jpeg' | 'image/png'>().notNull(),
  ciphertext: text('ciphertext').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export const influencerApplicationEvents = pgTable('influencer_application_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  applicationId: uuid('application_id').notNull().references(() => influencerApplications.id, { onDelete: 'cascade' }),
  actorId: uuid('actor_id'),
  version: integer('version').notNull(),
  event: text('event').$type<InfluencerApplicationEvent>().notNull(),
  reason: text('reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
