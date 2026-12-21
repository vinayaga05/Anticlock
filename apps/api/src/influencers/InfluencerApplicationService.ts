import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, lte } from 'drizzle-orm';
import { imageSize } from 'image-size';
import { db } from '../db/client.js';
import {
  influencerApplications as applications,
  influencerApplicationEvidence as evidence,
  influencerApplicationEvents as events,
  type InfluencerApplicationStatus,
  type InfluencerIdentityDocument,
} from '../db/influencerApplicationSchema.js';
import { influencerProfiles } from '../db/influencerSchema.js';
import { mobileUsers } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { notificationService } from '../notifications/NotificationService.js';
import { mediaService } from '../media/MediaService.js';

type Application = typeof applications.$inferSelect;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ReviewDecision = 'approve' | 'request_changes' | 'reject' | 'suspend';
type EvidenceType = typeof evidence.$inferSelect['mimeType'];
const decisionStatus = {
  approve: 'approved', request_changes: 'changes_requested', reject: 'rejected', suspend: 'suspended',
} as const;
const retentionMs = 30 * 24 * 60 * 60 * 1000;
export const maxInfluencerEvidenceBytes = 5 * 1024 * 1024;
const consentVersion = 'redacted-alt-id-v1';
const expiredReason = 'The document expired before review. Submit a new redacted document to continue.';

function identityKey(): Buffer | null {
  const encoded = process.env.INFLUENCER_IDENTITY_ENCRYPTION_KEY?.trim();
  if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return null;
  const key = Buffer.from(encoded, 'base64');
  return key.length === 32 ? key : null;
}

function requiredKey() {
  const key = identityKey();
  if (!key) throw new ApiError(503, 'identity_upload_unavailable', 'Identity verification is currently unavailable.');
  return key;
}

function seal(bytes: Buffer, key: Buffer, id: string, version: number, mimeType: EvidenceType) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(`knock-influencer:${id}:${version}:${mimeType}`));
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return [nonce, cipher.getAuthTag(), encrypted].map(value => value.toString('base64url')).join('.');
}

function unseal(ciphertext: string, key: Buffer, id: string, version: number, mimeType: EvidenceType) {
  const [nonce, tag, bytes] = ciphertext.split('.').map(value => Buffer.from(value, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(`knock-influencer:${id}:${version}:${mimeType}`));
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(bytes), cipher.final()]);
}

function evidenceType(bytes: Buffer): EvidenceType {
  try {
    const { type, width, height } = imageSize(bytes);
    const mimeType = type === 'jpg' ? 'image/jpeg' : type === 'png' ? 'image/png' : null;
    if (mimeType && width && height && width * height <= 24_000_000) return mimeType;
  } catch {
    // The file does not have a readable image header.
  }
  throw new ApiError(400, 'invalid_identity_evidence', 'Choose a redacted JPEG or PNG image no larger than 24 megapixels.');
}

async function applicationView(application: Application, location: string | null) {
  return {
    id: application.id,
    version: application.version,
    status: application.status,
    legalName: application.legalName,
    dateOfBirth: application.dateOfBirth,
    photoMediaId: application.photoMediaId,
    photoUrl: application.photoMediaId ? await mediaService.getPublicContentDeliveryUrl(application.photoMediaId, 'image') : null,
    email: application.email,
    phone: application.phone,
    location,
    documentType: application.documentType,
    reason: application.reason,
    submittedAt: application.submittedAt.toISOString(),
    decidedAt: application.decidedAt?.toISOString() ?? null,
    identityVerifiedAt: application.identityVerifiedAt?.toISOString() ?? null,
  };
}

export async function getInfluencerApplication(mobileUserId: string) {
  const [row] = await db.select({ application: applications, location: mobileUsers.location }).from(applications)
    .innerJoin(mobileUsers, eq(mobileUsers.id, applications.mobileUserId))
    .where(eq(applications.mobileUserId, mobileUserId));
  return { application: row ? await applicationView(row.application, row.location) : null, evidenceUploadAvailable: Boolean(identityKey()) };
}

