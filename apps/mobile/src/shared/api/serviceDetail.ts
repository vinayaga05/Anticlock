import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { ServiceDetailSchema } from '@anticlock/contracts';
import { apiRequest } from './client';
import { isApiEnabled } from './config';

export function useServiceDetail(categoryId: string | undefined) {
  const focused = useIsFocused();
  const query = useQuery({
    queryKey: ['catalog', 'service-detail', categoryId],
    enabled: isApiEnabled && Boolean(categoryId) && focused,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
    queryFn: async ({ signal }) => {
      if (!isApiEnabled || !categoryId) return null;
      const response = await apiRequest<{ data: unknown }>(
        `/v1/catalog/categories/${encodeURIComponent(categoryId)}`,
        { signal },
      );
      return ServiceDetailSchema.parse(response.data);
    },
  });

  const confirmed =
    focused &&
    query.isFetchedAfterMount &&
    query.isSuccess &&
    !query.isFetching;
  const detail = query.data;
  return {
    ad: confirmed && detail && detail.id === categoryId ? detail.ad : null,
    refetch: query.refetch,
    isRefetching: query.isRefetching,
  };
}
