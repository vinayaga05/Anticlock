import type { ExploreReviewRequest, Product } from '@anticlock/contracts';

export const STATUS_LABELS: Record<Product['reviewStatus'], string> = {
  draft: 'Draft',
  pending_review: 'Pending review',
  changes_requested: 'Changes requested',
  approved: 'Approved',
  rejected: 'Rejected',
  suspended: 'Suspended',
  archived: 'Archived',
};

export const REVIEW_FILTERS = [
  'pending_review',
  'changes_requested',
  'approved',
  'rejected',
  'suspended',
  'archived',
  'draft',
  'all',
] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];
export type ReviewAction = ExploreReviewRequest['action'];

export const ACTION_LABELS: Record<ReviewAction, string> = {
  approve: 'Approve',
  request_changes: 'Request changes',
  reject: 'Reject',
  suspend: 'Suspend',
  restore: 'Restore',
  archive: 'Archive',
};

export function actionOptions(product: Product): ReviewAction[] {
  if (!product.ownerMobileUserId) return [];
  if (product.reviewStatus === 'pending_review') return ['approve', 'request_changes', 'reject'];
  if (product.reviewStatus === 'approved') return ['suspend', 'archive'];
  if (product.reviewStatus === 'suspended') return ['restore', 'archive'];
  return [];
}

export function statusFilter(value: string | null): ReviewFilter {
  return REVIEW_FILTERS.find((filter) => value === filter) ?? 'pending_review';
}

export function reviewQuery(status: ReviewFilter, search: string) {
  const params = new URLSearchParams({ status });
  if (search) params.set('q', search);
  return params.toString();
}

export function formatPrice(paise: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
}

export function audienceLabel(product: Product) {
  return product.requestedVisibility === 'public' ? 'Public' : 'Followers only';
}

export function appVisibility(product: Product) {
  if (product.status === 'published') {
    return product.requestedVisibility === 'public'
      ? 'Visible in Shop and Explore for eligible shoppers.'
      : 'Visible to eligible followers in Explore.';
  }
  if (product.reviewStatus === 'pending_review' && product.requestedVisibility === 'followers_only') {
    return 'Visible to eligible followers in Explore while review is pending.';
  }
  return 'Hidden from shoppers. The seller can view it in My products.';
}

export function actionEffect(action: ReviewAction, product: Product) {
  switch (action) {
    case 'approve':
    case 'restore':
      return product.requestedVisibility === 'public'
        ? 'Show this product in Shop and Explore for eligible shoppers.'
        : 'Show this product to eligible followers in Explore.';
    case 'request_changes':
      return 'Hide this product from shoppers and send the seller your feedback.';
    case 'reject':
      return 'Hide this product from shoppers and send the seller your reason.';
    case 'suspend':
    case 'archive':
      return 'Remove this product from Shop and Explore for shoppers.';
  }
}