export async function submitInfluencerApplication(
  mobileUserId: string,
  input: { documentType: InfluencerIdentityDocument; location?: string; dateOfBirth?: string; photoMediaId?: string },
  file: File,
) {
  const key = requiredKey();
  if (input.photoMediaId) {
    const { assets } = await mediaService.requireMobileContentAssets(mobileUserId, [input.photoMediaId], null, 'public');
    if (assets[0]?.kind !== 'image') throw new ApiError(400, 'invalid_photo', 'Choose a ready photo upload.');
  }
  if (file.size < 1 || file.size > maxInfluencerEvidenceBytes) {
    throw new ApiError(400, 'invalid_identity_evidence', 'Choose a redacted JPEG or PNG up to 5 MB.');
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const mimeType = evidenceType(bytes);
  const saved = await db.transaction(async tx => {
    const [account] = await tx.select({
      id: mobileUsers.id, displayName: mobileUsers.displayName, phone: mobileUsers.phone, location: mobileUsers.location,
    }).from(mobileUsers)
      .where(and(eq(mobileUsers.id, mobileUserId), eq(mobileUsers.isActive, true))).for('update');
    if (!account) throw new ApiError(403, 'forbidden', 'An active mobile account is required.');
    const location = (input.location ?? account.location)?.trim();
    if (!location || location.length > 80) {
      throw new ApiError(400, 'location_required', 'Enter your city or location (up to 80 characters).');
    }
    const [existing] = await tx.select().from(applications).where(eq(applications.mobileUserId, mobileUserId)).for('update');
    if (existing && existing.status !== 'changes_requested') {
      throw new ApiError(409, 'application_already_submitted', 'This application is already submitted.');
    }
    const id = existing?.id ?? randomUUID();
    const version = (existing?.version ?? 0) + 1;
    const now = new Date();
    const values = {
      documentType: input.documentType, legalName: account.displayName, email: null, phone: account.phone,
      dateOfBirth: input.dateOfBirth ?? existing?.dateOfBirth ?? null,
      photoMediaId: input.photoMediaId ?? existing?.photoMediaId ?? null,
      version, status: 'pending' as const, reason: null, consentVersion, submittedAt: now,
      identityVerifiedAt: null, decidedAt: null,
    };
    const [application] = existing
      ? await tx.update(applications).set(values).where(eq(applications.id, id)).returning()
      : await tx.insert(applications).values({ id, mobileUserId, ...values }).returning();
    await tx.insert(evidence).values({ applicationId: id, mimeType, ciphertext: seal(bytes, key, id, version, mimeType),
      expiresAt: new Date(now.getTime() + retentionMs) });
    await tx.insert(events).values({ applicationId: id, actorId: mobileUserId, version, event: 'submitted' });
    await tx.update(mobileUsers).set({ location, updatedAt: now }).where(eq(mobileUsers.id, mobileUserId));
    return { application, location };
  });
  return { application: await applicationView(saved.application, saved.location), evidenceUploadAvailable: true };
}

export async function requireApprovedInfluencerApplication(mobileUserId: string, executor: typeof db | Transaction = db) {
  const query = executor.select({ applicationId: applications.id }).from(applications)
    .innerJoin(mobileUsers, and(eq(mobileUsers.id, applications.mobileUserId), eq(mobileUsers.isActive, true)))
    .where(and(eq(applications.mobileUserId, mobileUserId), eq(applications.status, 'approved'))).limit(1);
  const [approved] = await (executor === db ? query : query.for('share'));
  if (!approved) throw new ApiError(403, 'influencer_approval_required', 'An approved Influencer application is required.');
  return approved;
}

export async function requireApprovedInfluencer(mobileUserId: string, executor: typeof db | Transaction = db) {
  await requireApprovedInfluencerApplication(mobileUserId, executor);
  const [profile] = await executor.select().from(influencerProfiles).where(eq(influencerProfiles.mobileUserId, mobileUserId));
  if (!profile) throw new ApiError(403, 'influencer_profile_required', 'Finish setting up your Influencer profile first.');
  return profile;
}

export async function listInfluencerApplications(status: InfluencerApplicationStatus, page: number) {
  const rows = await db.select({
    application: applications,
    evidenceExpiresAt: evidence.expiresAt,
    activeAccount: mobileUsers.isActive,
    location: mobileUsers.location,
  }).from(applications)
    .innerJoin(mobileUsers, eq(mobileUsers.id, applications.mobileUserId))
    .leftJoin(evidence, eq(evidence.applicationId, applications.id))
    .where(eq(applications.status, status))
    .orderBy(...(status === 'pending' ? [asc(applications.submittedAt), asc(applications.id)] : [desc(applications.decidedAt), desc(applications.id)]))
    .limit(26).offset(page * 25);
  return {
    applications: await Promise.all(rows.slice(0, 25).map(async ({ application, evidenceExpiresAt, activeAccount, location }) => ({
      ...await applicationView(application, location), evidenceExpiresAt: evidenceExpiresAt?.toISOString() ?? null, activeAccount,
    }))),
    hasNextPage: rows.length > 25,
  };
}

export async function influencerApplicationHistory(id: string) {
  const history = await db.select({
    id: events.id, version: events.version, event: events.event, actorId: events.actorId,
    reason: events.reason, createdAt: events.createdAt,
  }).from(events).where(eq(events.applicationId, id))
    .orderBy(desc(events.createdAt), desc(events.id)).limit(100);
  return { history: history.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })) };
}

