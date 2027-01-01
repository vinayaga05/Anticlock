import { isBusinessRegistrationField } from '@anticlock/contracts/provider-registration';
import { and, desc, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { isDeepStrictEqual } from 'node:util';
import {
  allowedReviewActions,
  SaveShopApplicationDraftRequestSchema,
  ShopApplicationDraftSchema,
  matchesPilotServiceTerms,
  normalizeProviderApplicationStatus,
  pilotServiceAction,
  ProviderApplicationReviewActionSchema,
  type CreateProviderApplicationRequest,
  type ProviderApplicationAdminDetail,
  type ProviderApplicationDetail,
  type ProviderApplicationReviewRequest,
  type ProviderApplicationStatus,
  type ProviderApplicationSummary,
  type ProviderCategoryLabel,
  type ProviderKycUploadRequest,
  type ProviderMediaPreview,
  type SetProviderApplicationServicesRequest,
  type ShopApplicationDraft,
  type UpdateProviderApplicationRequest,
} from '@anticlock/contracts';
import { db } from '../db/client.js';
import {
  auditLogs,
  mediaAssets,
  mediaUsages,
  mobileUserRoles,
  mobileUsers,
  productCategories,
  providerApplicationDocuments,
  providerApplicationServices,
  providerApplications,
  providerMemberships,
  providerServiceOfferings,
  providers,
  serviceCategories,
  serviceTrees,
  users,
} from '../db/schema.js';
import type { AuthClaims } from '../lib/auth.js';
import { mediaService } from '../media/MediaService.js';
import { notificationService } from '../notifications/NotificationService.js';
import {
  decryptAadhaar,
  encryptAadhaar,
  maskAadhaar,
  normalizeAadhaar,
} from './kycEncryption.js';
import {
  categoryAllowsProviderKind,
  mapSchemaRow,
  pinPilotServiceWorkflow,
  resolveFormSchema,
} from './FormSchemaService.js';
import { computeApplicationReadiness, pilotOfferingTerms } from './applicationReadiness.js';
import { ensureProviderIntroClip } from '../content/ContentPublishingService.js';
import { requireApprovedInfluencerApplication } from '../influencers/InfluencerApplicationService.js';
import { requiresProfessionalVerification } from './referredListingAccess.js';
import { checkouts } from '../payments/paymentSchema.js';
import { businessReferralEarnings } from '../db/businessReferralSchema.js';
import {
  assertReferralDraftEditable, hasReferralDraftProgress, findBusinessDuplicates, hideBusinessListing, isPublicationOwnerActive, loadReferralReviewSnapshot, lockListingDecisions,
  notifyBusinessReferral, publicationBlockers, paymentStatus, summarizePublication,
} from './businessPublication.js';

type ApplicationRow = typeof providerApplications.$inferSelect;
type ApplicationTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ApplicationReader = typeof db | ApplicationTransaction;

const PHOTO_DOCUMENT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const editableStatuses = new Set<string>([
  'draft',
  'changes_requested',
  'more_info_requested', // rolling-upgrade compatibility
]);
const submittableStatuses = new Set(editableStatuses);
/** Guards against unbounded draft creation by one account. */
const MAX_OPEN_DRAFTS = 10;
const AADHAAR_KEY = 'identity.aadhaarNumber';
const REVIEW_AUDIT_ACTIONS = ProviderApplicationReviewActionSchema.options.map(
  action => `provider_application.${action}`,
);

function appError(message: string, code: string, status: 400 | 403 | 404 | 409, details?: unknown) {
  return Object.assign(new Error(message), { code, status, ...(details ? { details } : {}) });
}

function requireWorkflowRevision(row: ApplicationRow, revision?: string) {
  if ((row.workflowSnapshot?.revision ?? undefined) !== revision) {
    throw appError('The service setup changed. Refresh the application before continuing.', 'stale_service_workflow', 409);
  }
}

function normalizeBusinessDetails(value: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isBusinessRegistrationField(path) && (item === null || (typeof item === 'string' && !item.trim()))) return [key, null];
    return [key, item && typeof item === 'object' && !Array.isArray(item) ? normalizeBusinessDetails(item as Record<string, unknown>, path) : item];
  }));
}
export function withoutPrivateBusinessDetails(value: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return !isBusinessRegistrationField(path) && path !== 'identity' && !path.startsWith('identity.');
  })
    .map(([key, item]) => [key, item && typeof item === 'object' && !Array.isArray(item) ? withoutPrivateBusinessDetails(item as Record<string, unknown>, prefix ? `${prefix}.${key}` : key) : item]));
}

function businessNameOf(row: ApplicationRow) {
  const commonPayload = (row.commonPayload ?? {}) as Record<string, unknown>;
  const basic = (commonPayload.basic ?? {}) as Record<string, unknown>;
  return typeof basic.providerName === 'string' && basic.providerName.trim()
    ? basic.providerName.trim()
    : 'New business';
}

function toSummary(
  row: ApplicationRow,
  categoryIds: string[],
  categories?: ProviderCategoryLabel[],
): ProviderApplicationSummary {
  return {
    id: row.id,
    businessName: businessNameOf(row),
    businessType: row.businessType,
    revision: row.revision,
    providerKind: 'business',
    status: normalizeProviderApplicationStatus(row.status),
    categoryIds,
    ...(categories ? { categories } : {}),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    infoRequestMessage: row.infoRequestMessage ?? null,
    reviewNotes: row.reviewNotes ?? null,
    providerId: row.providerId ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...summarizePublication(row),
  };
}

async function getCategoryIds(applicationId: string, dbReader: ApplicationReader = db) {
  const rows = await dbReader
    .select()
    .from(providerApplicationServices)
    .where(eq(providerApplicationServices.applicationId, applicationId));
  return rows.map(r => r.categoryId);
}

async function getCategoryLabels(categoryIds: string[]): Promise<ProviderCategoryLabel[]> {
  if (!categoryIds.length) return [];
  const rows = await db
    .select({ id: serviceCategories.id, name: serviceCategories.name, treeId: serviceCategories.treeId })
    .from(serviceCategories)
    .where(inArray(serviceCategories.id, categoryIds));
  const byId = new Map(rows.map(r => [r.id, r]));
  return categoryIds.map(id => {
    const row = byId.get(id);
    return row ? { id, name: row.name, treeId: row.treeId } : { id, name: id };
  });
}

async function getDocuments(applicationId: string, applicantId: string, dbReader: ApplicationReader = db) {
  const rows = await dbReader
    .select({
      fieldKey: providerApplicationDocuments.fieldKey,
      mediaId: providerApplicationDocuments.mediaAssetId,
      createdAt: providerApplicationDocuments.createdAt,
      originalFilename: mediaAssets.originalFilename,
    })
    .from(providerApplicationDocuments)
    .innerJoin(
      mediaAssets,
      eq(providerApplicationDocuments.mediaAssetId, mediaAssets.id),
    )
    .where(and(eq(providerApplicationDocuments.applicationId, applicationId), or(isNull(providerApplicationDocuments.applicantId), eq(providerApplicationDocuments.applicantId, applicantId))));

  return rows.map(r => ({
    fieldKey: r.fieldKey,
    mediaId: r.mediaId,
    label: r.originalFilename ?? undefined,
    uploadedAt: r.createdAt.toISOString(),
  }));
}

