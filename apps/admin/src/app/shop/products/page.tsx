'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { ProductCategory, ProductListResponse } from '@anticlock/contracts';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ProductThumbnail } from './ReviewMedia';
import {
  audienceLabel,
  formatPrice,
  REVIEW_FILTERS,
  reviewQuery,
  STATUS_LABELS,
  statusFilter,
} from './productReview';
import styles from './review.module.css';

function ProductQueue() {
  const { hasPermission } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const status = statusFilter(params.get('status'));
  const search = (params.get('q') ?? '').trim();
  const listQuery = reviewQuery(status, search);
  const canRead = hasPermission('catalog.read');

  const query = useInfiniteQuery({
    queryKey: ['admin', 'shop', 'products', 'review', status, search],
    enabled: canRead,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const filters = new URLSearchParams({ sellerOnly: 'true', limit: '25' });
      if (status !== 'all') filters.set('reviewStatus', status);
      if (search) filters.set('search', search);
      if (pageParam) filters.set('cursor', pageParam);
      return apiFetch<ProductListResponse>(`/admin/shop/products?${filters}`, { signal });
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

  const categories = useQuery({
    queryKey: ['admin', 'shop', 'categories'],
    enabled: canRead,
    queryFn: () => apiFetch<{ categories: ProductCategory[] }>('/admin/shop/categories'),
  });

  const rows = query.data?.pages.flatMap((page) => page.products) ?? [];
  const categoryNames = new Map(categories.data?.categories.map((item) => [item.id, item.name]));

  return (
    <>
      <div className="page-header">
        <PageTitle icon="box" tone="amber" title="Products" />
        {canRead ? (
          <Link href="/shop/catalog" className="btn secondary">
            <Icon name="layers" /> Shop catalog
          </Link>
        ) : null}
      </div>
      {!canRead ? (
        <p className="notice error" role="alert">
          You don’t have access to product review.
        </p>
      ) : (
        <section className="card" aria-label="Seller products">
          <ProductFilters
            key={listQuery}
            status={status}
            search={search}
            onApply={(nextStatus, nextSearch) => {
              router.replace(`/shop/products?${reviewQuery(nextStatus, nextSearch)}`, { scroll: false });
            }}
          />
          {query.isPending ? (
            <p className="muted" role="status">
              Loading products…
            </p>
          ) : null}
          {query.error ? (
            <div className="notice error" role="alert">
              Couldn’t load products. {query.error.message}{' '}
              <button type="button" className="btn secondary small" onClick={() => void query.refetch()}>
                Retry
              </button>
            </div>
          ) : null}
          {query.isSuccess && rows.length === 0 ? (
            <p className={styles.empty}>
              {search
                ? 'No products match your search and status.'
                : status === 'pending_review'
                ? 'No products are waiting for review.'
                : 'No products with this status.'}
            </p>
          ) : null}
          {rows.length > 0 ? (
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Product review table">
              <table className={`table ${styles.productTable}`}>
                <thead>
                  <tr>
                    <th scope="col">Product</th>
                    <th scope="col">Seller</th>
                    <th scope="col">Price</th>
                    <th scope="col">Audience</th>
                    <th scope="col">Status</th>
                    <th scope="col">
                      <span className={styles.srOnly}>Review</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((product) => {
                    const href = `/shop/products/${product.id}?${listQuery}`;
                    const category = categoryNames.get(product.categoryId);
                    return (
                      <tr key={product.id}>
                        <td>
                          <div className={styles.productCell}>
                            <ProductThumbnail item={product.images[0]} />
                            <div>
                              <Link className={styles.recordLink} href={href}>
                                {product.name}
                              </Link>
                              {category ? <div className="muted">{category}</div> : null}
                            </div>
                          </div>
                        </td>
                        <td>{product.publisher?.displayName ?? 'Seller unavailable'}</td>
                        <td>{formatPrice(product.price)}</td>
                        <td>{audienceLabel(product)}</td>
                        <td>
                          <span
                            className="badge"
                            data-tone={product.reviewStatus === 'pending_review' ? 'warning' : undefined}
                          >
                            {STATUS_LABELS[product.reviewStatus]}
                          </span>
                        </td>
                        <td>
                          <Link
                            className="btn secondary small"
                            href={href}
                            aria-label={`View ${product.name}`}
                          >
                            <Icon name="eye" /> View
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          {query.hasNextPage ? (
            <div className={styles.more}>
              <button
                type="button"
                className="btn secondary"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                {query.isFetchingNextPage ? 'Loading…' : 'Load more products'}
              </button>
            </div>
          ) : null}
        </section>
      )}
    </>
  );
}

function ProductFilters({
  status,
  search,
  onApply,
}: {
  status: ReturnType<typeof statusFilter>;
  search: string;
  onApply: (status: ReturnType<typeof statusFilter>, search: string) => void;
}) {
  const [draft, setDraft] = useState(search);

  function submit(event: FormEvent) {
    event.preventDefault();
    onApply(status, draft.trim());
  }

  return (
    <form className={styles.filters} onSubmit={submit} role="search" aria-label="Filter seller products">
      <div className="field">
        <label htmlFor="product-filter">Status</label>
        <select
          id="product-filter"
          value={status}
          onChange={(event) => onApply(statusFilter(event.target.value), draft.trim())}
        >
          {REVIEW_FILTERS.map((value) => (
            <option key={value} value={value}>
              {value === 'all' ? 'All statuses' : STATUS_LABELS[value]}
            </option>
          ))}
        </select>
      </div>
      <div className={`field ${styles.search}`}>
        <label htmlFor="product-search">Search products</label>
        <div className={styles.searchControl}>
          <Icon name="search" />
          <input
            id="product-search"
            type="search"
            name="q"
            placeholder="Product name or description"
            value={draft}
            maxLength={120}
            onChange={(event) => setDraft(event.target.value)}
          />
        </div>
      </div>
      <button type="submit" className="btn secondary">
        Search
      </button>
      {search ? (
        <button type="button" className="btn secondary" onClick={() => onApply(status, '')}>
          Clear search
        </button>
      ) : null}
    </form>
  );
}

export default function ProductsPage() {
  return (
    <AdminShell>
      <Suspense
        fallback={
          <p className="muted" role="status">
            Loading products…
          </p>
        }
      >
        <ProductQueue />
      </Suspense>
    </AdminShell>
  );
}
