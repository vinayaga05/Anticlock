import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  Product,
  ProductListResponse,
  Order,
  OrderListResponse,
  CreateOrderRequest,
  CancelOrderRequest,
  CreateUserProductRequest,
  ProductCategory,
  UpdateUserProductRequest,
} from '@anticlock/contracts';
import { apiRequest } from './client';
import type { PublisherProfileType } from '@/shared/publishing/publisherSelection';

type Viewer = { id: string; type: PublisherProfileType } | undefined;

function invalidateProductListings(client: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    client.invalidateQueries({ queryKey: ['products'] }),
    client.invalidateQueries({ queryKey: ['shop-merchant-catalog'] }),
    client.invalidateQueries({ queryKey: ['shop-discovery'] }),
  ]);
}

export function useProductsQuery(categoryId?: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['products', categoryId],
    enabled: options.enabled !== false,
    queryFn: async ({ signal }) => {
      // Shop filters/sorts locally, so expose a complete catalog instead of the
      // server's default first page. Only one bounded request runs at a time.
      const products = new Map<string, Product>();
      const cursors = new Set<string>();
      let cursor: string | null = null;
      do {
        if (signal.aborted) throw shopQueryCancelled();
        const params = new URLSearchParams({ limit: '100' });
        if (categoryId) params.set('categoryId', categoryId);
        if (cursor) params.set('cursor', cursor);
        const controller = new AbortController();
        const cancel = () => controller.abort();
        signal.addEventListener('abort', cancel, { once: true });
        // apiRequest uses a supplied signal in place of its own timeout signal.
        const deadline = setTimeout(cancel, 20_000);
        let response: ProductListResponse;
        try {
          response = await apiRequest<ProductListResponse>(
            `/v1/shop/products?${params.toString()}`,
            { signal: controller.signal },
          );
        } finally {
          clearTimeout(deadline);
          signal.removeEventListener('abort', cancel);
        }
        if (signal.aborted) throw shopQueryCancelled();
        for (const product of response.products) {
          if (!products.has(product.id)) products.set(product.id, product);
        }
        cursor = response.nextCursor;
        if (cursor && cursors.has(cursor)) {
          throw new Error('Could not load the complete product catalog. Please try again.');
        }
        if (cursor) cursors.add(cursor);
      } while (cursor);
      return { products: [...products.values()], nextCursor: null };
    },
  });
}

function shopQueryCancelled() {
  const error = new Error('Product loading was cancelled.');
  error.name = 'AbortError';
  return error;
}

export function useExploreProductsQuery(options: {
  categoryId?: string;
  search?: string;
  following?: boolean;
  maxPrice?: number;
  viewer?: Viewer;
} = {}) {
  return useQuery({
    queryKey: ['products', 'explore', options],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (options.categoryId) params.set('categoryId', options.categoryId);
      if (options.search) params.set('search', options.search);
      if (options.following) params.set('following', 'true');
      if (options.maxPrice != null) params.set('maxPrice', String(options.maxPrice));
      if (options.viewer) {
        params.set('viewerProfileId', options.viewer.id);
        params.set('viewerProfileType', options.viewer.type);
      }
      params.set('limit', '50');
      return apiRequest<ProductListResponse>(`/v1/shop/products/explore?${params}`);
    },
  });
}

export function useProductCategoriesQuery(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['products', 'categories'],
    enabled: options.enabled !== false,
    queryFn: async () => {
      const response = await apiRequest<{ categories: ProductCategory[] }>('/v1/shop/categories');
      return response.categories;
    },
  });
}

export function useMyProductsQuery() {
  return useQuery({
    queryKey: ['products', 'mine'],
    queryFn: async () => apiRequest<ProductListResponse>('/v1/shop/products/mine'),
  });
}

export function useShopMerchantCatalogQuery(providerId: string | undefined, userId: string | undefined, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['shop-merchant-catalog', userId, providerId],
    enabled: Boolean(enabled && providerId && userId && userId !== 'temporary-guest'),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const base = `/v1/shop/merchant/${encodeURIComponent(providerId ?? '')}/products`;
      return apiRequest<ProductListResponse>(pageParam ? `${base}?cursor=${encodeURIComponent(pageParam)}` : base, { signal });
    },
    getNextPageParam: (page, _pages, _param, params) =>
      page.nextCursor && !params.includes(page.nextCursor) ? page.nextCursor : undefined,
  });
}

export function useSavedProductsQuery(viewer?: Viewer) {
  return useQuery({
    queryKey: ['products', 'saved', viewer],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (viewer) {
        params.set('viewerProfileId', viewer.id);
        params.set('viewerProfileType', viewer.type);
      }
      return apiRequest<ProductListResponse>(
        `/v1/shop/products/saved${params.toString() ? `?${params}` : ''}`,
      );
    },
  });
}

