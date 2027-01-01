import type { ProviderApplicationStatus, ProviderApplicationSummary } from '@anticlock/contracts';

export const providerStatusLabels: Record<ProviderApplicationStatus, string> = {
  draft: 'Draft',
  pending_review: 'Pending review',
  changes_requested: 'Changes requested',
  approved: 'Approved',
  rejected: 'Rejected',
  suspended: 'Suspended',
  inactive: 'Inactive',
};

export const providerFilters = [
  'all',
  'pending_review',
  'changes_requested',
  'approved',
  'rejected',
] as const;

type ProviderFilter = (typeof providerFilters)[number];

export function readProviderFilter(status?: string | null): ProviderFilter {
  return providerFilters.find(filter => filter === status) ?? 'all';
}

export function providerUrl({
  status,
  query,
  id,
}: {
  status?: string | null;
  query?: string | null;
  id?: string;
}) {
  const params = new URLSearchParams();
  const filter = readProviderFilter(status);
  if (filter !== 'all') params.set('status', filter);
  if (typeof query === 'string' && query.trim()) params.set('q', query.trim());
  const search = params.toString();
  return `/providers${id ? `/${encodeURIComponent(id)}` : ''}${search ? `?${search}` : ''}`;
}

export function providerCategory(application: ProviderApplicationSummary) {
  if (application.businessType === 'ECOMMERCE_SELLER') return 'E-commerce seller';
  return application.categories?.map(category => category.name).join(', ') ||
    application.categoryIds.join(', ') ||
    'Not provided';
}
