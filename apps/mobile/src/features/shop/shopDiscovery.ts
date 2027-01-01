import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  Product,
  ShopDiscoveryResponse,
  ShopDirectoryOptions,
  ShopDirectoryPage,
  ShopGoogleDetails,
  ShopLocalitiesResponse,
} from '@anticlock/contracts';
import { apiRequest } from '@/shared/api/client';
import { isApiEnabled } from '@/shared/api/config';
import type { ProfileRef } from '@/shared/api/profileFollows';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { storage } from '@/shared/services/storage';
import type { ShopProductCardItem } from './components/ShopProductCard';

export type ShopCondition = 'new' | 'used';
export type ShopArea = {
  placeId?: string;
  district?: string;
  city?: string;
  area?: string;
  latitude?: number;
  longitude?: number;
};

type DiscoveryFilters = ShopArea & {
  search?: string;
  categoryId?: string;
  condition?: ShopCondition;
  providerId?: string;
  limit?: number;
  maxPrice?: number;
  productSort?: 'low' | 'high';
};

export function useShopProfile() {
  const { active } = useActiveProfile();
  const viewer: ProfileRef | undefined = active
    ? { id: active.id, type: identityProfileType(active) }
    : undefined;
  return { active, viewer };
}

function discoveryParams(viewer?: ProfileRef) {
  return viewer
    ? new URLSearchParams({
        viewerProfileId: viewer.id,
        viewerProfileType: viewer.type,
      })
    : new URLSearchParams();
}

export function useShopDiscovery(
  filters: DiscoveryFilters,
  viewer?: ProfileRef,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: ['shop-discovery', viewer?.type, viewer?.id, filters],
    initialPageParam: undefined as string | undefined,
    enabled: isApiEnabled && enabled,
    staleTime: 25_000,
    queryFn: async ({ pageParam }) => {
      const params = discoveryParams(viewer);
      for (const [key, value] of Object.entries(filters)) {
        if (key !== 'placeId' && value != null && value !== '') params.set(key, String(value));
      }
      if (pageParam) params.set('productCursor', pageParam);
      return apiRequest<ShopDiscoveryResponse>(`/v1/shop/discovery?${params}`);
    },
    getNextPageParam: (lastPage, _pages, _, pageParams) =>
      lastPage.nextProductCursor &&
      !pageParams.includes(lastPage.nextProductCursor)
        ? lastPage.nextProductCursor
        : undefined,
  });
}

export function useShopCategories() {
  return useQuery({
    queryKey: ['shop-directory-options'],
    enabled: isApiEnabled,
    staleTime: 10 * 60_000,
    queryFn: ({ signal }) =>
      apiRequest<ShopDirectoryOptions>('/v1/shop/directory/options', {
        signal,
      }),
    select: options => options.categories,
  });
}

export function useShopDirectory(
  area: ShopArea,
  search: string,
  filter: string,
  enabled: boolean,
) {
  const params = new URLSearchParams();
  if (area.latitude != null && area.longitude != null) {
    params.set('latitude', String(area.latitude));
    params.set('longitude', String(area.longitude));
  } else {
    if (area.district) params.set('district', area.district);
    else if (area.city) params.set('city', area.city);
    const locality = area.area ?? (area.district && area.city !== area.district ? area.city : undefined);
    if (locality) params.set('area', locality);
  }
  if (search) params.set('search', search);
  if (filter === 'online') params.set('products', 'available');
  else if (filter) params.set('category', filter);
  return useInfiniteQuery({
    queryKey: ['shop-directory', params.toString()],
    initialPageParam: 0,
    enabled: isApiEnabled && enabled,
    staleTime: 60_000,
    queryFn: ({ pageParam, signal }) =>
      apiRequest<ShopDirectoryPage>(
        `/v1/shop/directory?${params}&offset=${pageParam}`,
        { signal },
      ),
    getNextPageParam: page =>
      page.offset + page.limit < page.total
        ? page.offset + page.limit
        : undefined,
  });
}

// Only the visible card and its open detail observe this live response. Never
// merge it into the directory page or the persisted query cache.
export function useShopGoogle(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['shop-directory-google', id],
    enabled: isApiEnabled && enabled,
    queryFn: ({ signal }) =>
      apiRequest<ShopGoogleDetails | null>(
        `/v1/shop/directory/${encodeURIComponent(id)}/google`,
        { signal },
      ),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { persist: false },
  }).data;
}

export function useShopLocalities(
  search: string,
  viewer: ProfileRef | undefined,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['shop-localities', viewer?.type, viewer?.id, search],
    enabled: isApiEnabled && enabled,
    staleTime: 60_000,
    queryFn: () => {
      const params = discoveryParams(viewer);
      if (search) params.set('search', search);
      return apiRequest<ShopLocalitiesResponse>(
        `/v1/shop/localities?${params}`,
      );
    },
  });
}

export function useShopSearch(term: string) {
  const [search, setSearch] = useState(term.trim());
  useEffect(() => {
    const timer = setTimeout(() => setSearch(term.trim()), 250);
    return () => clearTimeout(timer);
  }, [term]);
  return term.trim() ? search : '';
}

const locationKey = 'shop-manual-locality-v1';

export function loadShopArea(): ShopArea {
  const raw = storage.getString(locationKey);
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as ShopArea | null;
    return {
      placeId: typeof value?.placeId === 'string' ? value.placeId : undefined,
      district:
        typeof value?.district === 'string' ? value.district : undefined,
      city: typeof value?.city === 'string' ? value.city : undefined,
      area: typeof value?.area === 'string' ? value.area : undefined,
    };
  } catch {
    return {};
  }
}

export function saveShopArea(area: ShopArea) {
  if (area.latitude != null && area.longitude != null) return;
  if (area.city || area.area)
    storage.set(
      locationKey,
      JSON.stringify({
        placeId: area.placeId,
        city: area.city,
        area: area.area,
        district: area.district,
      }),
    );
  else storage.remove(locationKey);
}

export function shopAreaLabel(area: ShopArea) {
  return [area.area, area.city].filter(Boolean).join(', ');
}

export function shopHours(
  openingTime?: string | null,
  closingTime?: string | null,
) {
  return openingTime && closingTime
    ? `${openingTime.slice(0, 5)} – ${closingTime.slice(0, 5)}`
    : undefined;
}

export function shopStorefrontLink(providerId: string) {
  return `https://site.anticlock.online/shop/store/${encodeURIComponent(
    providerId,
  )}`;
}

export function mapApiProductToCard(product: Product): ShopProductCardItem {
  const condition = product.metadata?.condition;
  return {
    id: product.id,
    categoryId: product.categoryId,
    name: product.name,
    description: product.description,
    price: product.price / 100,
    compareAtPrice: product.compareAtPrice
      ? product.compareAtPrice / 100
      : undefined,
    inventory: product.inventory,
    seller: product.publisher?.displayName ?? 'Knock Shop',
    imageUrl:
      product.images?.find(image => image.kind !== 'video')?.url ??
      product.images?.[0]?.thumbnailUrl ??
      undefined,
    isTestProduct: product.metadata?.isTestProduct === true,
    condition:
      condition === 'new' || condition === 'used' ? condition : undefined,
  };
}