async function lockedApplication(tx: Transaction, id: string, version: number) {
  const [application] = await tx.select().from(applications).where(eq(applications.id, id)).for('update');
  if (!application) throw new ApiError(404, 'application_not_found', 'Influencer application not found.');
  if (application.version !== version) throw new ApiError(409, 'application_changed', 'The application changed. Refresh the queue.');
  return application;
}

const evidenceUnavailable = () => new ApiError(410, 'evidence_unavailable', 'This identity document is no longer available.');

export async function viewInfluencerApplicationEvidence(id: string, version: number, actorId: string) {
  const key = requiredKey();
  return db.transaction(async tx => {
    const application = await lockedApplication(tx, id, version);
    if (application.status !== 'pending') throw evidenceUnavailable();
    const [document] = await tx.select().from(evidence)
      .where(and(eq(evidence.applicationId, id), gt(evidence.expiresAt, new Date())));
    if (!document) throw evidenceUnavailable();
    const bytes = unseal(document.ciphertext, key, id, version, document.mimeType);
    await tx.insert(events).values({ applicationId: id, actorId, version, event: 'identity_viewed' });
    return { bytes: new Uint8Array(bytes), mimeType: document.mimeType };
  });
}

const applicationNotice: Record<Exclude<InfluencerApplicationStatus, 'pending'>, string> = {
  approved: 'Your Influencer application was approved',
  changes_requested: 'Your Influencer application needs changes',
  rejected: 'Your Influencer application was reviewed',
  suspended: 'Your Influencer access was suspended',
};

async function notifyApplication(application: Pick<Application, 'id' | 'status' | 'version' | 'mobileUserId'>) {
  if (application.status === 'pending') return;
  await notificationService.notifyUser(application.mobileUserId, {
    type: 'system', title: applicationNotice[application.status], body: 'Open account settings to see the latest status.',
    idempotencyKey: `influencer-application:${application.id}:${application.version}:${application.status}`,
    data: { feature: 'influencer-application' },
  }).catch(() => console.error('[influencer-application] Could not send the application status notification.'));
}

export async function reviewInfluencerApplication(
  id: string,
  actorId: string,
  input: { version: number; decision: ReviewDecision; reason: string },
) {
  const { version, decision, reason } = input;
  const saved = await db.transaction(async tx => {
    const application = await lockedApplication(tx, id, version);
    if (application.status !== (decision === 'suspend' ? 'approved' : 'pending')) {
      throw new ApiError(409, 'invalid_application_status', 'This application can no longer take that decision.');
    }
    const now = new Date();
    if (decision === 'approve') {
      const [account] = await tx.select({ active: mobileUsers.isActive }).from(mobileUsers)
        .where(eq(mobileUsers.id, application.mobileUserId));
      if (!account?.active) throw new ApiError(409, 'applicant_inactive', 'The applicant’s account is inactive.');
    }
    const [updated] = await tx.update(applications).set({
      status: decisionStatus[decision], reason, decidedAt: now,
      identityVerifiedAt: decision === 'approve' ? now : application.identityVerifiedAt,
    }).where(eq(applications.id, id)).returning();
    await tx.insert(events).values({ applicationId: id, actorId, version, event: decision, reason });
    await tx.delete(evidence).where(eq(evidence.applicationId, id));
    return updated;
  });
  await notifyApplication(saved);
  const [account] = await db.select({ location: mobileUsers.location }).from(mobileUsers)
    .where(eq(mobileUsers.id, saved.mobileUserId));
  return { application: await applicationView(saved, account?.location ?? null) };
}

export async function expireInfluencerApplicationEvidence(now = new Date()) {
  const expired = await db.transaction(async tx => {
    const expired = await tx.select({
      id: applications.id, version: applications.version, mobileUserId: applications.mobileUserId,
    }).from(applications)
      .innerJoin(evidence, eq(evidence.applicationId, applications.id))
      .where(and(eq(applications.status, 'pending'), lte(evidence.expiresAt, now)))
      .orderBy(asc(evidence.expiresAt)).limit(100).for('update', { of: applications, skipLocked: true });
    for (const application of expired) {
      await tx.update(applications).set({ status: 'changes_requested', reason: expiredReason, decidedAt: now })
        .where(eq(applications.id, application.id));
      await tx.insert(events).values({
        applicationId: application.id, version: application.version, event: 'evidence_expired', reason: expiredReason,
      });
      await tx.delete(evidence).where(eq(evidence.applicationId, application.id));
    }
    return expired;
  });
  await Promise.all(expired.map(application => notifyApplication({ ...application, status: 'changes_requested' })));
}
