'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BUSINESS_PLANS, type PaymentPurchase } from '@anticlock/contracts';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { Icon } from '@/components/Icon';
import { PageHeader } from '@/components/PageHeader';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from './payments.module.css';

type AdminPayment = Omit<PaymentPurchase, 'orderId'> & {
  environment: 'live' | 'test';
  orderId: string | null;
  receipt: string;
  issue: string | null;
  createdAt: string;
  failures: number;
};
type Attempt = {
  paymentId: string; status: string; amountPaise: number; capturedAt: string | null;
  disposition: string | null; refundablePaise: number;
  refunds: { id: string; providerId: string | null; amountPaise: number; reason: string; status: string; createdAt: string; updatedAt: string; failures: number }[];
};

const price = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
const label = (value: string) => value.replaceAll('_', ' ');

function RefundForm({ checkoutId, attempt }: { checkoutId: string; attempt: Attempt }) {
  const cache = useQueryClient();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState<{ requestId: string; amountPaise: number; reason: string }>();
  const mutation = useMutation({
    mutationFn: (body: NonNullable<typeof confirming>) => apiFetch(
      `/admin/payments/${checkoutId}/attempts/${attempt.paymentId}/refunds`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
    onSuccess: () => {
      setConfirming(undefined);
      setAmount('');
      setReason('');
      void cache.invalidateQueries({ queryKey: ['admin', 'payments'] });
    },
  });
  const amountPaise = /^\d+(\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : 0;
  const valid = amountPaise >= 100 && amountPaise <= attempt.refundablePaise && reason.trim().length >= 3;
  const review = (event: FormEvent) => {
    event.preventDefault();
    if (valid) setConfirming({ requestId: crypto.randomUUID(), amountPaise, reason: reason.trim() });
  };
  if (attempt.refundablePaise <= 0) return null;
  return (
    <form onSubmit={review} className="card">
      <p>Refundable amount {price(attempt.refundablePaise)}</p>
      {confirming ? (
        <>
          <p>Issue a {price(confirming.amountPaise)} refund for {attempt.paymentId}?</p>
          <p>{confirming.reason}</p>
          <button type="button" className="btn" disabled={mutation.isPending} onClick={() => mutation.mutate(confirming)}>Confirm refund</button>{' '}
          <button type="button" className="btn secondary" disabled={mutation.isPending} onClick={() => { mutation.reset(); setConfirming(undefined); }}>Back</button>
        </>
      ) : (
        <>
          <label>Refund amount in INR <input value={amount} onChange={event => setAmount(event.target.value)} inputMode="decimal" required /></label>{' '}
          <label>Reason <input value={reason} onChange={event => setReason(event.target.value)} maxLength={500} required /></label>{' '}
          <button type="submit" className="btn secondary" disabled={!valid}>Issue refund</button>
        </>
      )}
      {mutation.isError ? <p role="alert">{mutation.error.message}</p> : null}
      {mutation.isSuccess ? <p role="status">Refund submitted. Track its status below.</p> : null}
    </form>
  );
}

function PaymentTimeline({ id }: { id: string }) {
  const cache = useQueryClient();
  const details = useQuery({
    queryKey: ['admin', 'payments', 'detail', id],
    queryFn: () => apiFetch<{ attempts: Attempt[] }>(`/admin/payments/${id}`),
    refetchInterval: 20_000,
  });
  const recheck = useMutation({
    mutationFn: () => apiFetch(`/admin/payments/${id}/recheck`, { method: 'POST' }),
    onSuccess: () => void cache.invalidateQueries({ queryKey: ['admin', 'payments'] }),
  });
  return (
    <section aria-label="Payment timeline" className={styles.timeline}>
      <div className="toolbar">
        <h3 className={styles.timelineTitle}>Payment timeline</h3>
        <button type="button" className="btn secondary" disabled={recheck.isPending} onClick={() => recheck.mutate()}>
          <Icon name="refresh" size={15} /> Recheck status
        </button>
      </div>
      {recheck.isError || details.isError ? <p role="alert">{(recheck.error ?? details.error)?.message}</p> : null}
      {details.isLoading ? <p role="status">Loading payment history…</p> : null}
      {details.data?.attempts.length === 0 ? <p>No payment attempts yet.</p> : null}
      {details.data?.attempts.map(attempt => (
        <div key={attempt.paymentId}>
          <p><strong>{attempt.paymentId}</strong> · {price(attempt.amountPaise)} · {label(attempt.status)}
            {attempt.capturedAt ? ` · Captured ${new Date(attempt.capturedAt).toLocaleString('en-IN')}` : ''}
            {attempt.disposition === 'refund_review' ? ' · Refund review' : ''}</p>
          {attempt.refunds.length ? <ul>{attempt.refunds.map(refund => (
            <li key={refund.id}>
              {price(refund.amountPaise)} · {label(refund.status)} · {refund.providerId ?? refund.id} · {refund.reason}
              {' · '}{new Date(refund.updatedAt).toLocaleString('en-IN')}
              {refund.failures ? ` · ${refund.failures} failed checks` : ''}
            </li>
          ))}</ul> : null}
          {attempt.capturedAt ? <RefundForm checkoutId={id} attempt={attempt} /> : null}
        </div>
      ))}
    </section>
  );
}

function Payments() {
  const { hasPermission } = useAuth();
  const authorized = hasPermission('orders.manage');
  const [search, setSearch] = useState('');
  const [environment, setEnvironment] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<string>();
  const filters = new URLSearchParams({ offset: String(offset) });
  if (search.trim()) filters.set('q', search.trim());
  if (environment) filters.set('environment', environment);
  if (kind) filters.set('kind', kind);
  if (status) filters.set('status', status);
  if (from) filters.set('from', new Date(`${from}T00:00:00+05:30`).toISOString());
  if (to) filters.set('to', new Date(`${to}T23:59:59.999+05:30`).toISOString());
  const query = useQuery({
    queryKey: ['admin', 'payments', filters.toString()],
    enabled: authorized,
    queryFn: ({ signal }) => apiFetch<{ payments: AdminPayment[]; nextOffset: number | null }>(`/admin/payments?${filters}`, { signal }),
  });
  if (!authorized) return <p className="notice error" role="alert">You need Orders permissions to view payments.</p>;
  return (
    <>
      <PageHeader icon="credit-card" tone="teal" title="Payments" />
      <div className="page-stack">
        <section className="card" aria-labelledby="payment-plans">
          <h2 className="card-title" id="payment-plans">Business plans</h2>
          <ul className={styles.plans}>
            {Object.values(BUSINESS_PLANS).map(plan => (
              <li key={plan.name}>
                <span>{plan.name}</span><strong>{price(plan.amountPaise)}</strong>
              </li>
            ))}
          </ul>
        </section>
        <section className="card filter-grid" aria-label="Payment filters">
          <label className="field">Reference <input value={search} onChange={e => { setSearch(e.target.value); setOffset(0); }} placeholder="Knock or Razorpay ID" maxLength={128} /></label>
          <label className="field">Environment <select value={environment} onChange={e => { setEnvironment(e.target.value); setOffset(0); }}>
            <option value="">All</option><option value="test">Test</option><option value="live">Live</option>
          </select></label>
          <label className="field">Purchase <select value={kind} onChange={e => { setKind(e.target.value); setOffset(0); }}>
            <option value="">All</option><option value="booking">Booking</option><option value="shop">Shop</option>
            <option value="business_publication">Business publication</option>
          </select></label>
          <label className="field">Status <select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); }}>
            <option value="">All</option>
            {['creating', 'pending', 'expired', 'captured', 'free', 'refund_review', 'refund_failed'].map(value =>
              <option key={value} value={value}>{label(value)}</option>)}
          </select></label>
          <label className="field">From <input type="date" value={from} onChange={e => { setFrom(e.target.value); setOffset(0); }} /></label>
          <label className="field">To <input type="date" value={to} onChange={e => { setTo(e.target.value); setOffset(0); }} /></label>
        </section>
        {query.isLoading ? <p className="notice" role="status">Loading payments…</p> : null}
        {query.isError ? <p className="notice error" role="alert">{query.error.message}</p> : null}
        {query.data?.payments.length === 0 ? <p className="notice">No matching payments.</p> : null}
        {query.data?.payments.map(payment => (
          <article className="card" key={payment.checkoutId}>
            <div className={styles.paymentHeading}>
              <div><h2 className="card-title">{payment.title}</h2><span className="muted">{new Date(payment.createdAt).toLocaleString('en-IN')}</span></div>
              <strong className={styles.amount}>{price(payment.amountPaise)}</strong>
            </div>
            <div className="actions">
              <span className="badge" data-tone={payment.environment === 'test' ? 'warning' : 'success'}>{payment.environment}</span>
              <span className="badge">{label(payment.status)}</span>
              <span className="badge">{label(payment.fulfillment)}</span>
            </div>
            <dl className={styles.references}>
              <div><dt>Knock</dt><dd>{payment.reference} · {payment.receipt}</dd></div>
              <div><dt>Razorpay</dt><dd>{payment.orderId ?? 'Order pending'}{payment.paymentReference ? ` · ${payment.paymentReference}` : ''}</dd></div>
              <div><dt>Refund</dt><dd>{label(payment.refundStatus)}{payment.issue ? ` · ${label(payment.issue)}` : ''}{payment.failures ? ` · ${payment.failures} failed checks` : ''}</dd></div>
            </dl>
            <div className="actions">
              {payment.fulfillment === 'fulfilled' && payment.purchaseStatus !== 'draft' ? (
                <Link className="btn secondary" href={payment.kind === 'booking' ? `/bookings/${payment.purchaseId}/settlements`
                  : payment.kind === 'business_publication' ? `/providers/${payment.purchaseId}` : '/shop/orders'}>
                  {payment.kind === 'booking' ? 'Related booking'
                    : payment.kind === 'business_publication' ? 'Business review' : 'Shop orders'}
                </Link>
              ) : null}
              <button type="button" className="btn secondary" aria-expanded={expanded === payment.checkoutId}
                onClick={() => setExpanded(expanded === payment.checkoutId ? undefined : payment.checkoutId)}>
                <Icon name="clock" size={16} />
                {expanded === payment.checkoutId ? 'Hide timeline' : 'View timeline'}
              </button>
            </div>
            {expanded === payment.checkoutId ? <PaymentTimeline id={payment.checkoutId} /> : null}
          </article>
        ))}
        {offset > 0 || query.data?.nextOffset != null ? <nav className="actions" aria-label="Payment pages">
          {offset > 0 ? <button type="button" className="btn secondary" onClick={() => setOffset(offset - 30)}>Previous</button> : null}
          {query.data?.nextOffset != null ? <button type="button" className="btn secondary" onClick={() => setOffset(query.data!.nextOffset!)}>Next</button> : null}
        </nav> : null}
      </div>
    </>
  );
}

export default function PaymentsPage() {
  return <AdminShell><Payments /></AdminShell>;
}
