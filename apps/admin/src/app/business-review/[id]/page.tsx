'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { ApiClientError, apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  formatDate,
  paymentLabel,
  readableStatus,
  reviewActions,
  reviewStatuses,
  statusTone,
  type BusinessReviewDetail,
  type ReviewAction,
} from '../businessReview';
import styles from '../reviewWorkspace.module.css';

const actionMessages: Record<ReviewAction, string> = {
  approve: 'Grant the Admin Approved badge to this listing.',
  request_changes: 'Return this listing to the submitter with the requested changes.',
  reject: 'Reject this submission and remove the listing from public discovery.',
  unpublish: 'Remove the listing from public discovery.',
};

const submitLabels: Record<ReviewAction, string> = {
  approve: 'Approve listing',
  request_changes: 'Send change request',
  reject: 'Reject listing',
  unpublish: 'Unpublish listing',
};

type Decision = { action: ReviewAction; reason?: string; version: number; allowDuplicate?: boolean };

function ReviewDecision({ business }: { business: BusinessReviewDetail }) {
  const cache = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const [selected, select] = useState<Pick<Decision, 'action' | 'version'>>();
  const [reason, setReason] = useState('');
  const [distinctBusiness, setDistinctBusiness] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const requiresDuplicateResolution = selected?.action === 'approve' && business.duplicates.length > 0;
  const reasonRequired = selected?.action !== 'approve' || requiresDuplicateResolution;
  const staleSelection = selected != null && selected.version !== business.version;
  const review = useMutation({
    mutationFn: (body: Decision) => apiFetch(
      `/admin/business-review/${business.id}/review`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
    onSuccess: async () => {
      select(undefined);
      setConfirmation('Review decision saved.');
      heading.current?.focus();
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['admin', 'business-review'] }),
        cache.invalidateQueries({ queryKey: ['admin', 'business-referral-earnings'] }),
      ]);
    },
    onError: error => {
      if (error instanceof ApiClientError && error.status === 409) {
        void cache.invalidateQueries({ queryKey: ['admin', 'business-review'] });
      }
    },
  });

  useEffect(() => {
    if (selected) reasonInput.current?.focus();
  }, [selected]);

  function choose(action?: ReviewAction) {
    select(action ? { action, version: business.version } : undefined);
    setReason('');
    setDistinctBusiness(false);
    setConfirmation('');
    review.reset();
    if (!action) heading.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || staleSelection || review.isPending) return;
    const note = reason.trim();
    if ((reasonRequired && !note) || (requiresDuplicateResolution && !distinctBusiness)) return;
    review.mutate({
      ...selected,
      reason: note || undefined,
      allowDuplicate: requiresDuplicateResolution ? distinctBusiness : undefined,
    });
  }

  return (
    <section className="card" aria-labelledby="review-decision">
      <h2 id="review-decision" ref={heading} tabIndex={-1}>Review decision</h2>
      {confirmation ? <p className="notice success" role="status">{confirmation}</p> : null}
      {business.blockers.length ? (
        <ul>
          {business.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}
        </ul>
      ) : null}
      {!selected && business.allowedActions.length > 0 ? (
        <div className={styles.actions}>
          {business.allowedActions.map(action => (
            <button key={action} type="button" className={action === 'approve' ? 'btn' : 'btn secondary'}
              disabled={review.isPending} onClick={() => choose(action)}>{reviewActions[action]}</button>
          ))}
        </div>
      ) : null}
      {!selected && business.allowedActions.length === 0 && !business.blockers.length && !confirmation ? (
        <p className="muted">No review decisions are available at this stage.</p>
      ) : null}
      {selected ? (
        <form className={styles.decision} onSubmit={submit}>
          <p>{actionMessages[selected.action]}</p>
          {staleSelection ? <p className="notice error" role="alert">This submission changed. Review the current details before choosing a decision again.</p> : null}
          <label>
            {selected.action === 'request_changes' ? 'Changes requested from the submitter' : reasonRequired ? 'Reason for decision' : 'Review note (optional)'}
            <textarea ref={reasonInput} value={reason} rows={3} maxLength={2000} required={reasonRequired}
              onChange={event => setReason(event.target.value)} />
          </label>
          {requiresDuplicateResolution ? (
            <label className={styles.checkbox}>
              <input type="checkbox" required checked={distinctBusiness} onChange={event => setDistinctBusiness(event.target.checked)} />
              <span>I reviewed the possible matches and confirmed that this is a distinct business.</span>
            </label>
          ) : null}
          <div className={styles.actions}>
            <button className="btn" type="submit" disabled={review.isPending || staleSelection}>
              {review.isPending ? 'Saving decision…' : submitLabels[selected.action]}
            </button>
            <button className="btn secondary" type="button" disabled={review.isPending} onClick={() => choose()}>Cancel</button>
          </div>
          {review.isError ? <p className="notice error" role="alert">{review.error.message}</p> : null}
        </form>
      ) : null}
    </section>
  );
}

function displayFieldName(value: string) {
  return readableStatus(value.replace(/([a-z])([A-Z])/g, '$1 $2'));
}