export function useCreateUserProductMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (request: CreateUserProductRequest) => {
      const response = await apiRequest<{ product: Product }>('/v1/shop/products', {
        method: 'POST',
        body: JSON.stringify(request),
      });
      return response.product;
    },
    onSuccess: () => invalidateProductListings(client),
  });
}

export function useUpdateUserProductMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, update }: { id: string; update: UpdateUserProductRequest }) => {
      const response = await apiRequest<{ product: Product }>(`/v1/shop/products/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(update),
      });
      return response.product;
    },
    onSuccess: product => {
      client.setQueryData(['products', product.id], product);
      return invalidateProductListings(client);
    },
  });
}

export function useSubmitUserProductMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const response = await apiRequest<{ product: Product }>(`/v1/shop/products/${id}/submit`, {
        method: 'POST',
      });
      return response.product;
    },
    onSuccess: () => invalidateProductListings(client),
  });
}

export function useProductQuery(productId: string, viewer?: Viewer) {
  return useQuery({
    queryKey: ['products', productId, viewer],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (viewer) {
        params.set('viewerProfileId', viewer.id);
        params.set('viewerProfileType', viewer.type);
      }
      const response = await apiRequest<{ product: Product }>(
        `/v1/shop/products/${productId}${params.toString() ? `?${params}` : ''}`,
      );
      return response.product;
    },
    enabled: !!productId,
  });
}

export function useManageUserProductMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'archive' | 'delete' }) => {
      if (action === 'archive') {
        const response = await apiRequest<{ product: Product }>(`/v1/shop/products/${id}/archive`, { method: 'POST' });
        return response.product;
      }
      await apiRequest<{ success: true }>(`/v1/shop/products/${id}`, { method: 'DELETE' });
      return null;
    },
    onSuccess: () => invalidateProductListings(client),
  });
}

export function useSaveProductMutation(viewer?: Viewer) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, saved }: { id: string; saved: boolean }) => {
      const params = new URLSearchParams();
      if (viewer) {
        params.set('viewerProfileId', viewer.id);
        params.set('viewerProfileType', viewer.type);
      }
      const response = await apiRequest<{ product: Product }>(
        `/v1/shop/products/${id}/save${params.toString() ? `?${params}` : ''}`,
        { method: saved ? 'POST' : 'DELETE' },
      );
      return response.product;
    },
    onSuccess: product => {
      const detailKey = ['products', product.id];
      const savedKey = ['products', 'saved'];
      client.setQueriesData<Product>({ queryKey: detailKey }, current =>
        current?.id === product.id ? { ...current, viewerHasSaved: product.viewerHasSaved } : current,
      );
      const withoutProduct = (current: ProductListResponse) =>
        current.products.filter(item => item.id !== product.id);
      if (product.viewerHasSaved) {
        client.setQueryData<ProductListResponse>([...savedKey, viewer], current =>
          current ? { ...current, products: [product, ...withoutProduct(current)] } : undefined,
        );
      } else {
        client.setQueriesData<ProductListResponse>({ queryKey: savedKey }, current =>
          current ? { ...current, products: withoutProduct(current) } : undefined,
        );
      }
      client.invalidateQueries({ queryKey: detailKey });
      client.invalidateQueries({ queryKey: ['products', 'explore'] });
      client.invalidateQueries({ queryKey: savedKey });
    },
  });
}

export function useOrdersQuery(status?: string) {
  return useQuery({
    queryKey: ['orders', status],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (status) params.set('status', status);

      const response = await apiRequest<OrderListResponse>(
        `/v1/shop/orders?${params.toString()}`,
      );
      return response;
    },
  });
}

export function useOrderQuery(orderId: string) {
  return useQuery({
    queryKey: ['orders', orderId],
    queryFn: async () => {
      const response = await apiRequest<{ order: Order }>(
        `/v1/shop/orders/${orderId}`,
      );
      return response.order;
    },
    enabled: !!orderId,
  });
}

export function useCreateOrderMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ idempotencyKey, ...request }: CreateOrderRequest & {
      idempotencyKey?: string;
      referralTokens?: string[];
    }) => {
      const response = await apiRequest<{ order: Order }>('/v1/shop/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify(request),
      });
      return response.order;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}

export function useCancelOrderMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      orderId,
      reason,
    }: {
      orderId: string;
      reason?: string;
    }) => {
      const request: CancelOrderRequest = { reason };
      const response = await apiRequest<{ order: Order }>(
        `/v1/shop/orders/${orderId}/cancel`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
        },
      );
      return response.order;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['orders', variables.orderId] });
    },
  });
}
