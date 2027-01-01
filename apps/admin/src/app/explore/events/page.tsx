'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExploreEvent, ExploreReviewRequest } from '@anticlock/contracts';
import { useEffect, useRef, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageHeader } from '@/components/PageHeader';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const FILTERS = ['pending_review', 'changes_requested', 'approved', 'rejected', 'suspended', 'archived'] as const;
type Action = ExploreReviewRequest['action'];

function actionsFor(status: string): Action[] {
  if (status === 'pending_review') return ['approve', 'request_changes', 'reject'];
  if (status === 'approved') return ['suspend', 'archive'];
  if (status === 'suspended') return ['restore', 'archive'];
  return [];
}

export default function EventReviewPage() {
  const { user, hasPermission } = useAuth();
  const qc = useQueryClient();
  const [status, setStatus] = useState('pending_review');
  const [selected, setSelected] = useState<ExploreEvent | null>(null);
  const [action, setAction] = useState<Action>('approve');
  const [reason, setReason] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal();
  }, [selected]);
  const query = useQuery({
    queryKey: ['admin', 'explore', 'events', status],
    enabled: Boolean(user && hasPermission('catalog.read')),
    queryFn: () => apiFetch<{ events: ExploreEvent[] }>(`/admin/explore/events?status=${status}&limit=100`),
  });
  const review = useMutation({
    mutationFn: (input: { id: string; body: ExploreReviewRequest }) => apiFetch<{ event: ExploreEvent }>(`/admin/explore/events/${input.id}/review`, {
      method: 'POST', body: JSON.stringify(input.body),
    }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'explore', 'events'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      dialog.current?.close();
      setSelected(null);
      setReason('');
    },
  });
  const open = (event: ExploreEvent) => {
    const first = actionsFor(event.reviewStatus)[0];
    if (!first) return;
    review.reset();
    setSelected(event); setAction(first); setReason('');
  };
  const needsReason = ['request_changes', 'reject', 'suspend'].includes(action);
  const reviewed = review.data?.event;
  const visibility = reviewed?.reviewStatus === 'approved'
    ? reviewed.requestedVisibility === 'public' ? 'Eligible for discovery in Explore.' : 'Visibility follows the event’s audience settings.'
    : 'The event stays out of public Explore discovery.';

  return (
    <AdminShell>
      <PageHeader icon="ticket" tone="rose" title="Event review" />
      {reviewed && <p className="notice success" role="status">{reviewed.title} · {reviewed.reviewStatus.replaceAll('_', ' ')}. {visibility}</p>}
      <div className="toolbar" style={{ justifyContent: 'flex-start' }}>
        {FILTERS.map(item => <button key={item} type="button" className={status === item ? 'btn' : 'btn secondary'} aria-pressed={status === item} onClick={() => setStatus(item)}>{item.replaceAll('_', ' ')}</button>)}
      </div>
      <div className="card">
        {query.isLoading ? <p className="muted">Loading events…</p> : null}
        {query.error ? <p className="error">{(query.error as Error).message}</p> : null}
        {query.data?.events.length === 0 ? <p className="muted">No events in this queue.</p> : null}
        {query.data?.events.length ? <table className="table"><thead><tr><th>Event</th><th>Creator</th><th>Starts</th><th>Visibility</th><th>Capacity</th><th /></tr></thead><tbody>
          {query.data.events.map(event => <tr key={event.id}>
            <td><div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>{event.media[0]?.url ? <img src={event.media[0].url} alt="" style={{ width: 56, height: 48, borderRadius: 8, objectFit: 'cover' }} /> : null}<div><strong>{event.title}</strong><div className="muted">{event.categoryId}</div></div></div></td>
            <td>{event.publisher.displayName}</td><td>{new Date(event.startsAt).toLocaleString()}</td><td>{event.requestedVisibility.replaceAll('_', ' ')}</td><td>{event.capacity}</td>
            <td>{hasPermission('moderation.act') && actionsFor(event.reviewStatus).length ? <button type="button" className="btn secondary small" onClick={() => open(event)}>Review</button> : null}</td>
          </tr>)}
        </tbody></table> : null}
      </div>
      {selected && (
        <dialog className="admin-dialog" ref={dialog} aria-labelledby="event-review-title"
          onCancel={event => { if (review.isPending) event.preventDefault(); }}
          onClose={() => setSelected(null)}>
          <h2 id="event-review-title">Review {selected.title}</h2>
          <form onSubmit={event => {
            event.preventDefault();
            review.mutate({ id: selected.id, body: { action, ...(reason.trim() ? { reason: reason.trim() } : {}) } });
          }}>
            <div className="field">
              <label htmlFor="event-action">Decision</label>
              <select id="event-action" value={action} onChange={event => setAction(event.target.value as Action)}>
                {actionsFor(selected.reviewStatus).map(item => <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="event-reason">Reason {needsReason ? '(required)' : '(optional)'}</label>
              <textarea id="event-reason" rows={4} value={reason} onChange={event => setReason(event.target.value)} required={needsReason} />
            </div>
            {review.error && <p className="notice error" role="alert">{review.error.message}</p>}
            <div className="toolbar" style={{ justifyContent: 'flex-end', marginBottom: 0 }}>
              <button type="button" className="btn secondary" disabled={review.isPending} onClick={() => dialog.current?.close()}>Cancel</button>
              <button type="submit" className="btn" disabled={review.isPending || (needsReason && !reason.trim())}>{review.isPending ? 'Saving…' : 'Save decision'}</button>
            </div>
          </form>
        </dialog>
      )}
    </AdminShell>
  );
}