async function getAadhaarMasked(applicationId: string, applicantId: string, dbReader: ApplicationReader = db) {
  const [row] = await dbReader
    .select()
    .from(providerApplicationDocuments)
    .where(
      and(
        eq(providerApplicationDocuments.applicationId, applicationId),
        eq(providerApplicationDocuments.fieldKey, AADHAAR_KEY),
        or(isNull(providerApplicationDocuments.applicantId), eq(providerApplicationDocuments.applicantId, applicantId)),
      ),
    )
    .limit(1);
  if (!row?.aadhaarEncrypted) return null;
  try {
    return maskAadhaar(decryptAadhaar(row.aadhaarEncrypted));
  } catch {
    return null;
  }
}

function profileMediaIds(commonPayload: Record<string, unknown>) {
  const profile = (commonPayload.profile ?? {}) as Record<string, unknown>;
  const images = [
    ...(typeof profile.logoMediaId === 'string' ? [profile.logoMediaId] : []),
    ...(Array.isArray(profile.coverMediaIds)
      ? profile.coverMediaIds.filter((v): v is string => typeof v === 'string')
      : []),
  ];
  const videos =
    typeof profile.introVideoMediaId === 'string' ? [profile.introVideoMediaId] : [];
  return { images, videos };
}

function shopProfile({ identity, location }: ShopApplicationDraft) {
  return {
    basic: {
      providerName: identity.name, contactPerson: identity.contactPerson, mobile: identity.mobile, email: identity.email,
    },
    profile: { description: identity.description },
    location: {
      address: location.address, city: location.city, area: location.area, pincode: location.pincode,
      latitude: location.latitude, longitude: location.longitude, pinConfirmed: location.pinConfirmed,
    },
    availability: { workingDays: location.workingDays, openingTime: location.openingTime, closingTime: location.closingTime },
  };
}

async function buildReadiness(row: ApplicationRow, categoryIds: string[], dbReader: ApplicationReader = db) {
  if (row.businessType === 'ECOMMERCE_SELLER') {
    const { identity, location } = ShopApplicationDraftSchema.parse(row.shopDraft ?? {});
    const [category] = identity.categoryId ? await dbReader.select({ id: productCategories.id }).from(productCategories)
      .where(and(eq(productCategories.id, identity.categoryId), eq(productCategories.status, 'published'))) : [];
    const checks = [
      ['name', 'Enter the shop name.', identity.name],
      ['contactPerson', 'Enter the contact person.', identity.contactPerson],
      ['mobile', 'Enter a valid contact number.', /^\+?[\d ()-]{7,20}$/.test(identity.mobile) && identity.mobile.replace(/\D/g, '').length >= 7],
      ['categoryId', 'Choose a published shop category.', category],
      ['pinConfirmed', 'Confirm the shop address and map pin.', location.pinConfirmed && location.city],
      ['fulfilment', 'Choose a fulfilment method.', location.fulfilment.length],
    ] as const;
    const missing = checks.filter(([, , present]) => !present).map(([key, message]) => ({
      key, message, label: message, sectionId: 'shop', reason: 'required' as const,
    }));
    return { complete: !missing.length, requiredCount: checks.length, completedCount: checks.length - missing.length, missing };
  }
  const docs = await getDocuments(row.id, row.mobileUserId, dbReader);
  const hasAadhaar = Boolean(await getAadhaarMasked(row.id, row.mobileUserId, dbReader));
  if (!categoryIds.length) {
    return computeApplicationReadiness({
      schema: { sections: [], fields: [], categoryIds: [] },
      commonPayload: (row.commonPayload ?? {}) as Record<string, unknown>,
      dynamicPayload: (row.dynamicPayload ?? {}) as Record<string, unknown>,
      categoryIds,
      documentFieldKeys: docs.map(d => d.fieldKey),
      hasAadhaar,
    });
  }
  const schema = row.workflowSnapshot?.schema ?? await resolveFormSchema(
    'business',
    categoryIds,
    dbReader,
  );
  return computeApplicationReadiness({
    schema,
    commonPayload: (row.commonPayload ?? {}) as Record<string, unknown>,
    dynamicPayload: (row.dynamicPayload ?? {}) as Record<string, unknown>,
    categoryIds,
    documentFieldKeys: docs.map(d => d.fieldKey),
    hasAadhaar,
    workflow: row.workflowSnapshot,
    referredBusiness: row.submissionSource === 'influencer' &&
      (row.ownerInviteState !== 'accepted' || !categoryIds.some(requiresProfessionalVerification)),
  });
}

const NOTIFICATION_COPY: Partial<
  Record<ProviderApplicationStatus, (name: string, row: ApplicationRow) => { title: string; body: string }>
> = {
  changes_requested: (name, row) => ({
    title: 'More information needed',
    body: row.infoRequestMessage
      ? `${name}: ${row.infoRequestMessage}`
      : `We need a few more details to approve ${name}.`,
  }),
  rejected: (name, row) => ({
    title: 'Application not approved',
    body: row.reviewNotes
      ? `${name}: ${row.reviewNotes}`
      : `${name} was not approved. You can update it and resubmit.`,
  }),
  approved: name => ({
    title: `${name} is approved`,
    body: `${name} is now live on Knock. Customers can find and book you.`,
  }),
};

export class ProviderApplicationService {
  /** Every business application the user owns, including drafts. */
  async getMyApplications(mobileUserId: string): Promise<ProviderApplicationSummary[]> {
    const rows = await db
      .select()
      .from(providerApplications)
      .where(and(eq(providerApplications.mobileUserId, mobileUserId), sql`(${providerApplications.ownerInviteState} = 'accepted' OR ${providerApplications.submissionSource} = 'direct')`))
      .orderBy(desc(providerApplications.updatedAt));

    const services = rows.length
      ? await db
          .select()
          .from(providerApplicationServices)
          .where(inArray(providerApplicationServices.applicationId, rows.map(r => r.id)))
      : [];
    const labels = await getCategoryLabels([...new Set(services.map(s => s.categoryId))]);
    const labelById = new Map(labels.map(l => [l.id, l]));
    return rows.map(row => {
      const ids = services.filter(s => s.applicationId === row.id).map(s => s.categoryId);
      return toSummary(row, ids, ids.map(id => labelById.get(id) ?? { id, name: id }));
    });
  }

  async getMyApplication(mobileUserId: string): Promise<ProviderApplicationDetail | null> {
    const [row] = await db
      .select()
      .from(providerApplications)
      .where(
        and(
          eq(providerApplications.mobileUserId, mobileUserId),
          ne(providerApplications.status, 'rejected'),
          sql`(${providerApplications.ownerInviteState} = 'accepted' OR ${providerApplications.submissionSource} = 'direct')`,
        ),
      )
      .orderBy(desc(providerApplications.updatedAt))
      .limit(1);

    if (!row) return null;
    return this.toDetail(row);
  }

