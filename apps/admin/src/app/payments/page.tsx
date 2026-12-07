'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BusinessPublicationFee, PaymentPurchase } from '@anticlock/contracts';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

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

function BusinessFeeForm({ initial }: { initial: BusinessPublicationFee }) {
  const cache = useQueryClient();
  const [amount, setAmount] = useState(String(initial.amountPaise / 100));
  const [apple, setApple] = useState(initial.appleProductId ?? '');
  const [google, setGoogle] = useState(initial.googleProductId ?? '');
  const save = useMutation({
    mutationFn: (input: BusinessPublicationFee) => apiFetch('/admin/payments/business-publication-fee', {
      method: 'PUT', body: JSON.stringify(input),
    }),
    onSuccess: () => void cache.invalidateQueries({ queryKey: ['admin', 'business-publication-fee'] }),
  });
  const amountPaise = /^\d+(\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : 0;
  return (
    <form className="card" onSubmit={event => {
      event.preventDefault();
      if (amountPaise >= 100 && amountPaise <= 2147483647) save.mutate({
        amountPaise, appleProductId: apple.trim() || null, googleProductId: google.trim() || null,
      });
    }}>
      <h2>Business publication fee</h2>
      <p>One payment per business application, collected before submission.</p>
      <label>Fee in INR <input required inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>{' '}
      <label>App Store product ID <input maxLength={200} value={apple} onChange={e => setApple(e.target.value)} /></label>{' '}
      <label>Google Play product ID <input maxLength={200} value={google} onChange={e => setGoogle(e.target.value)} /></label>{' '}
      <p>Set matching prices in App Store Connect and Google Play Console. Storefront prices apply at purchase.</p>
      <p>Business publication billing is pending store integration. Saving these settings configures the intended fee.</p>
      <button className="btn secondary" disabled={save.isPending || amountPaise < 100 || amountPaise > 2147483647}>Save fee</button>
      {save.isSuccess ? <p role="status">Fee settings saved.</p> : null}
      {save.isError ? <p role="alert">{save.error.message}</p> : null}
    </form>
  );
}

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
    <section aria-label="Payment timeline" className="card">
      <button className="btn secondary" disabled={recheck.isPending} onClick={() => recheck.mutate()}>Recheck status</button>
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
  const businessFee = useQuery({
    queryKey: ['admin', 'business-publication-fee'],
    enabled: authorized,
    queryFn: () => apiFetch<BusinessPublicationFee>('/admin/payments/business-publication-fee'),
  });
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
  if (!authorized) return <p>You need Orders permissions to view payments.</p>;
  return (
    <>
      <div className="page-header"><h1 className="page-title">Payments</h1></div>
      {businessFee.data ? <BusinessFeeForm initial={businessFee.data} /> : null}
      {businessFee.isError ? <p role="alert">{businessFee.error.message}</p> : null}
      <div className="card">
        <label>Reference <input value={search} onChange={e => { setSearch(e.target.value); setOffset(0); }} placeholder="Knock or Razorpay ID" maxLength={128} /></label>{' '}
        <label>Environment <select value={environment} onChange={e => { setEnvironment(e.target.value); setOffset(0); }}>
          <option value="">All</option><option value="test">Test</option><option value="live">Live</option>
        </select></label>{' '}
        <label>Purchase <select value={kind} onChange={e => { setKind(e.target.value); setOffset(0); }}>
          <option value="">All</option><option value="booking">Booking</option><option value="shop">Shop</option>
        </select></label>{' '}
        <label>Status <select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); }}>
          <option value="">All</option>
          {['creating', 'pending', 'expired', 'captured', 'free', 'refund_review', 'refund_failed'].map(value =>
            <option key={value} value={value}>{label(value)}</option>)}
        </select></label>{' '}
        <label>From <input type="date" value={from} onChange={e => { setFrom(e.target.value); setOffset(0); }} /></label>{' '}
        <label>To <input type="date" value={to} onChange={e => { setTo(e.target.value); setOffset(0); }} /></label>
      </div>
      {query.isLoading ? <p role="status">Loading payments…</p> : null}
      {query.isError ? <p role="alert">{query.error.message}</p> : null}
      {query.data?.payments.length === 0 ? <p>No matching payments.</p> : null}
      {query.data?.payments.map(payment => (
        <article className="card" key={payment.checkoutId}>
          <h2>{payment.title} · {price(payment.amountPaise)}</h2>
          <p>{payment.environment} · {label(payment.status)} · {label(payment.fulfillment)} · {new Date(payment.createdAt).toLocaleString('en-IN')}</p>
          <p>Knock {payment.reference} · {payment.receipt}</p>
          <p>Razorpay {payment.orderId ?? 'order pending'} {payment.paymentReference ? `· ${payment.paymentReference}` : ''}</p>
          <p>Refund {label(payment.refundStatus)}{payment.issue ? ` · ${label(payment.issue)}` : ''}{payment.failures ? ` · ${payment.failures} failed checks` : ''}</p>
          {payment.fulfillment === 'fulfilled' ? (
            <Link href={payment.kind === 'booking' ? `/bookings/${payment.purchaseId}/settlements` : '/shop/orders'}>
              {payment.kind === 'booking' ? 'Related booking' : 'Shop orders'}
            </Link>
          ) : null}{' '}
          <button className="btn secondary" aria-expanded={expanded === payment.checkoutId}
            onClick={() => setExpanded(expanded === payment.checkoutId ? undefined : payment.checkoutId)}>
            {expanded === payment.checkoutId ? 'Hide timeline' : 'View timeline'}
          </button>
          {expanded === payment.checkoutId ? <PaymentTimeline id={payment.checkoutId} /> : null}
        </article>
      ))}
      {offset > 0 ? <button className="btn secondary" onClick={() => setOffset(offset - 30)}>Previous</button> : null}{' '}
      {query.data?.nextOffset != null ? <button className="btn secondary" onClick={() => setOffset(query.data!.nextOffset!)}>Next</button> : null}
    </>
  );
}

export default function PaymentsPage() {
  return <AdminShell><Payments /></AdminShell>;
}
