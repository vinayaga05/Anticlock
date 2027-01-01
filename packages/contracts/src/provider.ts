import { BusinessPlanIdSchema } from './business-plans.js';
import { z } from 'zod';
import { OptionalAnalyticsAttributionSchema } from './analytics.js';
import { BusinessTypeSchema, ShopApplicationDraftSchema } from './business-partner.js';
import { PilotServiceDetailsSchema, PilotServiceTemplateIdSchema } from './pilot-service-workflow.js';

export const ProviderKindSchema = z.enum(['business', 'individual']);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;

export const ProviderApplicationStatusSchema = z.enum([
  'draft',
  'pending_review',
  'changes_requested',
  'approved',
  'rejected',
  'suspended',
  'inactive',
]);
export type ProviderApplicationStatus = z.infer<
  typeof ProviderApplicationStatusSchema
>;

export const FormFieldTypeSchema = z.enum([
  'text',
  'textarea',
  'number',
  'phone',
  'email',
  'dropdown',
  'multiselect',
  'date',
  'time',
  'image',
  'video',
  'document',
  'location',
  'boolean',
  'currency',
  'aadhaar',
]);
export type FormFieldType = z.infer<typeof FormFieldTypeSchema>;

export const FormFieldValidationSchema = z.object({
  min: z.number().optional(),
  max: z.number().optional(),
  minLength: z.number().int().optional(),
  maxLength: z.number().int().optional(),
  pattern: z.string().optional(),
});
export type FormFieldValidation = z.infer<typeof FormFieldValidationSchema>;

export const FormFieldOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
});
export type FormFieldOption = z.infer<typeof FormFieldOptionSchema>;

export const FormFieldVisibleWhenSchema = z.object({
  providerKind: ProviderKindSchema.optional(),
  field: z.string().optional(),
  equals: z.boolean().optional(),
});
export type FormFieldVisibleWhen = z.infer<typeof FormFieldVisibleWhenSchema>;

export const FormSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  sortOrder: z.number().int().default(0),
});
export type FormSection = z.infer<typeof FormSectionSchema>;

export const FormFieldDefinitionSchema = z.object({
  key: z.string(),
  type: FormFieldTypeSchema,
  label: z.string(),
  helpText: z.string().optional(),
  required: z.boolean().optional(),
  sectionId: z.string(),
  options: z.array(FormFieldOptionSchema).optional(),
  validation: FormFieldValidationSchema.optional(),
  visibleWhen: FormFieldVisibleWhenSchema.optional(),
});
export type FormFieldDefinition = z.infer<typeof FormFieldDefinitionSchema>;

export const ProviderFormSchemaScopeSchema = z.enum(['global', 'category']);
export type ProviderFormSchemaScope = z.infer<
  typeof ProviderFormSchemaScopeSchema
>;

export const ProviderFormSchemaStatusSchema = z.enum(['draft', 'published']);
export type ProviderFormSchemaStatus = z.infer<
  typeof ProviderFormSchemaStatusSchema
>;

export const ProviderFormSchemaBodySchema = z.object({
  scope: ProviderFormSchemaScopeSchema,
  categoryId: z.string().optional(),
  providerKinds: z.array(ProviderKindSchema).min(1),
  version: z.number().int().positive().default(1),
  status: ProviderFormSchemaStatusSchema.default('published'),
  sections: z.array(FormSectionSchema),
  fields: z.array(FormFieldDefinitionSchema),
});
export type ProviderFormSchemaBody = z.infer<
  typeof ProviderFormSchemaBodySchema
>;

