import type { ProviderServiceWorkflowSnapshot, BusinessType, ShopApplicationDraft } from '@anticlock/contracts';
export type { FormFieldDefinition, FormFieldType, FormSection, ResolvedProviderFormSchema } from '@anticlock/contracts';

export type ProviderKind = 'business' | 'individual';

export type ProviderApplicationStatus =
  | 'draft'
  | 'pending_review'
  | 'changes_requested'
  | 'approved'
  | 'rejected'
  | 'suspended'
  | 'inactive';

export type ProviderApplicationDocument = {
  fieldKey: string;
  mediaId: string;
  label?: string;
  uploadedAt: string;
};

export type ProviderCategoryLabel = { id: string; name: string; treeId?: string };

export type ProviderApplicationMissingItem = {
  key: string;
  label: string;
  sectionId: string;
  reason: 'required' | 'invalid' | 'document' | 'services';
  message: string;
};

export type ProviderApplicationReadiness = {
  complete: boolean;
  requiredCount: number;
  completedCount: number;
  missing: ProviderApplicationMissingItem[];
};

export type ProviderMediaPreview = {
  mediaId: string;
  kind: 'image' | 'video' | 'document';
  filename: string | null;
  url: string | null;
};

export type ProviderApplicationDetail = {
  businessType?: BusinessType | null;
  revision?: number;
  shopDraft?: ShopApplicationDraft | null;
  id: string;
  businessName: string;
  providerKind: ProviderKind;
  source?: 'direct' | 'influencer';
  isReferralAuthor?: boolean;
  paymentStatus?: 'not_required' | 'required' | 'verified';
  businessPlanId?: import('@anticlock/contracts').BusinessPlanId | null;
  paymentAmountPaise?: number;
  visibility?: 'private' | 'public';
  status: ProviderApplicationStatus;
  categoryIds: string[];
  categories?: ProviderCategoryLabel[];
  submittedAt: string | null;
  reviewedAt: string | null;
  infoRequestMessage: string | null;
  reviewNotes: string | null;
  providerId: string | null;
  createdAt: string;
  updatedAt: string;
  commonPayload: Record<string, unknown>;
  dynamicPayload: Record<string, unknown>;
  documents: ProviderApplicationDocument[];
  aadhaarMasked?: string | null;
  readiness?: ProviderApplicationReadiness;
  mediaPreviews?: ProviderMediaPreview[];
  workflow?: ProviderServiceWorkflowSnapshot;
};

export type ProviderApplicationSummary = Omit<
  ProviderApplicationDetail,
  | 'commonPayload'
  | 'dynamicPayload'
  | 'documents'
  | 'aadhaarMasked'
  | 'readiness'
  | 'mediaPreviews'
  | 'workflow'
>;

export type ServiceModeFlag = 'center' | 'home' | 'online';

/** Approved business card from GET /v1/marketplace/providers. */
export type MarketplaceProviderCard = {
  id: string;
  name: string;
  providerKind: ProviderKind;
  categoryIds: string[];
  categories: Array<ProviderCategoryLabel & { actionType: string | null }>;
  city: string | null;
  area: string | null;
  description: string | null;
  priceFrom: number | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  introVideoUrl?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  pincode?: string | null;
  temporarilyUnavailable?: boolean;
  rating?: number;
  reviewCount?: number;
  modes: ServiceModeFlag[];
  workingDays: string[];
  openingTime: string | null;
  closingTime: string | null;
  verified: boolean;
  createdAt: string;
};

export type ProviderBusinessSummary = {
  id: string;
  name: string;
  providerKind: ProviderKind;
  status: string;
  role: string;
  applicationId: string | null;
  avatarUrl: string | null;
  categories: ProviderCategoryLabel[];
  counts: { services: number; upcomingBookings: number; totalBookings: number };
  createdAt: string;
};

export type ProviderBusinessDetail = ProviderBusinessSummary & {
  profile: {
    description: string | null;
    contactPerson: string | null;
    mobile: string | null;
    email: string | null;
    address: string | null;
    city: string | null;
    area: string | null;
    pricingStartsAt: number | null;
    workingDays: string[];
    openingTime: string | null;
    closingTime: string | null;
    modes: ServiceModeFlag[];
  };
  services: { categoryId: string; name: string; pricingStartsAt: number | null }[];
  upcomingBookings: {
    id: string;
    status: string;
    serviceTitle: string;
    customerName: string;
    startsAt: string;
    serviceMode: string;
    amount: number | null;
  }[];
};

export type UpdateProviderBusinessRequest = {
  description?: string;
  contactPerson?: string;
  mobile?: string;
  email?: string;
  pricingStartsAt?: number;
  openingTime?: string;
  closingTime?: string;
};

export type { CreateProviderApplicationRequest } from '@anticlock/contracts';

export type UpdateProviderApplicationRequest = {
  commonPayload?: Record<string, unknown>;
  dynamicPayload?: Record<string, unknown>;
  aadhaarNumber?: string;
  workflowRevision?: string;
};

export type SetProviderApplicationServicesRequest = {
  categoryIds: string[];
  useServiceWorkflow?: boolean;
  workflowRevision?: string;
};
