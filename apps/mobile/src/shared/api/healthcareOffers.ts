import { useQuery } from '@tanstack/react-query';
import type { HealthcareOffer, HealthcareOfferSearch } from '@anticlock/contracts';
import { useAuth } from '@/shared/context/AuthProvider';
import { ApiError, apiRequest } from './client';
import { isApiEnabled } from './config';

export type { HealthcareOffer } from '@anticlock/contracts';

export function useHealthcareOffers({
  enabled = true,
  search,
  ...scope
}: HealthcareOfferSearch & { enabled?: boolean }) {
  const { user } = useAuth();
  const filters = { ...scope, search: search?.trim().slice(0, 200) || undefined };
  const scopeAvailable = !!(filters.district || filters.locality ||
    (filters.latitude != null && filters.longitude != null));
  return useQuery({
    queryKey: ['healthcare-offers', user?.id ?? null, filters],
    enabled: enabled && isApiEnabled && scopeAvailable,
    meta: { persist: false },
    staleTime: 0,
    queryFn: async ({ signal }) => {
      try {
        const { offers } = await apiRequest<{ offers: HealthcareOffer[] }>(
          '/v1/service-directory/offers/search',
          { method: 'POST', body: JSON.stringify(filters), signal },
        );
        return offers;
      } catch (error) {
        // Older API deployments have no healthcare offers endpoint yet.
        if (error instanceof ApiError && error.status === 404) return [];
        throw error;
      }
    },
  });
}