export const ProviderFormSchemaSchema = ProviderFormSchemaBodySchema.extend({
  id: z.string().uuid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProviderFormSchema = z.infer<typeof ProviderFormSchemaSchema>;

export const ResolvedProviderFormSchemaSchema = z.object({
  sections: z.array(FormSectionSchema),
  fields: z.array(FormFieldDefinitionSchema),
  categoryIds: z.array(z.string()),
});
export type ResolvedProviderFormSchema = z.infer<
  typeof ResolvedProviderFormSchemaSchema
>;

export const ProviderServiceWorkflowSnapshotSchema = z.object({
  templateId: PilotServiceTemplateIdSchema,
  version: z.literal(1),
  categoryId: z.string(),
  revision: z.string().uuid(),
  schema: ResolvedProviderFormSchemaSchema,
});
export type ProviderServiceWorkflowSnapshot = z.infer<typeof ProviderServiceWorkflowSnapshotSchema>;

/**
 * Mobile forms hold numbers as text while the user types. Accept a numeric
 * string (commas/whitespace allowed) and coerce it to a number; an empty
 * string means "not provided". Anything else must already be a number.
 */
export function numberish<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess(value => {
    if (typeof value !== 'string') return value;
    const trimmed = value.replace(/[,\s]/g, '');
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : value;
  }, schema);
}

const optionalNumber = (schema: z.ZodNumber) => numberish(schema.optional());

export const ProviderLocationSchema = z.object({
  address: z.string().min(1),
  area: z.string().optional(),
  city: z.string().min(1),
  pincode: z.string().min(4),
  latitude: numberish(z.number().min(-90).max(90)),
  longitude: numberish(z.number().min(-180).max(180)),
  serviceRadiusKm: optionalNumber(z.number().positive()),
  pinConfirmed: z.boolean().optional(),
  addressDetails: z.string().trim().max(300).optional(),
});
export type ProviderLocation = z.infer<typeof ProviderLocationSchema>;

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const ProviderAvailabilitySchema = z.object({
  workingDays: z.array(z.string()).min(1),
  openingTime: clockTime,
  closingTime: clockTime,
  appointmentAvailable: z.boolean().optional(),
  deliveryAvailable: z.boolean().optional(),
});
export type ProviderAvailability = z.infer<typeof ProviderAvailabilitySchema>;

export const ProviderServicesSummarySchema = z.object({
  pricingStartsAt: optionalNumber(z.number().nonnegative()),
  durationMinutes: optionalNumber(z.number().int().min(5).max(480)),
  serviceArea: z.string().optional(),
  atLocation: z.boolean().optional(),
  homeVisit: z.boolean().optional(),
  online: z.boolean().optional(),
});
export type ProviderServicesSummary = z.infer<
  typeof ProviderServicesSummarySchema
>;

export const ProviderProfileSchema = z.object({
  logoMediaId: z.string().uuid().optional(),
  coverMediaIds: z.array(z.string().uuid()).max(10).optional(),
  introVideoMediaId: z.string().uuid().optional(),
  description: z.string().min(10),
  yearsInOperation: optionalNumber(z.number().int().nonnegative()),
});
export type ProviderProfile = z.infer<typeof ProviderProfileSchema>;

const optionalBusinessText = (schema: z.ZodString) => z.preprocess(value =>
  value === null || (typeof value === 'string' && !value.trim()) ? undefined : typeof value === 'string' ? value.trim() : value, schema.optional());
export const ProviderBusinessRegistrationSchema = z.object({
  legalBusinessName: optionalBusinessText(z.string().min(2).max(200)),
  registrationNumber: optionalBusinessText(z.string().min(2).max(80).regex(/^[A-Za-z0-9][A-Za-z0-9 ./_-]*$/)),
  gstin: optionalBusinessText(z.string().regex(/^[0-9A-Za-z]{15}$/, 'Enter a 15-character GSTIN.')),
});

export const ProviderApplicationCommonPayloadSchema = z
  .object({
    basic: z.object({
      providerName: z.string().min(1),
      contactPerson: z.string().min(1),
      mobile: z.string().min(8),
      email: z.string().email(),
    }),
    location: ProviderLocationSchema.partial().optional(),
    profile: ProviderProfileSchema,
    availability: ProviderAvailabilitySchema,
    services: ProviderServicesSummarySchema,
    registration: ProviderBusinessRegistrationSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.services.atLocation && !value.services.homeVisit && !value.services.online) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['services', 'atLocation'],
        message: 'Choose at least one way customers can book you',
      });
    }
    if (value.availability.closingTime <= value.availability.openingTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['availability', 'closingTime'],
        message: 'Closing time must be after opening time',
      });
    }
  });