function SnapshotValue({ value }: { value: unknown }): ReactNode {
  if (value == null || value === '') return <span className="muted">Not provided</span>;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    return value.length ? <ul>{value.map((item, i) => <li key={i}><SnapshotValue value={item} /></li>)}</ul> : <span className="muted">Not provided</span>;
  }
  if (typeof value === 'object') return <SnapshotFields details={value as Record<string, unknown>} />;
  return String(value);
}

function SnapshotFields({ details }: { details: Record<string, unknown> }) {
  return Object.keys(details).length ? (
    <dl className={styles.fieldList}>
      {Object.entries(details).map(([key, value]) => (
        <div key={key}><dt>{displayFieldName(key)}</dt><dd><SnapshotValue value={value} /></dd></div>
      ))}
    </dl>
  ) : <span className="muted">No details provided</span>;
}

function BusinessSubmission({ id }: { id: string }) {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('provider.read');
  const canReview = hasPermission('provider.verify');
  const query = useQuery({
    queryKey: ['admin', 'business-review', 'detail', id],
    queryFn: ({ signal }) => apiFetch<{ data: BusinessReviewDetail }>(`/admin/business-review/${id}`, { signal }),
    enabled: canRead,
  });
  const business = query.data?.data;

  return (
    <>
      <header className="page-header">
        <PageTitle icon="clipboard" tone="blue" title={business?.name ?? 'Business submission'} />
        {business ? <span className="badge" data-tone={statusTone(business.reviewStatus)}>{reviewStatuses[business.reviewStatus]}</span> : null}
      </header>
      {!canRead ? <p className="notice error" role="alert">You don’t have permission to view this submission.</p> : (
        <>
          {query.isPending ? <p role="status">Loading business submission…</p> : null}
          {query.isError ? (
            <div className="notice error" role="alert">
              <p>{query.error.message}</p>
              <button className="btn secondary" type="button" onClick={() => void query.refetch()}>Try again</button>
            </div>
          ) : null}
          {business ? (
            <div className={styles.stack}>
              <section className="card" aria-labelledby="publication-requirements">
                <h2 id="publication-requirements">Publication requirements</h2>
                <dl className={styles.facts}>
                  <div><dt>Submission</dt><dd>{business.source === 'influencer' ? 'Influencer referral' : 'Owner submission'}</dd></div>
                  <div><dt>Visibility</dt><dd>{readableStatus(business.visibility)}</dd></div>
                  <div><dt>Owner assignment</dt><dd>{business.ownerName ? `${business.ownerName} · ` : ''}{business.ownerStatus === 'accepted' ? 'Assigned' : readableStatus(business.ownerStatus)}</dd></div>
                  <div><dt>Influencer confirmation</dt><dd>{business.influencerName ? `${business.influencerName} · ` : ''}{readableStatus(business.influencerStatus)}</dd></div>
                  <div><dt>Publication payment</dt><dd>{paymentLabel(business)}</dd></div>
                  <div><dt>Last updated</dt><dd><time dateTime={business.updatedAt}>{formatDate(business.updatedAt)}</time></dd></div>
                </dl>
              </section>
              <section className="card" aria-labelledby="business-details">
                <div className={styles.heading}>
                  <h2 id="business-details">Business details</h2>
                  <Link href={`/providers/${business.id}`} className="btn secondary">Open provider application</Link>
                </div>
                <SnapshotFields details={business.details} />
              </section>
              <section className="card" aria-labelledby="duplicate-review">
                <h2 id="duplicate-review">Possible duplicates</h2>
                {business.duplicates.length ? (
                  <ul className={styles.timeline}>
                    {business.duplicates.map(duplicate => (
                      <li key={duplicate.id}>
                        <strong>{duplicate.name}</strong>{' '}
                        {duplicate.exact ? <span className="badge" data-tone="danger">Existing match</span> : null}
                        <p>{duplicate.reason}</p><p className="muted">{duplicate.id}</p>
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted">No possible matches found.</p>}
              </section>
              {canReview ? <ReviewDecision business={business} /> : null}
              <section className="card" aria-labelledby="review-history">
                <h2 id="review-history">Review history</h2>
                {business.history.length ? (
                  <ol className={styles.timeline}>
                    {business.history.map(entry => (
                      <li key={entry.id}>
                        <strong>{reviewActions[entry.action]}</strong>
                        <div className="muted">
                          <time dateTime={entry.createdAt}>{formatDate(entry.createdAt)}</time>
                          {entry.reviewer ? ` · ${entry.reviewer}` : ''}
                        </div>
                        {entry.reason ? <p>{entry.reason}</p> : null}
                      </li>
                    ))}
                  </ol>
                ) : <p className="muted">No review decisions yet.</p>}
              </section>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

export default function BusinessSubmissionPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <AdminShell breadcrumbs={[{ label: 'Business Review', href: '/business-review' }, { label: 'Submission' }]}>
      <BusinessSubmission id={encodeURIComponent(id)} />
    </AdminShell>
  );
}
