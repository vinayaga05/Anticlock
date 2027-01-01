'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  OrderStatusSchema,
  PaymentStatusSchema,
  type Order,
  type OrderAdminListItem,
  type UpdateOrderRequest,
} from '@anticlock/contracts';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatPrice } from '../products/productReview';
import styles from './orders.module.css';

type OrderList = { orders: OrderAdminListItem[]; nextCursor: string | null };

function statusLabel(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export default function OrdersPage() {
  return (
    <AdminShell>
      <Orders />
    </AdminShell>
  );
}

function Orders() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('catalog.read') && hasPermission('orders.manage');
  const canWrite = canRead && hasPermission('catalog.write');
  const qc = useQueryClient();
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<OrderAdminListItem | null>(null);
  const [notice, setNotice] = useState('');
  const listKey = ['admin', 'shop', 'orders'];
  const query = useInfiniteQuery({
    queryKey: [...listKey, filter],
    enabled: canRead,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: '25' });
      if (filter) params.set('status', filter);
      if (pageParam) params.set('cursor', pageParam);
      return apiFetch<OrderList>(`/admin/shop/orders?${params}`, { signal });
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const rows = query.data?.pages.flatMap((page) => page.orders) ?? [];

  return (
    <>
      <div className="page-header">
        <PageTitle icon="shopping-bag" tone="amber" title="Orders" />
      </div>
      {!canRead ? (
        <p className="notice error" role="alert">
          You don’t have access to Shop orders.
        </p>
      ) : (
        <>
          {notice ? (
            <p className="notice success" role="status">
              {notice}
            </p>
          ) : null}
          <section className="card" aria-label="Shop orders">
            <div className={`field ${styles.filter}`}>
              <label htmlFor="order-filter">Status</label>
              <select
                id="order-filter"
                value={filter}
                onChange={(event) => {
                  setFilter(event.target.value);
                  setNotice('');
                }}
              >
                <option value="">All statuses</option>
                {OrderStatusSchema.options.map((status) => (
                  <option key={status} value={status}>
                    {statusLabel(status)}
                  </option>
                ))}
              </select>
            </div>
            {query.isPending ? (
              <p className="muted" role="status">
                Loading orders…
              </p>
            ) : null}
            {query.error ? (
              <div className="notice error" role="alert">
                {query.error.message}{' '}
                <button
                  type="button"
                  className="btn secondary small"
                  onClick={() => void query.refetch()}
                >
                  Retry
                </button>
              </div>
            ) : null}
            {query.isSuccess && !rows.length ? (
              <p className={styles.empty}>No {filter || 'Shop'} orders.</p>
            ) : null}
            {rows.length ? (
              <div className="table-wrap" tabIndex={0} role="region" aria-label="Orders table">
                <table className={`table ${styles.table}`}>
                  <thead>
                    <tr>
                      <th scope="col">Order</th>
                      <th scope="col">Customer</th>
                      <th scope="col">Total</th>
                      <th scope="col">Status</th>
                      <th scope="col">Payment</th>
                      <th scope="col">Placed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((order) => (
                      <tr key={order.id}>
                        <td>
                          <button
                            type="button"
                            className={styles.record}
                            aria-label={`View order ${order.orderNumber}`}
                            onClick={() => setSelected(order)}
                          >
                            {order.orderNumber}
                          </button>
                        </td>
                        <td>{order.userName}</td>
                        <td>{formatPrice(order.total)}</td>
                        <td>
                          <span className="badge">{statusLabel(order.status)}</span>
                        </td>
                        <td>
                          <span className="badge">{statusLabel(order.paymentStatus)}</span>
                        </td>
                        <td>
                          {new Date(order.createdAt).toLocaleDateString('en-IN', {
                            dateStyle: 'medium',
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {query.hasNextPage ? (
              <button
                type="button"
                className={`btn secondary ${styles.more}`}
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                {query.isFetchingNextPage ? 'Loading…' : 'Load more orders'}
              </button>
            ) : null}
          </section>
        </>
      )}
      {selected ? (
        <OrderPanel
          order={selected}
          canWrite={canWrite}
          close={() => setSelected(null)}
          onSave={(saved) => {
            setNotice(
              `${saved.orderNumber} updated to ${statusLabel(saved.status)}. Payment is ${statusLabel(
                saved.paymentStatus,
              ).toLowerCase()}.`,
            );
            void qc.invalidateQueries({ queryKey: listKey });
          }}
        />
      ) : null}
    </>
  );
}

function OrderPanel({
  order,
  canWrite,
  close,
  onSave,
}: {
  order: OrderAdminListItem;
  canWrite: boolean;
  close: () => void;
  onSave: (order: Order) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const [notice, setNotice] = useState('');
  const path = `/admin/shop/orders/${order.id}`;
  const queryKey = ['admin', 'shop', 'orders', 'detail', order.id];
  const details = useQuery({
    queryKey,
    queryFn: ({ signal }) => apiFetch<{ order: OrderAdminListItem }>(path, { signal }),
  });
  const update = useMutation({
    mutationFn: (body: UpdateOrderRequest) =>
      apiFetch<{ order: Order }>(path, { method: 'PATCH', body: JSON.stringify(body) }),
    onMutate: () => setNotice(''),
    onSuccess: ({ order: saved }) => {
      qc.setQueryData(queryKey, { order: { ...order, ...saved } });
      setNotice(`Saved. The customer’s order now shows ${statusLabel(saved.status).toLowerCase()}.`);
      onSave(saved);
    },
  });
  const data = details.data?.order ?? order;

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => {
      panel?.close();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="order-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!update.isPending) close();
      }}
    >
      <div className={styles.dialogHead}>
        <div>
          <h2 id="order-title">{data.orderNumber}</h2>
          <span className="badge">{statusLabel(data.status)}</span>
        </div>
        <button
          autoFocus
          type="button"
          className="btn secondary small"
          onClick={close}
          disabled={update.isPending}
          aria-label="Close order"
        >
          <Icon name="close" />
        </button>
      </div>
      <div className={styles.dialogBody}>
        <dl className={styles.details}>
          <div>
            <dt>Customer</dt>
            <dd>
              {data.userName} · {data.userPhone}
            </dd>
          </div>
          <div>
            <dt>Payment</dt>
            <dd>{statusLabel(data.paymentStatus)}</dd>
          </div>
          <div>
            <dt>Total</dt>
            <dd>{formatPrice(data.total)}</dd>
          </div>
        </dl>
        <h3>Items</h3>
        <ul className={styles.items}>
          {data.items.map((item, index) => (
            <li key={`${item.productId}-${index}`}>
              <span>
                {item.productName} × {item.quantity}
              </span>
              <strong>{formatPrice(item.price * item.quantity)}</strong>
            </li>
          ))}
        </ul>
        <Link
          className="btn secondary small"
          href={`/influencers?${new URLSearchParams({ orderNumber: data.orderNumber })}`}
        >
          View attribution <Icon name="arrow-right" />
        </Link>
        {details.error ? (
          <p className="notice error" role="alert">
            {details.error.message}
          </p>
        ) : null}
        {notice ? (
          <p className="notice success" role="status">
            {notice}
          </p>
        ) : null}
        {update.error ? (
          <p className="notice error" role="alert">
            {update.error.message}
          </p>
        ) : null}
        {canWrite && details.data ? (
          <OrderForm
            key={data.updatedAt}
            order={data}
            busy={update.isPending}
            onSubmit={(body) => update.mutate(body)}
          />
        ) : null}
      </div>
    </dialog>
  );
}

function OrderForm({
  order,
  busy,
  onSubmit,
}: {
  order: Order;
  busy: boolean;
  onSubmit: (body: UpdateOrderRequest) => void;
}) {
  const [status, setStatus] = useState(order.status);
  const [paymentStatus, setPaymentStatus] = useState(order.paymentStatus);
  const changed = status !== order.status || paymentStatus !== order.paymentStatus;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (changed)
      onSubmit({
        ...(status !== order.status ? { status } : {}),
        ...(paymentStatus !== order.paymentStatus ? { paymentStatus } : {}),
      });
  }
  return (
    <form className={styles.form} onSubmit={submit}>
      <div className="field">
        <label htmlFor="order-status">Order status</label>
        <select
          id="order-status"
          value={status}
          onChange={(event) => setStatus(OrderStatusSchema.parse(event.target.value))}
          disabled={busy}
        >
          {OrderStatusSchema.options.map((value) => (
            <option key={value} value={value}>
              {statusLabel(value)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="order-payment">Payment status</label>
        <select
          id="order-payment"
          value={paymentStatus}
          onChange={(event) => setPaymentStatus(PaymentStatusSchema.parse(event.target.value))}
          disabled={busy}
        >
          {PaymentStatusSchema.options.map((value) => (
            <option key={value} value={value}>
              {statusLabel(value)}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" className="btn" disabled={busy || !changed}>
        {busy ? 'Saving…' : 'Save update'}
      </button>
    </form>
  );
}
