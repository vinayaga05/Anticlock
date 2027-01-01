'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageHeader } from '@/components/PageHeader';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  formatDate,
  paymentLabel,
  readableStatus,
  reviewStatuses,
  statusTone,
  type BusinessReviewRow,
  type Paginated,
  type ReviewStatus,
} from './businessReview';
import styles from './reviewWorkspace.module.css';

export default function BusinessReviewPage() {
  return <AdminShell><BusinessReviewQueue /></AdminShell>;
}

function BusinessReviewQueue() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('provider.read');
  const [status, selectStatus] = useState<ReviewStatus | 'all'>('pending_review');
  const [pages, setPages] = useState([0]);
  const offset = pages[pages.length - 1];
  const query = useQuery({
    queryKey: ['admin', 'business-review', 'list', status, offset],
    queryFn: ({ signal }) => apiFetch<Paginated<BusinessReviewRow>>(
      `/admin/business-review?status=${status}&offset=${offset}`, { signal },
    ),
    enabled: canRead,
  });

  return (
    <>
      <PageHeader icon="clipboard" tone="blue" title="Business Review" />
      {canRead ? (
        <div className={styles.stack}>
          <div className={styles.controls}>
            <label>
              Review status{' '}
              <select value={status} onChange={event => {
                selectStatus(event.target.value as ReviewStatus | 'all');
                setPages([0]);
              }}>
                <option value="all">All statuses</option>
                {Object.entries(reviewStatuses).filter(([value]) => value !== 'draft').map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
          {query.isPending ? <p role="status">Loading business submissions…</p> : null}
          {query.isError ? (
            <div className="notice error" role="alert">
              <p>{query.error.message}</p>
              <button type="button" className="btn secondary" onClick={() => void query.refetch()}>Try again</button>
            </div>
          ) : null}
          {query.data?.data.length === 0 ? <p className="card muted">No business submissions in this view.</p> : null}
          {query.data?.data.length ? (
            <ul className={styles.queueRows} aria-label="Business submissions">
              {query.data.data.map(row => (
                <li key={row.id} className="card">
                  <div className={styles.heading}>
                    <div>
                      <h2>{row.name}</h2>
                      <p className={styles.source}>{row.source === 'influencer' ? 'Influencer referral' : 'Owner submission'} · {readableStatus(row.visibility)}</p>
                    </div>
                    <Link className="btn secondary" href={`/business-review/${row.id}`} aria-label={`View ${row.name}`}>View submission</Link>
                  </div>
                  <dl className={styles.facts}>
                    <div><dt>Admin review</dt><dd><span className="badge" data-tone={statusTone(row.reviewStatus)}>{reviewStatuses[row.reviewStatus]}</span></dd></div>
                    <div><dt>Owner</dt><dd>{row.ownerName ? `${row.ownerName} · ` : ''}{row.ownerStatus === 'accepted' ? 'Assigned' : readableStatus(row.ownerStatus)}</dd></div>
                    <div><dt>Influencer confirmation</dt><dd>{row.influencerName ? `${row.influencerName} · ` : ''}{readableStatus(row.influencerStatus)}</dd></div>
                    <div><dt>Publication payment</dt><dd>{paymentLabel(row)}</dd></div>
                    <div><dt>Last updated</dt><dd><time dateTime={row.updatedAt}>{formatDate(row.updatedAt)}</time></dd></div>
                  </dl>
                </li>
              ))}
            </ul>
          ) : null}
          {query.data && (pages.length > 1 || query.data.nextOffset != null) ? (
            <nav className={styles.actions} aria-label="Business review pages">
              <button className="btn secondary" type="button" disabled={pages.length === 1} onClick={() => setPages(pages.slice(0, -1))}>Previous</button>
              <span>Page {pages.length}</span>
              <button className="btn secondary" type="button" disabled={query.data.nextOffset == null} onClick={() => {
                if (query.data.nextOffset != null) setPages([...pages, query.data.nextOffset]);
              }}>Next</button>
            </nav>
          ) : null}
        </div>
      ) : <p className="notice error" role="alert">You don’t have permission to view business submissions.</p>}
    </>
  );
}