export type ProviderApplicationCommonPayload = z.infer<
  typeof ProviderApplicationCommonPayloadSchema
>;

/**
 * A draft is saved while it is still incomplete (autosave), so every field
 * inside every section is optional. Types are still enforced, and numeric
 * strings are coerced to numbers. Completeness is checked at submit.
 */
export const ProviderApplicationDraftCommonPayloadSchema = z.object({
  basic: z
    .object({
      providerName: z.string(),
      contactPerson: z.string(),
      mobile: z.string(),
      email: z.string(),
    })
    .partial()
    .passthrough()
    .optional(),
  location: ProviderLocationSchema.extend({
    address: z.string(),
    city: z.string(),
    pincode: z.string(),
  })
    .partial()
    .passthrough()
    .optional(),
  profile: ProviderProfileSchema.partial()
    .extend({
      description: z.string().optional(),
      logoMediaId: z.string().uuid().optional(),
    })
    .passthrough()
    .optional(),
  availability: ProviderAvailabilitySchema.extend({
    workingDays: z.array(z.string()),
    openingTime: z.string().optional(),
    closingTime: z.string().optional(),
  })
    .partial()
    .passthrough()
    .optional(),
  services: ProviderServicesSummarySchema.partial().passthrough().optional(),
  registration: z.object({ legalBusinessName: optionalBusinessText(z.string().max(200)), registrationNumber: optionalBusinessText(z.string().max(80)), gstin: optionalBusinessText(z.string().max(30)) }).optional(),
});
export type ProviderApplicationDraftCommonPayload = z.infer<
  typeof ProviderApplicationDraftCommonPayloadSchema
>;

/**
 * Form-schema keys whose values live under a different contract key. Image
 * and video profile fields upload as public profile media and store media
 * ids (not application documents).
 */
export const PROVIDER_FORM_FIELD_ALIASES: Record<string, string> = {
  'profile.logo': 'profile.logoMediaId',
  'profile.coverImages': 'profile.coverMediaIds',
  'profile.introVideo': 'profile.introVideoMediaId',
};

export const CreateProviderApplicationRequestSchema = z.object({
  source: z.enum(['direct', 'influencer']).optional(),
  businessType: BusinessTypeSchema.optional(),
  resumeExisting: z.boolean().optional(),
});
export type CreateProviderApplicationRequest = z.infer<
  typeof CreateProviderApplicationRequestSchema
>;

export const UpdateProviderApplicationRequestSchema = z.object({
  workflowRevision: z.string().uuid().optional(),
  commonPayload: ProviderApplicationDraftCommonPayloadSchema.optional(),
  dynamicPayload: z.record(z.unknown()).optional(),
  aadhaarNumber: z.string().optional(),
});
export type UpdateProviderApplicationRequest = z.infer<
  typeof UpdateProviderApplicationRequestSchema
>;

export const SetProviderApplicationServicesRequestSchema = z.object({
  categoryIds: z.array(z.string()).length(1),
  useServiceWorkflow: z.boolean().optional(),
  workflowRevision: z.string().uuid().optional(),
});
export type SetProviderApplicationServicesRequest = z.infer<
  typeof SetProviderApplicationServicesRequestSchema
>;

export const SubmitProviderApplicationRequestSchema = z.object({
  workflowRevision: z.string().uuid().optional(),
  analyticsAttribution: OptionalAnalyticsAttributionSchema,
});

export const ProviderApplicationDocumentSchema = z.object({
  fieldKey: z.string(),
  mediaId: z.string().uuid(),
  label: z.string().optional(),
  uploadedAt: z.string().datetime(),
});
export type ProviderApplicationDocument = z.infer<
  typeof ProviderApplicationDocumentSchema
>;

export const ProviderCategoryLabelSchema = z.object({
  id: z.string(),
  name: z.string(),
  treeId: z.string().optional(),
});
export type ProviderCategoryLabel = z.infer<typeof ProviderCategoryLabelSchema>;

