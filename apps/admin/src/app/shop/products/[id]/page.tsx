'use client';

import { useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type {
  ExploreReviewRequest,
  Product,
  ProductCategory,
  ProductListResponse,
} from '@anticlock/contracts';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ReviewMedia } from '../ReviewMedia';
import {
  actionEffect,
  actionOptions,
  ACTION_LABELS,
  appVisibility,
  audienceLabel,
  formatPrice,
  reviewQuery,
  STATUS_LABELS,
  statusFilter,
  type ReviewAction,
} from '../productReview';
import styles from '../review.module.css';

function ReviewDetails() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const { hasPermission } = useAuth();
  const canRead = hasPermission('catalog.read');
  const queryClient = useQueryClient();
  const queryKey = ['admin', 'shop', 'products', 'detail', id];
  const [notice, setNotice] = useState('');
  const fulfillment = useMutation({
    mutationFn: (fulfillmentType: NonNullable<Product['fulfillmentType']>) =>
      apiFetch<{ fulfillmentType: NonNullable<Product['fulfillmentType']> }>(
        `/admin/payments/products/${encodeURIComponent(id)}/fulfillment`,
        { method: 'PUT', body: JSON.stringify({ fulfillmentType }) },
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey }),
  });
  const query = useQuery({
    queryKey,
    enabled: canRead,
    queryFn: ({ signal }) =>
      apiFetch<{ product: Product }>(`/admin/shop/products/${encodeURIComponent(id)}`, { signal }),
  });
  const categories = useQuery({
    queryKey: ['admin', 'shop', 'categories'],
    enabled: canRead,
    queryFn: () => apiFetch<{ categories: ProductCategory[] }>('/admin/shop/categories'),
  });
  const review = useMutation({
    mutationFn: (body: ExploreReviewRequest) =>
      apiFetch<{ product: Product }>(`/admin/shop/products/${encodeURIComponent(id)}/review`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onMutate: () => setNotice(''),
    onSuccess: async ({ product }) => {
      const queueKey = ['admin', 'shop', 'products', 'review'];
      await queryClient.cancelQueries({ queryKey: queueKey });
      for (const [key, queue] of queryClient.getQueriesData<InfiniteData<ProductListResponse>>({
        queryKey: queueKey,
      })) {
        if (!queue) continue;
        const matchesStatus = key[4] === 'all' || key[4] === product.reviewStatus;
        queryClient.setQueryData<InfiniteData<ProductListResponse>>(key, {
          ...queue,
          pages: queue.pages.map((page) => ({
            ...page,
            products: page.products.flatMap((item) =>
              item.id !== product.id ? [item] : matchesStatus ? [product] : [],
            ),
          })),
        });
      }
      queryClient.setQueryData(queryKey, { product });
      setNotice(`Status updated to ${STATUS_LABELS[product.reviewStatus]}. ${appVisibility(product)}`);
      void queryClient.invalidateQueries({ queryKey: queueKey });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  const back = reviewQuery(statusFilter(params.get('status')), (params.get('q') ?? '').trim());
  const product = query.data?.product;
  const categoryName = categories.data?.categories.find((row) => row.id === product?.categoryId)?.name;
  const actions = product && hasPermission('moderation.act') ? actionOptions(product) : [];

  return (
    <>
      <Link href={`/shop/products?${back}`} className={styles.back}>
        <Icon name="arrow-left" /> Back to products
      </Link>
      <div className="page-header">
        <PageTitle icon="box" tone="amber" title={product?.name ?? 'Product review'} />
        {product ? (
          <span
            className="badge"
            data-tone={product.reviewStatus === 'pending_review' ? 'warning' : undefined}
          >
            {STATUS_LABELS[product.reviewStatus]}
          </span>
        ) : null}
      </div>
      {!canRead ? (
        <p className="notice error" role="alert">
          You don’t have access to product review.
        </p>
      ) : null}
      {canRead && query.isPending ? (
        <p className="muted" role="status">
          Loading product…
        </p>
      ) : null}
      {query.error ? (
        <p className="notice error" role="alert">
          {query.error.message}{' '}
          <button type="button" className="btn secondary small" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : null}
      {notice ? (
        <p className="notice success" role="status">
          {notice}
        </p>
      ) : null}
      {product ? (
        <div className={styles.detailGrid}>
          <div className={styles.detailColumn}>
            <ReviewMedia product={product} />
            <section className="card" aria-labelledby="product-description-title">
              <h2 id="product-description-title" className={styles.sectionTitle}>
                Description
              </h2>
              <p className={styles.description}>{product.description || 'No description provided.'}</p>
            </section>
          </div>
          <div className={styles.detailColumn}>
            <section className="card" aria-labelledby="product-details-title">
              <h2 id="product-details-title" className={styles.sectionTitle}>
                Product details
              </h2>
              <dl className={styles.details}>
                <div>
                  <dt>Seller</dt>
                  <dd>
                    {product.publisher?.displayName ??
                      (product.ownerMobileUserId ? 'Unavailable' : 'Operator catalog')}
                  </dd>
                </div>
                <div>
                  <dt>Category</dt>
                  <dd>{categoryName ?? 'Unavailable'}</dd>
                  <dt>Payment eligibility</dt>
                  <dd>
                    {hasPermission('orders.manage') && hasPermission('catalog.write') ? (
                      <select aria-label="Product fulfillment" value={product.fulfillmentType ?? 'unclassified'}
                        disabled={fulfillment.isPending}
                        onChange={event => fulfillment.mutate(event.target.value as NonNullable<Product['fulfillmentType']>)}>
                        <option value="unclassified">Unclassified</option>
                        <option value="physical">Physical delivery</option>
                        <option value="digital">Digital</option>
                      </select>
                    ) : product.fulfillmentType ?? 'Unclassified'}
                    {fulfillment.isError ? <p role="alert">{fulfillment.error.message}</p> : null}
                  </dd>
                </div>
                <div>
                  <dt>Price</dt>
                  <dd>{formatPrice(product.price)}</dd>
                </div>
                <div>
                  <dt>Stock</dt>
                  <dd>{product.inventory.toLocaleString('en-IN')}</dd>
                </div>
                <div>
                  <dt>Requested audience</dt>
                  <dd>{audienceLabel(product)}</dd>
                </div>
                <div>
                  <dt>Last updated</dt>
                  <dd>
                    {new Date(product.updatedAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
                  </dd>
                </div>
              </dl>
            </section>
            <section className="card" aria-labelledby="product-visibility-title">
              <h2 id="product-visibility-title" className={styles.sectionTitle}>
                Mobile visibility
              </h2>
              <p className={styles.description}>{appVisibility(product)}</p>
              {product.reviewReason ? (
                <p className={styles.description}>
                  <strong>Latest review note</strong>
                  <br />
                  {product.reviewReason}
                </p>
              ) : null}
            </section>
            {review.error ? (
              <p className="notice error" role="alert">
                {review.error.message}
              </p>
            ) : null}
            {actions.length ? (
              <ReviewForm
                key={`${product.reviewStatus}-${product.reviewVersion}`}
                actions={actions}
                product={product}
                pending={review.isPending}
                onSubmit={(body) => review.mutate(body)}
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

function ReviewForm({
  actions,
  product,
  pending,
  onSubmit,
}: {
  actions: ReviewAction[];
  product: Product;
  pending: boolean;
  onSubmit: (body: ExploreReviewRequest) => void;
}) {
  const [action, setAction] = useState<ReviewAction>(actions[0]!);
  const [reason, setReason] = useState('');
  const needsReason = ['request_changes', 'reject', 'suspend'].includes(action);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ action, ...(reason.trim() ? { reason: reason.trim() } : {}) });
  }

  return (
    <section className="card" aria-labelledby="product-decision-title">
      <h2 id="product-decision-title" className={styles.sectionTitle}>
        Review decision
      </h2>
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="product-action">Action</label>
          <select
            id="product-action"
            value={action}
            disabled={pending}
            onChange={(event) => setAction(event.target.value as ReviewAction)}
            aria-describedby="product-action-effect"
          >
            {actions.map((option) => (
              <option key={option} value={option}>
                {ACTION_LABELS[option]}
              </option>
            ))}
          </select>
          <small className="muted" id="product-action-effect">
            {actionEffect(action, product)}
          </small>
        </div>
        <div className="field">
          <label htmlFor="product-reason">
            Note to seller {needsReason ? '(required)' : '(optional)'}
          </label>
          <textarea
            id="product-reason"
            rows={3}
            maxLength={2000}
            required={needsReason}
            disabled={pending}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <button type="submit" className="btn" disabled={pending || (needsReason && !reason.trim())}>
          {pending ? 'Saving…' : ACTION_LABELS[action]}
        </button>
      </form>
    </section>
  );
}

export default function ProductReviewPage() {
  return (
    <AdminShell>
      <Suspense
        fallback={
          <p className="muted" role="status">
            Loading product…
          </p>
        }
      >
        <ReviewDetails />
      </Suspense>
    </AdminShell>
  );
}
