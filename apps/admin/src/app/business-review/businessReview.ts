import { BUSINESS_PLANS, type BusinessPlanId } from '@anticlock/contracts';

export const reviewStatuses = {
  draft: 'Draft',
  pending_review: 'Pending admin review',
  approved: 'Admin approved',
  changes_requested: 'Changes requested',
  rejected: 'Rejected',
  unpublished: 'Unpublished',
} as const;

export const reviewActions = {
  approve: 'Approve',
  request_changes: 'Request changes',
  reject: 'Reject',
  unpublish: 'Unpublish',
} as const;

export type ReviewStatus = keyof typeof reviewStatuses;
export type ReviewAction = keyof typeof reviewActions;

export type BusinessReviewRow = {
  id: string;
  name: string;
  source: 'direct' | 'influencer';
  ownerName?: string | null;
  influencerName?: string | null;
  ownerStatus: 'selected' | 'pending' | 'accepted' | 'declined' | 'expired' | 'revoked' | 'not_required';
  influencerStatus: 'pending' | 'confirmed' | 'not_required';
  paymentStatus: 'not_required' | 'required' | 'verified';
  businessPlanId?: BusinessPlanId | null;
  paymentAmountPaise: number;
  visibility: 'private' | 'public';
  reviewStatus: ReviewStatus;
  version: number;
  updatedAt: string;
};

export type BusinessReviewDetail = BusinessReviewRow & {
  details: Record<string, unknown>;
  duplicates: { id: string; name: string; reason: string; exact?: boolean }[];
  history: { id: string; reviewer: string | null; action: ReviewAction; reason: string | null; createdAt: string }[];
  allowedActions: ReviewAction[];
  blockers: string[];
};

export type Paginated<T> = { data: T[]; nextOffset: number | null };

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const formatMoney = (paise: number) => money.format(paise / 100);
export const formatDate = (value: string) => new Date(value).toLocaleString('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

export function statusTone(status: ReviewStatus) {
  if (status === 'approved') return 'success';
  if (status === 'rejected' || status === 'unpublished') return 'danger';
  if (status === 'pending_review' || status === 'changes_requested') return 'warning';
  return undefined;
}

export function readableStatus(value: string) {
  const spaced = value.replaceAll('_', ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function paymentLabel(row: BusinessReviewRow) {
  if (row.paymentStatus === 'not_required') return 'No fee required';
  const label = row.businessPlanId ? BUSINESS_PLANS[row.businessPlanId].name + ' · ' : '';
  const amount = label + formatMoney(row.paymentAmountPaise);
  return row.paymentStatus === 'verified' ? `Verified · ${amount}` : `Waiting for payment · ${amount}`;
}