  async getApplication(
    mobileUserId: string,
    applicationId: string,
  ): Promise<ProviderApplicationDetail> {
    const row = await this.requireOwnedApplication(mobileUserId, applicationId);
    return this.toDetail(row);
  }

  private async toDetail(row: ApplicationRow): Promise<ProviderApplicationDetail> {
    const categoryIds = row.workflowSnapshot ? [row.workflowSnapshot.categoryId] : await getCategoryIds(row.id);
    const savedDocuments = await getDocuments(row.id, row.mobileUserId);
    const documents = row.workflowSnapshot ? savedDocuments.filter(doc =>
      doc.fieldKey === AADHAAR_KEY || row.workflowSnapshot?.schema.fields.some(field =>
        field.type === 'document' && field.key === doc.fieldKey,
      ),
    ) : savedDocuments;
    const commonPayload = (row.commonPayload ?? {}) as Record<string, unknown>;
    let readiness: ProviderApplicationDetail['readiness'];
    try {
      readiness = await buildReadiness(row, categoryIds);
    } catch {
      readiness = undefined;
    }
    return {
      ...toSummary(row, categoryIds, await getCategoryLabels(categoryIds)),
      shopDraft: row.shopDraft ?? null,
      commonPayload: commonPayload as ProviderApplicationDetail['commonPayload'],
      dynamicPayload: (row.dynamicPayload ?? {}) as Record<string, unknown>,
      ...(row.workflowSnapshot ? { workflow: row.workflowSnapshot } : {}),
      documents,
      aadhaarMasked: await getAadhaarMasked(row.id, row.mobileUserId),
      readiness,
      mediaPreviews: await this.mediaPreviews(commonPayload, documents),
    };
  }

  private async mediaPreviews(
    commonPayload: Record<string, unknown>,
    documents: Awaited<ReturnType<typeof getDocuments>>,
  ): Promise<ProviderMediaPreview[]> {
    const { images, videos } = profileMediaIds(commonPayload);
    const out: ProviderMediaPreview[] = [];
    for (const mediaId of [...images, ...videos]) {
      const summary = await mediaService.getAssetSummary(mediaId);
      if (!summary) continue;
      out.push({
        mediaId,
        kind: summary.kind === 'video' ? 'video' : 'image',
        filename: summary.originalFilename,
        url: await mediaService.getPublicMediaUrl(mediaId),
      });
    }
    for (const doc of documents) {
      if (doc.fieldKey === AADHAAR_KEY) continue;
      out.push({ mediaId: doc.mediaId, kind: 'document', filename: doc.label ?? null, url: null });
    }
    return out;
  }