export const ProviderApplicationSummarySchema = z.object({
  source: z.enum(['direct', 'influencer']).optional(),
  isReferralAuthor: z.boolean().optional(),
  paymentStatus: z.enum(['not_required', 'required', 'verified']).optional(),
  businessPlanId: BusinessPlanIdSchema.nullable().optional(),
  paymentAmountPaise: z.number().int().nonnegative().optional(),
  visibility: z.enum(['private', 'public']).optional(),
  id: z.string().uuid(),
  businessName: z.string(),
  businessType: BusinessTypeSchema.nullable().optional(),
  revision: z.number().int().nonnegative().optional(),
  providerKind: ProviderKindSchema,
  status: ProviderApplicationStatusSchema,
  categoryIds: z.array(z.string()),
  categories: z.array(ProviderCategoryLabelSchema).optional(),
  submittedAt: z.string().datetime().nullable(),
  reviewedAt: z.string().datetime().nullable(),
  infoRequestMessage: z.string().nullable(),
  reviewNotes: z.string().nullable(),
  providerId: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProviderApplicationSummary = z.infer<
  typeof ProviderApplicationSummarySchema
>;

export const ProviderApplicationMissingItemSchema = z.object({
  key: z.string(),
  label: z.string(),
  sectionId: z.string(),
  reason: z.enum(['required', 'invalid', 'document', 'services']),
  message: z.string(),
});
export type ProviderApplicationMissingItem = z.infer<
  typeof ProviderApplicationMissingItemSchema
>;

/** Server-computed completeness: the same check that gates submit/approve. */
export const ProviderApplicationReadinessSchema = z.object({
  complete: z.boolean(),
  requiredCount: z.number().int().nonnegative(),
  completedCount: z.number().int().nonnegative(),
  missing: z.array(ProviderApplicationMissingItemSchema),
});
export type ProviderApplicationReadiness = z.infer<
  typeof ProviderApplicationReadinessSchema
>;

export const ProviderMediaPreviewSchema = z.object({
  mediaId: z.string().uuid(),
  kind: z.enum(['image', 'video', 'document']),
  filename: z.string().nullable(),
  /** Public URL for profile media; null for private KYC documents. */
  url: z.string().url().nullable(),
});
export type ProviderMediaPreview = z.infer<typeof ProviderMediaPreviewSchema>;

export const ProviderApplicationDetailSchema =
  ProviderApplicationSummarySchema.extend({
    shopDraft: ShopApplicationDraftSchema.nullable().optional(),
    commonPayload: ProviderApplicationDraftCommonPayloadSchema,
    dynamicPayload: z.record(z.unknown()),
    documents: z.array(ProviderApplicationDocumentSchema),
    aadhaarMasked: z.string().nullable().optional(),
    readiness: ProviderApplicationReadinessSchema.optional(),
    mediaPreviews: z.array(ProviderMediaPreviewSchema).optional(),
    workflow: ProviderServiceWorkflowSnapshotSchema.optional(),
  });
export type ProviderApplicationDetail = z.infer<
  typeof ProviderApplicationDetailSchema
>;

export const ProviderApplicationReviewActionSchema = z.enum([
  'approve',
  'reject',
  'request_changes',
]);
export type ProviderApplicationReviewAction = z.infer<
  typeof ProviderApplicationReviewActionSchema
>;

export const ProviderApplicationDecisionSchema = z.object({
  id: z.string().uuid(),
  action: ProviderApplicationReviewActionSchema,
  decidedAt: z.string().datetime(),
  reviewer: z.string().nullable(),
  message: z.string().nullable(),
});

export const ProviderApplicationAdminDetailSchema =
  ProviderApplicationDetailSchema.extend({
    allowedActions: z.array(ProviderApplicationReviewActionSchema),
    applicantName: z.string(),
    applicantPhone: z.string(),
    documents: z.array(
      ProviderApplicationDocumentSchema.extend({
        downloadUrl: z.string().url().nullable().optional(),
      }),
    ),
    aadhaarMasked: z.string().nullable(),
    decisions: z.array(ProviderApplicationDecisionSchema).optional(),
  });
export type ProviderApplicationAdminDetail = z.infer<
  typeof ProviderApplicationAdminDetailSchema
>;

/**
 * The only valid admin review transitions. Anything else is a 409.
 *   pending_review -> approved | changes_requested | rejected
 * Applicant transitions (not admin actions):
 *   draft | changes_requested -> pending_review (submit, when complete)
 *   rejected -> draft (reopen to fix and resubmit)
 */
export const PROVIDER_REVIEW_TRANSITIONS: Record<
  ProviderApplicationStatus,
  ProviderApplicationReviewAction[]
> = {
  draft: [],
  pending_review: ['approve', 'request_changes', 'reject'],
  changes_requested: [],
  approved: [],
  rejected: [],
  suspended: [],
  inactive: [],
};

export function allowedReviewActions(
  status: string,
): ProviderApplicationReviewAction[] {
  try {
    const normalized = normalizeProviderApplicationStatus(status);
    return PROVIDER_REVIEW_TRANSITIONS[normalized] ?? [];
  } catch {
    return [];
  }
}

/** Maps rows written by older releases onto the canonical public lifecycle. */
export function normalizeProviderApplicationStatus(
  status: string,
): ProviderApplicationStatus {
  if (status === 'submitted' || status === 'under_review') return 'pending_review';
  if (status === 'more_info_requested') return 'changes_requested';
  return ProviderApplicationStatusSchema.parse(status);
}

export const PROVIDER_APPLICANT_SUBMITTABLE_STATUSES: ProviderApplicationStatus[] =
  ['draft', 'changes_requested'];

export const ProviderApplicationReviewRequestSchema = z.object({
  action: ProviderApplicationReviewActionSchema,
  version: z.number().int().positive().safe().optional(),
  notes: z.string().max(2000).optional(),
  infoRequestMessage: z.string().max(2000).optional(),
});
export type ProviderApplicationReviewRequest = z.infer<
  typeof ProviderApplicationReviewRequestSchema
>;

export const ResolveFormSchemaQuerySchema = z.object({
  providerKind: ProviderKindSchema.optional(),
  categoryIds: z.union([z.string(), z.array(z.string())]),
});
export type ResolveFormSchemaQuery = z.infer<
  typeof ResolveFormSchemaQuerySchema
>;

/**
 * Upload size limits mirrored from the API's media validation.
 * Documents accept any MIME; logo/cover images accept any image MIME.
 */
export const PROVIDER_UPLOAD_LIMITS = {
  image: {
    maxBytes: 10 * 1024 * 1024,
    mimes: ['image/*'],
  },
  document: {
    maxBytes: 20 * 1024 * 1024,
    mimes: ['*/*'],
  },
  video: { maxBytes: 250 * 1024 * 1024, mimes: ['video/mp4'] },
} as const;

export const ProviderKycUploadRequestSchema = z.object({
  fieldKey: z.string().min(1).max(120),
  /**
   * `document` = private KYC document attached to the application.
   * `profile`  = public profile image/video whose media id is stored in the
   *              application payload (e.g. profile.logoMediaId).
   */
  purpose: z.enum(['document', 'profile']).default('document'),
  kind: z.enum(['image', 'document', 'video']),
  filename: z.string().min(1),
  contentType: z.string().min(1),
  byteSize: z.number().int().positive(),
});
export type ProviderKycUploadRequest = z.infer<
  typeof ProviderKycUploadRequestSchema
>;

// ---------------------------------------------------------------------------
// Approved businesses (marketplace + owner dashboard)
// ---------------------------------------------------------------------------

export const ServiceModeFlagsSchema = z.array(z.enum(['center', 'home', 'online']));

export const MarketplaceProviderCardSchema = z.object({
  reviewStatus: z.enum(['pending_review', 'approved']).optional(),
  id: z.string().uuid(),
  name: z.string(),
  providerKind: ProviderKindSchema,
  categoryIds: z.array(z.string()),
  matchedCategoryId: z.string().optional(),
  serviceDetails: PilotServiceDetailsSchema.optional(),
  categories: z.array(
    ProviderCategoryLabelSchema.extend({ actionType: z.string().nullable() }),
  ),
  city: z.string().nullable(),
  area: z.string().nullable(),
  description: z.string().nullable(),
  priceFrom: z.number().nullable(),
  avatarUrl: z.string().url().nullable(),
  coverUrl: z.string().url().nullable(),
  introVideoUrl: z.string().url().nullable().optional(),
  distanceKm: z.number().nonnegative().optional(),
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
  pincode: z.string().nullable().optional(),
  temporarilyUnavailable: z.boolean().optional(),
  rating: z.number().optional(),
  reviewCount: z.number().optional(),
  modes: ServiceModeFlagsSchema,
  workingDays: z.array(z.string()),
  openingTime: z.string().nullable(),
  closingTime: z.string().nullable(),
  verified: z.boolean(),
  createdAt: z.string().datetime(),
});
export type MarketplaceProviderCard = z.infer<typeof MarketplaceProviderCardSchema>;

export const MarketplaceProviderListQuerySchema = z.object({
  q: z.string().max(100).optional(),
  categoryId: z.string().max(120).optional(),
  treeId: z.string().max(60).optional(),
  city: z.string().max(80).optional(),
  limit: z.coerce.number().int().positive().max(50).optional(),
  offset: z.coerce.number().int().nonnegative().max(1000).optional(),
});
export type MarketplaceProviderListQuery = z.infer<
  typeof MarketplaceProviderListQuerySchema
>;

export const ProviderBusinessServiceSchema = z.object({
  categoryId: z.string(),
  name: z.string(),
  pricingStartsAt: z.number().nullable(),
});

export const ProviderBusinessSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  providerKind: ProviderKindSchema,
  status: z.string(),
  role: z.string(),
  applicationId: z.string().uuid().nullable(),
  avatarUrl: z.string().url().nullable(),
  categories: z.array(ProviderCategoryLabelSchema),
  counts: z.object({
    services: z.number().int().nonnegative(),
    upcomingBookings: z.number().int().nonnegative(),
    totalBookings: z.number().int().nonnegative(),
  }),
  createdAt: z.string().datetime(),
});
export type ProviderBusinessSummary = z.infer<
  typeof ProviderBusinessSummarySchema
