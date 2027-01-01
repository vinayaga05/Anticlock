import type { ShopDirectoryProduct, ShopGoogleDetails } from '@anticlock/contracts';
import { apiFetch } from '@/lib/api';

export type Kind = 'shop' | 'service';
export type CategoryOption = { value: string; label: string };
export type Options = { districts: string[]; categories: CategoryOption[] };
export type Filters = {
  q: string;
  district: string;
  category: string;
  visibility: 'all' | 'visible' | 'hidden';
};

export type ListingFields = {
  name: string;
  category: string;
  district: string;
  city: string | null;
  locality: string | null;
  ward: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  openingHours: string | null;
  sourceName: string;
  sourceUrl: string;
  license: string | null;
  visible: boolean;
  tamilName?: string | null;
  subcategory?: string | null;
  serviceCategoryIds?: string[];
  merchantProducts?: ShopDirectoryProduct[];
};

export type ListingDraft = ListingFields & {
  sourceObservedAt?: string | null;
  sourceKey?: string;
  districtCode?: string | null;
  wardCode?: string | null;
  approximate?: boolean;
};

export type Listing = Omit<ListingFields, 'district'> & {
  id: string;
  version: string;
  kind: Kind;
  district: string | null;
  serviceKind?: 'business' | 'practice' | null;
  googleChecked?: boolean;
  googleMatched?: boolean;
  googleDetails?: ShopGoogleDetails | null;
};

export type ListingPage = {
  entries: Listing[];
  total: number;
};

export const managementPath = '/admin/directory-management';
export const managementKey = ['admin', 'directory-management'] as const;

export function directoryOptions(kind: Kind, signal: AbortSignal) {
  return apiFetch<Options>(listingPath(kind) + '/options', { signal });
}

export function listPath(kind: Kind, filters: Filters, limit: number, offset: number) {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  return `${managementPath}/${kind}?${params}`;
}

export function listingPath(kind: Kind, id?: string) {
  return `${managementPath}/${kind}${id ? '/' + encodeURIComponent(id) : ''}`;
}

export function errorLabel(error: unknown) {
  return error instanceof Error ? error.message : 'The request failed. Try again.';
}