  /**
   * Starts a NEW business application. Existing drafts are never removed:
   * a user can keep several unfinished businesses and resume any of them.
   */
  async createApplication(
    mobileUserId: string,
    body: CreateProviderApplicationRequest,
  ) {
    const row = await db.transaction(async tx => {
      const referred = body.source === 'influencer';
      if (referred) await requireApprovedInfluencerApplication(mobileUserId, tx);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${mobileUserId}, 0))`);
      const businessType = body.businessType ?? 'SERVICE_PROVIDER';
      if (referred && businessType === 'ECOMMERCE_SELLER') {
        throw appError('Shop referrals are not available yet. Start a shop as its owner.', 'unsupported_business_type', 409);
      }
      if (body.resumeExisting) {
        const [existing] = await tx.select().from(providerApplications).where(and(
          eq(providerApplications.mobileUserId, mobileUserId),
          eq(providerApplications.businessType, businessType),
          eq(providerApplications.submissionSource, referred ? 'influencer' : 'direct'),
          inArray(providerApplications.status, ['draft', 'changes_requested', 'pending_review']),
        )).orderBy(desc(providerApplications.updatedAt)).limit(1);
        if (existing) return existing;
      }
      if (referred) {
        const drafts = await tx.select().from(providerApplications).where(and(
          eq(providerApplications.mobileUserId, mobileUserId),
          eq(providerApplications.submissionSource, 'influencer'),
          eq(providerApplications.status, 'draft'),
        ));
        const categories = await Promise.all(drafts.map(draft => getCategoryIds(draft.id, tx)));
        const count = drafts.filter((draft, index) => hasReferralDraftProgress(draft, categories[index]!.length)).length;
        if (count >= MAX_OPEN_DRAFTS) {
          throw appError('You have 10 business drafts. Finish or delete one first.', 'too_many_drafts', 409);
        }
      } else {
        const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(providerApplications)
          .where(and(eq(providerApplications.mobileUserId, mobileUserId), eq(providerApplications.submissionSource, 'direct'), eq(providerApplications.status, 'draft')));
        if (count >= MAX_OPEN_DRAFTS) {
          throw appError(`You already have ${count} unfinished businesses. Finish or delete one first.`, 'too_many_drafts', 409);
        }
      }

      const [created] = await tx.insert(providerApplications).values({
        businessType,
        ...(businessType === 'ECOMMERCE_SELLER' ? { shopDraft: ShopApplicationDraftSchema.parse({}) } : {}),
        mobileUserId, providerKind: 'business', status: 'draft', commonPayload: {}, dynamicPayload: {},
        ...(referred ? { submissionSource: 'influencer' as const, referrerId: mobileUserId } : {}),
      }).returning();
      if (referred) await tx.insert(auditLogs).values({
        actorId: mobileUserId, action: 'business_referral.created',
        entityType: 'provider_application', entityId: created!.id,
      });
      return created!;
    });

    return toSummary(row, await getCategoryIds(row.id));
  }

  async saveShopDraft(mobileUserId: string, applicationId: string, input: unknown) {
    const { draft, expectedRevision } = SaveShopApplicationDraftRequestSchema.parse(input);
    await db.transaction(async tx => {
      const row = await this.requireLockedApplication(tx, mobileUserId, applicationId);
      if (row.businessType !== 'ECOMMERCE_SELLER') throw appError('This application is not a shop.', 'business_type_mismatch', 409);
      if (!editableStatuses.has(row.status)) throw appError('This application is not editable.', 'invalid_status', 409);
      if (row.revision !== expectedRevision) throw appError('This draft changed on another device. Reload before saving.', 'revision_conflict', 409);
      await tx.update(providerApplications).set({ shopDraft: draft,
        commonPayload: shopProfile(draft),
        revision: row.revision + 1, updatedAt: new Date(),
      }).where(eq(providerApplications.id, applicationId));
    });
    return this.getApplication(mobileUserId, applicationId);
  }

  async updateApplication(
    mobileUserId: string,
    applicationId: string,
    body: UpdateProviderApplicationRequest,
  ) {
    const row = await this.requireOwnedApplication(mobileUserId, applicationId);
    if (row.businessType === 'ECOMMERCE_SELLER') throw appError('Use the shop draft editor.', 'business_type_mismatch', 409);
    if (!editableStatuses.has(row.status)) {
      throw appError('Application cannot be edited in current status', 'invalid_status', 409);
    }
    requireWorkflowRevision(row, body.workflowRevision);

    if (body.commonPayload?.profile) {
      const { images, videos } = profileMediaIds(body.commonPayload as Record<string, unknown>);
      await mediaService.requireProviderApplicationMedia([applicationId], images, 'image');
      await mediaService.requireProviderApplicationMedia([applicationId], videos, 'video');
    }

    await db.transaction(async tx => {
      const locked = await this.requireLockedApplication(tx, mobileUserId, applicationId);
      if (!editableStatuses.has(locked.status)) {
        throw appError('Application cannot be edited in current status', 'invalid_status', 409);
      }
      requireWorkflowRevision(locked, body.workflowRevision);
      assertReferralDraftEditable(locked);
      const commonPayload = normalizeBusinessDetails({ ...locked.commonPayload, ...body.commonPayload });
      const dynamicPayload = normalizeBusinessDetails({ ...locked.dynamicPayload, ...body.dynamicPayload });
      if (summarizePublication(locked).isReferralAuthor && (body.aadhaarNumber ||
          !isDeepStrictEqual(withoutPrivateBusinessDetails(commonPayload), commonPayload) ||
          !isDeepStrictEqual(withoutPrivateBusinessDetails(dynamicPayload), dynamicPayload))) {
        throw appError('The business owner completes identity and registration details.', 'owner_identity_required', 403);
      }
      const detailsChanged = locked.submissionSource === 'influencer' && (
        !isDeepStrictEqual(withoutPrivateBusinessDetails(commonPayload), withoutPrivateBusinessDetails(locked.commonPayload ?? {})) ||
        !isDeepStrictEqual(withoutPrivateBusinessDetails(dynamicPayload), withoutPrivateBusinessDetails(locked.dynamicPayload ?? {}))
      );
      await tx
        .update(providerApplications)
        .set({
          providerKind: 'business',
          commonPayload,
          dynamicPayload,
          ...(detailsChanged ? { referralVersion: locked.referralVersion + 1 } : {}),
          updatedAt: new Date(),
        })
        .where(eq(providerApplications.id, applicationId));

      if (body.aadhaarNumber) {
        const encrypted = encryptAadhaar(normalizeAadhaar(body.aadhaarNumber));
        await tx
          .insert(providerApplicationDocuments)
          .values({
            applicationId,
            fieldKey: AADHAAR_KEY,
            mediaAssetId: await this.ensurePlaceholderMedia(tx, applicationId),
            aadhaarEncrypted: encrypted,
            applicantId: mobileUserId,
          })
          .onConflictDoUpdate({
            target: [
              providerApplicationDocuments.applicationId,
              providerApplicationDocuments.fieldKey,
            ],
            set: { aadhaarEncrypted: encrypted, applicantId: mobileUserId },
          });
      }
    });

    return this.getApplication(mobileUserId, applicationId);
  }

  private async ensurePlaceholderMedia(tx: ApplicationTransaction, applicationId: string) {
    const [existing] = await tx
      .select()
      .from(providerApplicationDocuments)
      .where(
        and(
          eq(providerApplicationDocuments.applicationId, applicationId),
          eq(providerApplicationDocuments.fieldKey, AADHAAR_KEY),
        ),
      );
    if (existing) return existing.mediaAssetId;

    const [asset] = await tx
      .insert(mediaAssets)
      .values({
        kind: 'document',
        storageProvider: 'local',
        storageKey: `private/provider-applications/${applicationId}/aadhaar-placeholder`,
        bucket: 'private-documents',
        accessLevel: 'private',
        processingStatus: 'ready',
        moderationStatus: 'not_required',
        originalFilename: 'aadhaar-number',
      })
      .returning();
    return asset!.id;
  }

  async setServices(
    mobileUserId: string,
    applicationId: string,
    body: SetProviderApplicationServicesRequest,
  ) {
    const row = await this.requireOwnedApplication(mobileUserId, applicationId);
    if (row.businessType === 'ECOMMERCE_SELLER') throw appError('Shops cannot select service offerings.', 'business_type_mismatch', 409);
    if (!editableStatuses.has(row.status)) {
      throw appError('Application cannot be edited in current status', 'invalid_status', 409);
    }
    requireWorkflowRevision(row, body.workflowRevision);

    const available = await db.select({ id: serviceCategories.id }).from(serviceCategories)
      .innerJoin(serviceTrees, eq(serviceTrees.id, serviceCategories.treeId))
      .where(and(inArray(serviceCategories.id, body.categoryIds), eq(serviceCategories.status, 'published'), eq(serviceTrees.status, 'published')));
    if (available.length !== new Set(body.categoryIds).size) throw appError('Choose a published service category', 'invalid_category', 400);

    for (const categoryId of body.categoryIds) {
      if (!categoryAllowsProviderKind(categoryId, 'business')) {
        throw appError(
          'This service does not match the profile type you chose',
          'invalid_category',
          400,
        );
      }
    }

    const [categoryId] = body.categoryIds;
    const nextWorkflow = await pinPilotServiceWorkflow(categoryId!, body.useServiceWorkflow === true);

    await db.transaction(async tx => {
      const locked = await this.requireLockedApplication(tx, mobileUserId, applicationId);
      if (!editableStatuses.has(locked.status)) {
        throw appError('Application cannot be edited in current status', 'invalid_status', 409);
      }
      requireWorkflowRevision(locked, body.workflowRevision);
      assertReferralDraftEditable(locked);
      if (locked.businessType === 'ECOMMERCE_SELLER') throw appError('Shops cannot select service offerings.', 'business_type_mismatch', 409);
      await tx.update(providerApplications).set({ businessType: 'SERVICE_PROVIDER' }).where(eq(providerApplications.id, applicationId));
      const current = await getCategoryIds(applicationId, tx);
      if (current.length === 1 && current[0] === categoryId) return;

      await tx
        .delete(providerApplicationServices)
        .where(eq(providerApplicationServices.applicationId, applicationId));
      await tx.insert(providerApplicationServices).values({ applicationId, categoryId: categoryId! });

      // Shared identity/branding answers are reusable. Terms and service
      // details describe the previous category and require fresh confirmation.
      const common = { ...locked.commonPayload };
      const replacingWorkflow = current.length > 0 && (locked.workflowSnapshot || nextWorkflow);
      if (replacingWorkflow) {
        delete common.availability;
        delete common.services;
      }
      await tx
        .update(providerApplications)
        .set({
          providerKind: 'business',
          workflowSnapshot: nextWorkflow,
          ...(replacingWorkflow ? { commonPayload: common, dynamicPayload: {} } : {}),
          updatedAt: new Date(),
          ...(locked.submissionSource === 'influencer' ? { referralVersion: locked.referralVersion + 1 } : {}),
        })
        .where(eq(providerApplications.id, applicationId));
    });

    return this.getApplication(mobileUserId, applicationId);
  }

  async deleteApplication(mobileUserId: string, applicationId: string) {
    await db.transaction(async tx => {
      const row = await this.requireLockedApplication(tx, mobileUserId, applicationId);
      assertReferralDraftEditable(row);
      if (row.status === 'approved' || row.providerId || row.ownerInviteState === 'accepted') {
        throw appError('An accepted or published business cannot be deleted from the app', 'invalid_status', 409);
      }
      const [checkout] = await tx.select({ id: checkouts.id }).from(checkouts).where(and(
        eq(checkouts.kind, 'business_publication'), eq(checkouts.purchaseId, applicationId),
        inArray(checkouts.status, ['creating', 'pending', 'captured', 'free']),
      )).limit(1);
      if (checkout) throw appError('A payment is in progress for this draft. Complete the payment before deleting it.', 'payment_in_progress', 409);
      await tx.delete(providerApplications).where(eq(providerApplications.id, applicationId));
    });
  }

  async deleteDocument(mobileUserId: string, applicationId: string, fieldKey: string) {
    const row = await this.requireOwnedApplication(mobileUserId, applicationId);
    if (!editableStatuses.has(row.status)) {
      throw appError('Application cannot be edited in current status', 'invalid_status', 409);
    }
    if (fieldKey === AADHAAR_KEY) {
      throw appError('Aadhaar number cannot be removed here', 'validation_error', 400);
    }
    await db
      .delete(providerApplicationDocuments)
      .where(
        and(
          eq(providerApplicationDocuments.applicationId, applicationId),
          eq(providerApplicationDocuments.fieldKey, fieldKey),
          or(isNull(providerApplicationDocuments.applicantId), eq(providerApplicationDocuments.applicantId, mobileUserId)),
        ),
      );
    return this.getApplication(mobileUserId, applicationId);
  }

  /** draft | changes_requested -> pending_review, only when complete. */
  async submitApplication(mobileUserId: string, applicationId: string, workflowRevision?: string) {
    const row = await db.transaction(async tx => {
      const locked = await this.requireLockedApplication(tx, mobileUserId, applicationId);
      if (locked.submissionSource === 'influencer' && locked.ownerInviteState !== 'accepted') {
        throw appError('The selected owner receives this draft after the influencer publication payment is verified.', 'owner_assignment_pending', 409);
      }
      if (!submittableStatuses.has(locked.status)) {
        throw appError(
          `An application that is ${locked.status.replace(/_/g, ' ')} cannot be submitted`,
          'invalid_transition',
          409,
        );
      }
      requireWorkflowRevision(locked, workflowRevision);
      const categoryIds = await getCategoryIds(applicationId, tx);
      const readiness = await buildReadiness(locked, categoryIds, tx);
      if (!readiness.complete) {
        throw appError(
          readiness.missing.map(m => m.message).join('; '),
          'application_incomplete',
          400,
          readiness.missing,
        );
      }
      if (paymentStatus(locked) === 'required') throw appError('Choose a business plan and complete payment before submitting.', 'payment_required', 409);
      const [submitted] = await tx.update(providerApplications)
        // The previous review cycle's feedback is answered by resubmission;
        // the audit log retains it for reviewers.
        .set({
          status: 'pending_review',
          providerKind: 'business',
          submittedAt: new Date(),
          // Drafts saved before shop submission was available only projected the name.
          ...(locked.shopDraft ? { commonPayload: shopProfile(locked.shopDraft) } : {}),
          updatedAt: new Date(),
          infoRequestMessage: null,
          reviewNotes: null,
        })
        .where(eq(providerApplications.id, applicationId)).returning();
      return this.publishPending(tx, submitted!, categoryIds);
    });

    await this.notifyApplicationSubmitted(row);
    if (row.referrerId && row.influencerConfirmedVersion !== row.referralVersion) {
      await notifyBusinessReferral(row.referrerId, row, 'confirm_revision', 'Business details need your confirmation', `Review the updated details for ${businessNameOf(row)}.`);
    }

    return this.getApplication(mobileUserId, applicationId);
  }

  /** rejected -> draft so the applicant can fix it and resubmit. */
  async reopenApplication(mobileUserId: string, applicationId: string) {
    await this.requireOwnedApplication(mobileUserId, applicationId);
    const updated = await db
      .update(providerApplications)
      .set({ status: 'draft', providerKind: 'business', updatedAt: new Date() })
      .where(
        and(
          eq(providerApplications.id, applicationId),
          eq(providerApplications.status, 'rejected'),
        ),
      )
      .returning({ id: providerApplications.id });
    if (!updated.length) {
      throw appError('Only a rejected application can be reopened', 'invalid_transition', 409);
    }
    return this.getApplication(mobileUserId, applicationId);
  }

  async createKycUploadSession(
    mobileUserId: string,
    applicationId: string,
    body: ProviderKycUploadRequest & { durationMs?: number; width?: number; height?: number },
  ) {
    const row = await this.requireOwnedApplication(mobileUserId, applicationId);
    assertReferralDraftEditable(row);
    if (summarizePublication(row).isReferralAuthor && body.purpose !== 'profile') {
      throw appError('The business owner completes identity and registration details.', 'owner_identity_required', 403);
    }
    if (!editableStatuses.has(row.status)) {
      throw appError('Application cannot be edited in current status', 'invalid_status', 409);
    }
    // KYC documents may be photographed. The generic media pipeline only
    // accepts PDFs for kind "document", so a JPEG/PNG of a document is stored
    // as kind "image"; it stays private because the bucket follows `purpose`.
    const contentType = body.contentType.trim().toLowerCase().split(';', 1)[0] ?? '';
    const kind =
      body.kind === 'document' && PHOTO_DOCUMENT_MIMES.has(contentType) ? 'image' : body.kind;
    return mediaService.createMobileProviderUploadSession(mobileUserId, applicationId, {
      kind,
      accessLevel: body.purpose === 'profile' ? 'public' : 'private',
      filename: body.filename,
      contentType: body.contentType,
      byteSize: body.byteSize,
      durationMs: body.durationMs,
      width: body.width,
      height: body.height,
      entityHint: `provider-app-${applicationId}`,
      purpose: body.purpose,
    });
  }

  async completeKycUpload(
    mobileUserId: string,
    applicationId: string,
    sessionId: string,
    fieldKey: string,
    purpose: 'document' | 'profile' = 'document',
  ) {
    const row = await this.requireOwnedApplication(mobileUserId, applicationId);
    assertReferralDraftEditable(row);
    if (summarizePublication(row).isReferralAuthor && purpose !== 'profile') {
      throw appError('The business owner completes identity and registration details.', 'owner_identity_required', 403);
    }
    if (!editableStatuses.has(row.status)) {
      throw appError('Application cannot be edited in current status', 'invalid_status', 409);
    }
    if (!fieldKey || typeof fieldKey !== 'string' || fieldKey.length > 120) {
      throw appError('fieldKey is required', 'validation_error', 400);
    }
    const asset = await mediaService.completeMobileProviderUpload(
      mobileUserId,
      applicationId,
      sessionId,
    );

    // Profile media is referenced from the payload by id (saved by the
    // client's next autosave); it is not an application document.
    if (purpose === 'profile' || asset.accessLevel === 'public') {
      await db
        .insert(mediaUsages)
        .values({
          mediaId: asset.id,
          entityType: 'PROVIDER_APPLICATION',
          entityId: applicationId,
          usageType: 'PROFILE_MEDIA',
          sortOrder: 0,
        })
        .onConflictDoNothing();
      return {
        mediaId: asset.id,
        url: await mediaService.getPublicMediaUrl(asset.id),
      };
    }

    await db
      .insert(providerApplicationDocuments)
      .values({ applicationId, fieldKey, mediaAssetId: asset.id, applicantId: mobileUserId })
      .onConflictDoUpdate({
        target: [
          providerApplicationDocuments.applicationId,
          providerApplicationDocuments.fieldKey,
        ],
        set: { mediaAssetId: asset.id, applicantId: mobileUserId, aadhaarEncrypted: null, createdAt: new Date() },
      });

    await db
      .insert(mediaUsages)
      .values({
        mediaId: asset.id,
        entityType: 'PROVIDER_APPLICATION',
        entityId: applicationId,
        usageType:
          fieldKey === 'identity.aadhaarDocument'
            ? 'KYC_AADHAAR'
            : fieldKey === 'identity.idDocument'
              ? 'KYC_IDENTITY'
              : fieldKey === 'identity.businessRegistration'
                ? 'KYC_REGISTRATION'
                : 'ATTACHMENT',
        sortOrder: 0,
      })
      .onConflictDoNothing();

    return { mediaId: asset.id, url: null };
  }

  async uploadKycLocalContent(
    mobileUserId: string,
    applicationId: string,
    sessionId: string,
    body: Buffer,
  ) {
    await this.requireOwnedApplication(mobileUserId, applicationId);
    await mediaService.putMobileProviderLocalContent(
      mobileUserId,
      applicationId,
      sessionId,
      body,
    );
  }

  /** Admin queue. Drafts are the applicant's private work and are hidden. */
  async listApplicationsAdmin(status?: string): Promise<ProviderApplicationSummary[]> {
    const internalStatuses =
      status === 'pending_review'
        ? ['pending_review', 'submitted', 'under_review']
        : status === 'changes_requested'
          ? ['changes_requested', 'more_info_requested']
          : status
            ? [status]
            : null;
    const rows = await db
      .select()
      .from(providerApplications)
      .where(
        and(
          ne(providerApplications.status, 'draft'),
          internalStatuses ? inArray(providerApplications.status, internalStatuses) : undefined,
        ),
      )
      .orderBy(desc(providerApplications.submittedAt), desc(providerApplications.updatedAt));

    if (!rows.length) return [];

    const categories = await db
      .select({
        applicationId: providerApplicationServices.applicationId,
        id: providerApplicationServices.categoryId,
        name: serviceCategories.name,
        treeId: serviceCategories.treeId,
      })
      .from(providerApplicationServices)
      .leftJoin(serviceCategories, eq(serviceCategories.id, providerApplicationServices.categoryId))
      .where(inArray(providerApplicationServices.applicationId, rows.map(row => row.id)));
    const byApplication = new Map<string, ProviderCategoryLabel[]>();
    for (const { applicationId, id, name, treeId } of categories) {
      const label = name && treeId ? { id, name, treeId } : { id, name: id };
      const labels = byApplication.get(applicationId);
      if (labels) labels.push(label);
      else byApplication.set(applicationId, [label]);
    }
    return rows.map(row => {
      const labels = byApplication.get(row.id) ?? [];
      return toSummary(row, labels.map(label => label.id), labels);
    });
  }

  async getApplicationAdmin(applicationId: string): Promise<ProviderApplicationAdminDetail> {
    const [row] = await db
      .select()
      .from(providerApplications)
      .where(
        and(
          eq(providerApplications.id, applicationId),
          ne(providerApplications.status, 'draft'),
        ),
      );
    if (!row) throw appError('Application not found', 'not_found', 404);

    const [[applicant], history] = await Promise.all([
      db.select().from(mobileUsers).where(eq(mobileUsers.id, row.mobileUserId)),
      db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          createdAt: auditLogs.createdAt,
          metadata: auditLogs.metadata,
          reviewer: users.name,
          email: auditLogs.actorEmail,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorId, users.id))
        .where(
          and(
            eq(auditLogs.entityType, 'provider_application'),
            eq(auditLogs.entityId, applicationId),
            inArray(auditLogs.action, REVIEW_AUDIT_ACTIONS),
          ),
        )
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)),
    ]);

    const detail = await this.toDetail(row);
    const docsWithUrls = await Promise.all(
      detail.documents
        .filter(d => d.fieldKey !== AADHAAR_KEY)
        .map(async d => ({
          ...d,
          downloadUrl: await mediaService.createPrivateDownloadUrl(d.mediaId),
        })),
    );

    return {
      ...detail,
      allowedActions: allowedReviewActions(row.status),
      applicantName: applicant?.displayName ?? 'Unknown',
      applicantPhone: applicant?.phone ?? '',
      documents: docsWithUrls,
      aadhaarMasked: detail.aadhaarMasked ?? null,
      decisions: history.map(item => {
        const action = ProviderApplicationReviewActionSchema.parse(item.action.split('.')[1]);
        const message =
          action === 'request_changes'
            ? item.metadata?.infoRequestMessage ?? item.metadata?.notes
            : item.metadata?.notes;
        return {
          id: item.id,
          action,
          decidedAt: item.createdAt.toISOString(),
          reviewer: item.reviewer ?? item.email,
          message: typeof message === 'string' ? message : null,
        };
      }),
    };
  }

  /**
   * Admin review with an enforced state machine (see
   * PROVIDER_REVIEW_TRANSITIONS). The row is locked for the whole decision so
   * two reviewers cannot both act, and approve re-checks completeness.
   */
  async reviewApplication(
    auth: AuthClaims,
    applicationId: string,
    body: Omit<ProviderApplicationReviewRequest, 'action'> & { action: ProviderApplicationReviewRequest['action'] | 'unpublish'; version?: number; allowDuplicate?: boolean },
  ) {
    const now = new Date();
    let earned = false;
    const updatedRow = await db.transaction(async tx => {
      const [application] = await tx
        .select()
        .from(providerApplications)
        .where(eq(providerApplications.id, applicationId))
        .for('update');
      if (!application) throw appError('Application not found', 'not_found', 404);
      const row = await loadReferralReviewSnapshot(application, tx);
      const previousStatus = normalizeProviderApplicationStatus(row.status);
      if (body.version !== undefined && row.updatedAt.getTime() !== body.version) {
        throw appError('This listing changed. Refresh it before reviewing.', 'stale_listing', 409);
      }

      const mayRequestChanges = body.action === 'request_changes' && row.status === 'inactive' && row.providerId;
      if (body.action === 'unpublish' ? row.publicationVisibility !== 'public' : !mayRequestChanges && !allowedReviewActions(row.status).includes(body.action)) {
        throw appError(
          `Cannot ${body.action.replace(/_/g, ' ')} an application that is ${row.status.replace(/_/g, ' ')}`,
          'invalid_transition',
          409,
        );
      }

      let update: Partial<typeof providerApplications.$inferInsert>;
      if (body.action === 'unpublish') {
        const notes = body.notes?.trim();
        if (!notes) throw appError('Add a reason for unpublishing this business.', 'validation_error', 400);
        update = { status: 'inactive', reviewNotes: notes };
      } else if (body.action === 'request_changes') {
        const message = (body.infoRequestMessage ?? body.notes ?? '').trim();
        if (!message) {
          throw appError('Tell the applicant what information is needed', 'validation_error', 400);
        }
        update = { status: 'changes_requested', infoRequestMessage: message };
      } else if (body.action === 'reject') {
        const notes = body.notes?.trim();
        if (!notes) {
          throw appError('Add a reason so the applicant can fix and resubmit', 'validation_error', 400);
        }
        update = { status: 'rejected', reviewNotes: notes };
      } else {
        await lockListingDecisions(tx);
        const blockers = publicationBlockers(row);
        if (!await isPublicationOwnerActive(row, tx)) blockers.push('The business owner account is inactive.');
        if (blockers.length) throw appError(blockers.join(' '), 'publication_blocked', 409);
        const duplicates = await findBusinessDuplicates(row, tx);
        if (duplicates.some(match => match.exact)) {
          throw appError('An existing listing matches this business. Review the duplicate before approving.', 'duplicate_business', 409);
        }
        if (duplicates.length && (!body.allowDuplicate || !body.notes?.trim())) {
          throw appError('Confirm that the possible matches are different businesses and explain the decision.', 'duplicate_review_required', 409);
        }
        const categoryIds = await getCategoryIds(row.id, tx);
        const readiness = await buildReadiness(row, categoryIds, tx);
        if (!readiness.complete) {
          throw appError(
            `Application is incomplete: ${readiness.missing.map(m => m.label).join(', ')}`,
            'application_incomplete',
            400,
            readiness.missing,
          );
        }
        // The owner may already have edited a live referral after handoff.
        let providerId = row.providerId;
        if (row.submissionSource === 'influencer' && providerId && row.publicationVisibility === 'public') {
          await tx.update(providers).set({ listingReviewStatus: 'approved', updatedAt: now }).where(eq(providers.id, providerId));
        } else {
          providerId = await this.createBusinessProfile(tx, row, categoryIds, auth.sub);
        }
        update = {
          status: 'approved',
          providerKind: 'business',
          providerId,
          reviewNotes: body.notes?.trim() || null,
        };
      }
      if (body.action !== 'approve') await hideBusinessListing(tx, row);
      const [updated] = await tx
        .update(providerApplications)
        .set({
          ...update,
          reviewedAt: now,
          reviewedBy: auth.sub,
          updatedAt: now,
          publicationVisibility: body.action === 'approve' ? 'public' : 'private',
        })
        .where(eq(providerApplications.id, applicationId))
        .returning();
      const [approval] = await tx.insert(auditLogs).values({
        actorId: auth.sub,
        actorEmail: auth.email,
        action: `provider_application.${body.action}`,
        entityType: 'provider_application',
        entityId: applicationId,
        metadata: {
          notes: body.notes?.trim() || undefined,
          infoRequestMessage: update.infoRequestMessage,
          previousStatus,
          newStatus: normalizeProviderApplicationStatus(updated!.status),
          ...(body.allowDuplicate ? { duplicateFlagResolved: true } : {}),
        },
        createdAt: now,
      }).returning({ id: auditLogs.id });
      if (body.action === 'approve' && row.referrerId && updated!.providerId) {
        const [entry] = await tx.insert(businessReferralEarnings).values({
          businessId: updated!.providerId, businessName: businessNameOf(row), influencerId: row.referrerId,
          approvalId: approval!.id, amountPaise: 25000,
        }).onConflictDoNothing({ target: businessReferralEarnings.businessId }).returning({ id: businessReferralEarnings.id });
        earned = Boolean(entry);
      }
      return updated!;
    });

    if (
      normalizeProviderApplicationStatus(updatedRow.status) === 'approved' &&
      updatedRow.providerId
    ) {
      try {
        await ensureProviderIntroClip(updatedRow.providerId);
      } catch (err) {
        console.error(
          '[ProviderApplicationService] intro clip publish failed',
          err,
        );
      }
    }

    await this.notifyStatusChange(updatedRow);
    if (body.action === 'unpublish') await notifyBusinessReferral(updatedRow.mobileUserId, updatedRow, 'unpublished', 'Business unpublished', `${businessNameOf(updatedRow)} is no longer public.`);
    if (updatedRow.referrerId) {
      await notifyBusinessReferral(updatedRow.referrerId, updatedRow, body.action, 'Business review updated', `The review status for ${businessNameOf(updatedRow)} has changed.`);
      if (earned) await notifyBusinessReferral(updatedRow.referrerId, updatedRow, 'earning', '₹250 earned', `You earned ₹250 for referring ${businessNameOf(updatedRow)}.`);
    }
    return this.getApplicationAdmin(applicationId);
  }

  async applicationReadiness(tx: ApplicationTransaction, row: ApplicationRow) {
    return buildReadiness(row, await getCategoryIds(row.id, tx), tx);
  }

  async publishPending(tx: ApplicationTransaction, row: ApplicationRow, categoryIds?: string[]) {
    if (row.businessType === 'ECOMMERCE_SELLER') return row;
    if (row.status !== 'pending_review' || publicationBlockers(row).length) return row;
    const categories = categoryIds ?? await getCategoryIds(row.id, tx);
    if (row.submissionSource === 'influencer' && (row.reviewedAt || categories.some(requiresProfessionalVerification))) return row;
    await lockListingDecisions(tx);
    if (!await isPublicationOwnerActive(row, tx)) return row;
    if ((await findBusinessDuplicates(row, tx)).length) return row;
    const providerId = await this.createBusinessProfile(tx, row, categories);
    const [published] = await tx.update(providerApplications).set({ providerId, publicationVisibility: 'public' })
      .where(eq(providerApplications.id, row.id)).returning();
    return published!;
  }

  /** In-app notification (+ push when Firebase is configured). Never throws. */
  private async notifyStatusChange(row: ApplicationRow) {
    const status = normalizeProviderApplicationStatus(row.status);
    const copy = NOTIFICATION_COPY[status];
    if (!copy) return;
    const name = businessNameOf(row);
    const { title, body } = copy(name, row);
    try {
      await notificationService.notifyUser(row.mobileUserId, {
        type:
          status === 'approved'
            ? 'provider_application_approved'
            : status === 'rejected'
              ? 'provider_application_rejected'
              : 'provider_application_changes_requested',
        title,
        body,
        data: {
          kind: 'provider_application',
          applicationId: row.id,
          status,
          ...(row.providerId ? { providerId: row.providerId } : {}),
          screen: 'ProviderApplicationStatus',
        },
      });
    } catch (err) {
      console.error('[ProviderApplicationService] status notification failed', err);
    }
  }

  private async notifyApplicationSubmitted(row: ApplicationRow) {
    try {
      await notificationService.notifyUser(row.mobileUserId, {
        type: 'provider_application_submitted',
        title: 'Business submitted for review',
        body: `${businessNameOf(row)} was submitted successfully. We will notify you after review.`,
        data: {
          kind: 'provider_application',
          applicationId: row.id,
          status: 'pending_review',
          screen: 'ProviderApplicationStatus',
        },
      });
    } catch (err) {
      console.error('[ProviderApplicationService] submission notification failed', err);
    }
  }

  /**
   * Materializes the public listing and links
   * it to the owner (owner membership => it appears in publisher identities).
   * Idempotent per application via providers.source_application_id.
   */
  private async createBusinessProfile(
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
    row: ApplicationRow,
    categoryIds: string[],
    approvedBy?: string,
  ) {
    const common = (row.commonPayload ?? {}) as Record<string, unknown>;
    const basic = (common.basic ?? {}) as Record<string, unknown>;
    const services = (common.services ?? {}) as Record<string, unknown>;
    const profile = (common.profile ?? {}) as Record<string, unknown>;
    const workflow = row.workflowSnapshot;
    const pilot = workflow ? pilotOfferingTerms(workflow, common, row.dynamicPayload ?? {}) : undefined;
    if (pilot && (!pilot.details || !matchesPilotServiceTerms(pilot.details, pilot))) {
      throw appError('Service details are incomplete.', 'application_incomplete', 400);
    }
    const publishedCommon = withoutPrivateBusinessDetails(common);
    if (row.shopDraft) {
      const { name, contactMethods } = row.shopDraft.identity;
      publishedCommon.basic = {
        providerName: name,
        ...(contactMethods.some(method => method === 'phone' || method === 'whatsapp') ? { mobile: basic.mobile } : {}),
      };
    }
    if (workflow) {
      publishedCommon.basic = { providerName: basic.providerName };
    }
    if (workflow && pilotServiceAction(workflow.templateId) === 'contact') {
      delete publishedCommon.availability;
    }
    if (workflow && services.atLocation !== true) {
      const location = (common.location ?? {}) as Record<string, unknown>;
      publishedCommon.location = Object.fromEntries(
        ['city', 'area', 'pincode', 'serviceRadiusKm'].flatMap(key =>
          location[key] === undefined ? [] : [[key, location[key]]],
        ),
      );
    }
    const providerName =
      typeof basic.providerName === 'string' && basic.providerName.trim()
        ? basic.providerName.trim()
        : 'Provider';
    const avatarUrl =
      typeof profile.logoMediaId === 'string'
        ? await mediaService.getPublicMediaUrl(profile.logoMediaId)
        : null;
    const coverUrls: string[] = [];
    if (Array.isArray(profile.coverMediaIds)) {
      for (const id of profile.coverMediaIds) {
        if (typeof id !== 'string') continue;
        const url = await mediaService.getPublicMediaUrl(id);
        if (url) coverUrls.push(url);
      }
    }

    const values = {
      mobileUserId: row.mobileUserId,
      businessType: row.businessType ?? 'SERVICE_PROVIDER' as const,
      providerKind: 'business',
      name: providerName,
      status: 'active',
      listingReviewStatus: approvedBy ? 'approved' as const : 'pending_review' as const,
      sourceApplicationId: row.id,
      updatedAt: new Date(),
      publicProfile: {
        common: publishedCommon,
        ...(workflow ? {} : { dynamic: withoutPrivateBusinessDetails(row.dynamicPayload ?? {}) }),
        ...(avatarUrl ? { avatarUrl } : {}),
        ...(coverUrls.length ? { coverUrls } : {}),
      },
    };
    let providerId = row.providerId;
    if (!providerId) {
      const [created] = await tx
        .insert(providers)
        .values(values)
        .onConflictDoNothing({
          target: providers.sourceApplicationId,
          where: sql`${providers.sourceApplicationId} IS NOT NULL`,
        })
        .returning();
      if (created) {
        providerId = created.id;
      } else {
        const [existing] = await tx
          .select({ id: providers.id })
          .from(providers)
          .where(eq(providers.sourceApplicationId, row.id));
        providerId = existing!.id;
      }
    } else await tx.update(providers).set(values).where(eq(providers.id, providerId));

    await tx
      .insert(providerMemberships)
      .values({ providerId, mobileUserId: row.mobileUserId, role: 'owner' })
      .onConflictDoNothing();

    if (row.businessType === 'ECOMMERCE_SELLER') return providerId!;
    const pricing = pilot ? pilot.price :
      typeof services.pricingStartsAt === 'number' ? Math.round(services.pricingStartsAt) : null;
    await tx.delete(providerServiceOfferings).where(and(
      eq(providerServiceOfferings.providerId, providerId),
      notInArray(providerServiceOfferings.categoryId, categoryIds),
    ));
    for (const categoryId of categoryIds) {
      const metadata = {
        ...(approvedBy ? { approvedBy } : {}), applicationId: row.id,
        ...(pilot ? { serviceDetails: pilot.details, modes: pilot.modes, durationMinutes: pilot.durationMinutes, available: true } : {}),
      };
      await tx
        .insert(providerServiceOfferings)
        .values({
          providerId: providerId!,
          categoryId,
          pricingStartsAt: pricing,
          metadata,
        })
        .onConflictDoUpdate({ target: [providerServiceOfferings.providerId, providerServiceOfferings.categoryId], set: {
          pricingStartsAt: pricing,
          metadata,
        } });
    }

    await tx
      .insert(mobileUserRoles)
      .values({ mobileUserId: row.mobileUserId, roleId: 'service_provider' })
      .onConflictDoNothing();

    return providerId!;
  }

  private async requireOwnedApplication(mobileUserId: string, applicationId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(applicationId)) {
      throw appError('Application not found', 'not_found', 404);
    }
    const [row] = await db
      .select()
      .from(providerApplications)
      .where(eq(providerApplications.id, applicationId));
    if (!row || row.mobileUserId !== mobileUserId) {
      throw appError('Application not found', 'not_found', 404);
    }
    if (summarizePublication(row).isReferralAuthor) await requireApprovedInfluencerApplication(mobileUserId);
    return row;
  }

  private async requireLockedApplication(tx: ApplicationTransaction, mobileUserId: string, applicationId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(applicationId)) {
      throw appError('Application not found', 'not_found', 404);
    }
    const [row] = await tx.select().from(providerApplications)
      .where(and(eq(providerApplications.id, applicationId), eq(providerApplications.mobileUserId, mobileUserId)))
      .for('update');
    if (!row) throw appError('Application not found', 'not_found', 404);
    if (summarizePublication(row).isReferralAuthor) await requireApprovedInfluencerApplication(mobileUserId, tx);
    return row;
  }
}

export const providerApplicationService = new ProviderApplicationService();

export { mapSchemaRow, resolveFormSchema };
