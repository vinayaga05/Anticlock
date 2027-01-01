'use client';

import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageHeader } from '@/components/PageHeader';
import { ApiClientError, apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney, readableStatus, type Paginated } from '../business-review/businessReview';
import styles from '../business-review/reviewWorkspace.module.css';

type Earning = {
  id: string;
  businessId: string;
  reviewId?: string | null;
  businessName: string;
  influencerName: string | null;
  amountPaise: number;
  paidOutPaise: number;
  adjustedPaise: number;
  createdAt: string;
  history: {
    id: string;
    kind: string;
    amountPaise: number;
    reference: string | null;
    reason: string | null;
    reviewer?: string | null;
    createdAt: string;
  }[];
};

type FinanceDecision =
  | { action: 'payout'; amountPaise: number; transferReference: string; reason?: string }
  | { action: 'reverse'; reason: string };

const earningsKey = ['admin', 'business-referral-earnings'];

function FinanceActions({ earning, outstanding }: { earning: Earning; outstanding: number }) {
  const cache = useQueryClient();
  const firstInput = useRef<HTMLInputElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const [action, setAction] = useState<FinanceDecision['action']>();
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [success, setSuccess] = useState('');
  const [reviewedAmount, setReviewedAmount] = useState(0);
  const canPay = outstanding > 0;
  const canReverse = earning.amountPaise + earning.adjustedPaise > 0;
  const payoutChanged = action === 'payout' && outstanding !== reviewedAmount;
  const mutation = useMutation({
    mutationFn: ({ action: next, ...body }: FinanceDecision) => apiFetch(
      `/admin/business-referral-earnings/${earning.id}/${next}`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
    onSuccess: async (_result, decision) => {
      setAction(undefined);
      setSuccess(decision.action === 'payout' ? 'Completed payout recorded.' : 'Earning reversal recorded.');
      await cache.invalidateQueries({ queryKey: earningsKey });
    },
    onError: error => {
      if (error instanceof ApiClientError && error.status === 409) {
        void cache.invalidateQueries({ queryKey: earningsKey });
      }
    },
  });

  useEffect(() => {
    if (action === 'payout') firstInput.current?.focus();
    if (action === 'reverse') reasonInput.current?.focus();
  }, [action]);

  function choose(next?: FinanceDecision['action']) {
    setReference('');
    setReason('');
    setConfirmed(false);
    setReviewedAmount(outstanding);
    setSuccess('');
    mutation.reset();
    setAction(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutation.isPending) return;
    if (action === 'payout' && canPay && !payoutChanged && reference.trim().length >= 3 && confirmed) {
      mutation.mutate({ action, amountPaise: reviewedAmount, transferReference: reference.trim(), reason: reason.trim() || undefined });
    }
    if (action === 'reverse' && canReverse && reason.trim()) {
      mutation.mutate({ action, reason: reason.trim() });
    }
  }

  return (
    <>
      {success ? <p role="status" className="notice success">{success}</p> : null}
      {!action && (canPay || canReverse) ? (
        <div className={styles.actions}>
          {canPay ? <button className="btn secondary" type="button" disabled={mutation.isPending} onClick={() => choose('payout')}>Record completed payout</button> : null}
          {canReverse ? <button className="btn secondary" type="button" disabled={mutation.isPending} onClick={() => choose('reverse')}>Reverse earning</button> : null}
        </div>
      ) : null}
      {action ? (
        <form className={styles.decision} onSubmit={submit}>
          {action === 'payout' ? (
            <>
              <p>Record a completed transfer of {formatMoney(reviewedAmount)} for {earning.businessName}.</p>
              {payoutChanged ? <p className="notice error" role="alert">The outstanding amount changed. Review the current amount before recording a payout.</p> : null}
              <label>
                Transfer reference
                <input ref={firstInput} value={reference} onChange={event => setReference(event.target.value)} minLength={3} maxLength={120} required />
              </label>
            </>
          ) : <p>Reverse the credit for {earning.businessName}. This adds an adjustment and retains the payout history.</p>}
          <label>
            {action === 'reverse' ? 'Reason for reversal' : 'Reconciliation note (optional)'}
            <textarea ref={reasonInput} value={reason} onChange={event => setReason(event.target.value)} maxLength={2000}
              required={action === 'reverse'} rows={3} />
          </label>
          {action === 'payout' ? (
            <label className={styles.checkbox}>
              <input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
              <span>I verified that this transfer completed.</span>
            </label>
          ) : null}
          <div className={styles.actions}>
            <button className="btn" type="submit" disabled={mutation.isPending || payoutChanged || (action === 'reverse' && !canReverse)}>
              {mutation.isPending ? 'Saving…' : action === 'payout' ? 'Confirm completed payout' : 'Confirm reversal'}
            </button>
            <button className="btn secondary" type="button" disabled={mutation.isPending} onClick={() => choose()}>Cancel</button>
          </div>
          {mutation.isError ? <p className="notice error" role="alert">{mutation.error.message}</p> : null}
        </form>
      ) : null}
    </>
  );
}

function EarningsCard({ earning, canReconcile, canReadReview }: { earning: Earning; canReconcile: boolean; canReadReview: boolean }) {
  const balance = earning.amountPaise + earning.adjustedPaise - earning.paidOutPaise;

  return (
    <li className={`card ${styles.stack}`}>
      <div className={styles.heading}>
        <div>
          <h2>{earning.businessName}</h2>
          <p className={styles.source}>{earning.influencerName ?? 'Influencer'} · <time dateTime={earning.createdAt}>{formatDate(earning.createdAt)}</time></p>
        </div>
        {earning.reviewId && canReadReview ? <Link className="btn secondary" href={`/business-review/${earning.reviewId}`}>View submission</Link> : null}
      </div>
      <dl className={styles.facts}>
        <div><dt>Original earning</dt><dd>{formatMoney(earning.amountPaise)}</dd></div>
        <div><dt>Paid out</dt><dd>{formatMoney(earning.paidOutPaise)}</dd></div>
        {earning.adjustedPaise ? <div><dt>Adjustments</dt><dd>{formatMoney(earning.adjustedPaise)}</dd></div> : null}
        <div><dt>{balance < 0 ? 'Overpayment' : 'Outstanding'}</dt><dd>{formatMoney(Math.abs(balance))}</dd></div>
      </dl>
      {earning.history.length ? (
        <details>
          <summary>Transfer and adjustment history</summary>
          <ol className={styles.timeline}>
            {earning.history.map(entry => (
              <li key={entry.id}>
                <strong>{readableStatus(entry.kind)} · {formatMoney(entry.amountPaise)}</strong>
                <div className="muted">
                  <time dateTime={entry.createdAt}>{formatDate(entry.createdAt)}</time>
                  {entry.reviewer ? ` · ${entry.reviewer}` : ''}
                  {entry.reference ? ` · ${entry.reference}` : ''}
                </div>
                {entry.reason ? <p>{entry.reason}</p> : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      {canReconcile ? <FinanceActions earning={earning} outstanding={balance} /> : null}
    </li>
  );
}

function BusinessReferralEarnings() {
  const { user, hasPermission } = useAuth();
  const canRead = hasPermission('orders.manage');
  const canReconcile = canRead && Boolean(user?.roles.some(role => role === 'finance' || role === 'super_admin'));
  const [pages, setPages] = useState([0]);
  const offset = pages[pages.length - 1];
  const query = useQuery({
    queryKey: [...earningsKey, offset],
    queryFn: ({ signal }) => apiFetch<Paginated<Earning>>(`/admin/business-referral-earnings?offset=${offset}`, { signal }),
    enabled: canRead,
  });

  return (
    <>
      <PageHeader icon="bar-chart" tone="teal" title="Business referral earnings" />
      {canRead ? (
        <div className={styles.stack}>
          {query.isPending ? <p role="status">Loading earnings…</p> : null}
          {query.isError ? (
            <div className="notice error" role="alert">
              <p>{query.error.message}</p>
              <button className="btn secondary" type="button" onClick={() => void query.refetch()}>Try again</button>
            </div>
          ) : null}
          {query.data?.data.length === 0 ? <p className="card muted">No business referral earnings recorded.</p> : null}
          {query.data?.data.length ? (
            <ul className={styles.queueRows} aria-label="Business referral earnings">
              {query.data.data.map(earning => (
                <EarningsCard key={earning.id} earning={earning} canReconcile={canReconcile} canReadReview={hasPermission('provider.read')} />
              ))}
            </ul>
          ) : null}
          {query.data && (pages.length > 1 || query.data.nextOffset != null) ? (
            <nav className={styles.actions} aria-label="Earnings pages">
              <button className="btn secondary" type="button" disabled={pages.length === 1} onClick={() => setPages(pages.slice(0, -1))}>Previous</button>
              <span>Page {pages.length}</span>
              <button className="btn secondary" type="button" disabled={query.data.nextOffset == null} onClick={() => {
                if (query.data.nextOffset != null) setPages([...pages, query.data.nextOffset]);
              }}>Next</button>
            </nav>
          ) : null}
        </div>
      ) : <p className="notice error" role="alert">You don’t have permission to view referral earnings.</p>}
    </>
  );
}

export default function BusinessReferralEarningsPage() {
  return <AdminShell><BusinessReferralEarnings /></AdminShell>;
}