>;

export const ProviderBusinessBookingSchema = z.object({
  id: z.string().uuid(),
  status: z.string(),
  serviceTitle: z.string(),
  customerName: z.string(),
  startsAt: z.string().datetime(),
  serviceMode: z.string(),
  amount: z.number().nullable(),
});

export const ProviderBusinessDetailSchema = ProviderBusinessSummarySchema.extend({
  profile: z.object({
    description: z.string().nullable(),
    contactPerson: z.string().nullable(),
    mobile: z.string().nullable(),
    email: z.string().nullable(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    area: z.string().nullable(),
    pricingStartsAt: z.number().nullable(),
    workingDays: z.array(z.string()),
    openingTime: z.string().nullable(),
    closingTime: z.string().nullable(),
    modes: ServiceModeFlagsSchema,
  }),
  services: z.array(ProviderBusinessServiceSchema),
  upcomingBookings: z.array(ProviderBusinessBookingSchema),
});
export type ProviderBusinessDetail = z.infer<typeof ProviderBusinessDetailSchema>;

export const UpdateProviderBusinessRequestSchema = z
  .object({
    description: z.string().max(2000).optional(),
    contactPerson: z.string().min(1).max(120).optional(),
    mobile: z.string().min(8).max(20).optional(),
    email: z.string().email().optional(),
    pricingStartsAt: numberish(z.number().nonnegative().optional()),
    openingTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    closingTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  })
  .strict();
export type UpdateProviderBusinessRequest = z.infer<
  typeof UpdateProviderBusinessRequestSchema
>;

export const MobileRoleSchema = z.enum(['service_provider']);
export type MobileRole = z.infer<typeof MobileRoleSchema>;
