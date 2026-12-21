import { useInfiniteQuery } from '@tanstack/react-query';
import type { CourseListResponse, ExploreEventListResponse, ProductListResponse } from '@anticlock/contracts';
import { apiRequest, getApiToken } from '@/shared/api/client';
import { isApiEnabled } from '@/shared/api/config';
import { postsOf, type ApiContentPost, type ApiContentPostsResponse } from '@/shared/publishing/contentPostMappers';

export type DiscoveryViewer = { id: string; type: 'personal' | 'business' };
export const commerceSections = ['products', 'events', 'courses'] as const;
export type CommerceSection = (typeof commerceSections)[number];

function searchParams(term: string, viewer?: DiscoveryViewer) {
  const params = new URLSearchParams({ limit: '12' });
  if (term) params.set('search', term);
  if (viewer) {
    params.set('viewerProfileId', viewer.id);
    params.set('viewerProfileType', viewer.type);
  }
  return params;
}

export function postMatchesDiscoverySearch(post: ApiContentPost, term: string) {
  const normalized = term.trim().replace(/^#+/, '').trim().toLowerCase();
  return !normalized || [post.caption, ...(post.hashtags ?? [])]
    .some(value => value?.toLowerCase().includes(normalized));
}

export function useDiscoveryPosts(format: 'clip' | 'flash', term: string, viewer: DiscoveryViewer | undefined, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ['content', 'posts', format, 'discovery', term, viewer?.type, viewer?.id],
    enabled: enabled && isApiEnabled && Boolean(viewer && getApiToken()),
    staleTime: 60_000,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = searchParams(term, viewer);
      params.set('format', format);
      if (pageParam) params.set('cursor', pageParam);
      const response = await apiRequest<ApiContentPostsResponse>('/v1/content/posts?' + params, { signal });
      return { items: postsOf(response).filter(post => postMatchesDiscoverySearch(post, term)), nextCursor: response.nextCursor };
    },
    getNextPageParam: (page, _pages, _lastParam, requestedCursors) =>
      page.nextCursor && !requestedCursors.includes(page.nextCursor) ? page.nextCursor : undefined,
  });
}

function useCommerceSection(section: CommerceSection, term: string, viewer: DiscoveryViewer | undefined, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ['content', 'discovery-commerce', section, term, viewer?.type, viewer?.id],
    enabled: enabled && isApiEnabled && Boolean(viewer && getApiToken()),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = searchParams(term, viewer);
      if (pageParam) params.set('cursor', pageParam);
      switch (section) {
        case 'products': {
          const data = await apiRequest<ProductListResponse>('/v1/shop/products/explore?' + params, { signal });
          return { items: data.products.map(item => ({ id: item.id, title: item.name })), nextCursor: data.nextCursor };
        }
        case 'events': {
          params.set('startsAfter', new Date().toISOString());
          const data = await apiRequest<ExploreEventListResponse>('/v1/explore/events?' + params, { signal });
          return { items: data.events.map(item => ({ id: item.id, title: item.title })), nextCursor: data.nextCursor };
        }
        case 'courses': {
          const data = await apiRequest<CourseListResponse>('/v1/courses?' + params, { signal });
          return { items: data.courses.map(item => ({ id: item.id, title: item.name })), nextCursor: data.nextCursor };
        }
      }
    },
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 30_000,
  });
}

export function useDiscoveryCommerce(term: string, viewer: DiscoveryViewer | undefined, enabled: boolean, filter: string) {
  const show = (section: CommerceSection) => enabled && (filter === 'all' || filter === section);
  const products = useCommerceSection('products', term, viewer, show('products'));
  const events = useCommerceSection('events', term, viewer, show('events'));
  const courses = useCommerceSection('courses', term, viewer, show('courses'));
  return [products, events, courses];
}
