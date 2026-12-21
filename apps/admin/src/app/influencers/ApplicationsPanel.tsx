'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { API_URL, apiFetch, getToken } from '@/lib/api';

const labels = {
  pending: 'Awaiting review',
  changes_requested: 'Changes requested',
  approved: 'Approved',
  rejected: 'Rejected',
  suspended: 'Suspended',
};
const documentLabels = { passport: 'Passport', driving_licence: 'Driving licence' };
const reviewLabels = {
  approve: 'Approve',
  request_changes: 'Request changes',
  reject: 'Reject',
  suspend: 'Suspend',
};
const eventLabels = {
  submitted: 'Application submitted',
  identity_viewed: 'Document viewed',
  evidence_expired: 'Document expired',
  approve: 'Approved',
  request_changes: 'Changes requested',
  reject: 'Rejected',
  suspend: 'Suspended',
};
type Status = keyof typeof labels;
type Decision = keyof typeof reviewLabels;
type Application = {
  id: string;
  version: number;
  legalName: string;
  dateOfBirth: string | null;
  photoUrl: string | null;
  email: string | null;
  phone: string;
  location: string | null;
  documentType: keyof typeof documentLabels;
  status: Status;
  reason: string | null;
  submittedAt: string;
  decidedAt: string | null;
  identityVerifiedAt: string | null;
  evidenceExpiresAt: string | null;
  activeAccount: boolean;
};
type HistoryEntry = {
  id: string;
  version: number;
  event: keyof typeof eventLabels;
  actorId: string | null;
  reason: string | null;
  createdAt: string;
};
const base = '/admin/influencers/applications';
const queryKey = ['admin', 'influencers', 'applications'];
const date = (value: string) => new Date(value).toLocaleString();

function PrivateDocument({ application }: { application: Application }) {
  const [requested, setRequested] = useState(false);
  const [imageUrl, setImageUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const { id, version } = application;
  const available = Boolean(application.evidenceExpiresAt && new Date(application.evidenceExpiresAt) > new Date());

  useEffect(() => {
    if (!requested) return;
    const controller = new AbortController();
    let url: string | undefined;
    const token = getToken();
    void (async () => {
      try {
        const response = await fetch(`${API_URL}${base}/${id}/evidence?version=${version}`, {
          credentials: 'include',
          cache: 'no-store',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(body?.error?.message || 'Could not open the document.');
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setImageUrl(url);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not open the document.');
      }
    })();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, requested, version]);

  if (!available) return <p className="muted">Identity evidence is unavailable.</p>;
  return (
    <section style={{ display: 'grid', gap: 8, justifyItems: 'start' }}>
      {!requested && (
        <button className="btn secondary" type="button" onClick={() => {
          setError(undefined);
          setRequested(true);
        }}>View private document</button>
      )}
      {requested && (
        <button className="btn secondary" type="button" onClick={() => {
          setRequested(false);
          setImageUrl(undefined);
          setError(undefined);
        }}>Close document</button>
      )}
      {requested && !imageUrl && !error && <p className="muted" role="status">Opening document…</p>}
      {error && <p role="alert">{error}</p>}
      {imageUrl && (
        // Blob URLs keep reviewer-authenticated evidence out of the public image cache.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="Private identity document submitted by the applicant" src={imageUrl}
          style={{ maxWidth: '100%', maxHeight: 640, objectFit: 'contain' }} />
      )}
    </section>
  );
}

function ReviewApplication({ application, onDecision }: { application: Application; onDecision: () => void }) {
  const queryClient = useQueryClient();
  const [showHistory, setShowHistory] = useState(false);
  const { id, version } = application;
  const historyKey = [...queryKey, id, 'history'];
  const history = useQuery({
    queryKey: historyKey,
    queryFn: ({ signal }) => apiFetch<{ history: HistoryEntry[] }>(`${base}/${id}/history`, { signal }),
    enabled: showHistory,
    gcTime: 0,
  });
  const mutation = useMutation({
    mutationFn: (body: { decision: Decision; reason: string }) => apiFetch(`${base}/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ version, ...body }),
    }),
    onSuccess: async () => {
      onDecision();
      await queryClient.invalidateQueries({ queryKey });
    },
  });
  const pending = application.status === 'pending';
  const canSuspend = application.status === 'approved';
  const decide = (decision: Decision, reason: string) => mutation.mutate({ decision, reason });

  return (
    <section aria-label="Application details" style={{ display: 'grid', gap: 12 }}>
      <p>{application.email ? `${application.email} · ` : ''}{application.phone}</p>
      <p>Location: {application.location || 'Not added'}</p>
      {application.photoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="Applicant photo" src={application.photoUrl} width={104} height={104} style={{ borderRadius: '50%', objectFit: 'cover' }} />
      ) : null}
      <p>Date of birth: {application.dateOfBirth || 'Not added'}</p>
      {application.reason && <p>{application.reason}</p>}
      {application.identityVerifiedAt && <p>Identity verified {date(application.identityVerifiedAt)}</p>}
      {pending && application.evidenceExpiresAt && <p>Evidence expires {date(application.evidenceExpiresAt)}</p>}
      {pending && <PrivateDocument application={application} />}
      {pending && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" type="button" disabled={mutation.isPending || !application.activeAccount}
            onClick={() => decide('approve', 'Approved by reviewer.')}>{mutation.isPending ? 'Saving…' : 'Approve'}</button>
          <button className="btn secondary" type="button" disabled={mutation.isPending}
            onClick={() => decide('reject', 'Rejected by reviewer.')}>Reject</button>
        </div>
      )}
      {canSuspend && (
        <button className="btn secondary" type="button" disabled={mutation.isPending}
          onClick={() => decide('suspend', 'Suspended by reviewer.')}>{mutation.isPending ? 'Saving…' : 'Suspend'}</button>
      )}
      {mutation.error && <p role="alert">{mutation.error.message}</p>}
      <button className="btn secondary" type="button" aria-expanded={showHistory} style={{ justifySelf: 'start' }}
        onClick={() => setShowHistory(value => !value)}>{showHistory ? 'Hide history' : 'Show history'}</button>
      {showHistory && (
        <>
          {history.isLoading && <p role="status">Loading history…</p>}
          {history.error && <p role="alert">{history.error.message}</p>}
          {history.data?.history.length ? (
            <ul>
              {history.data.history.map(entry => (
                <li key={entry.id}>
                  {eventLabels[entry.event]} · Submission {entry.version} · {date(entry.createdAt)}
                  {entry.actorId && <> · {entry.actorId}</>}
                  {entry.reason && <> · {entry.reason}</>}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}

export function ApplicationsPanel() {
  const [status, setStatus] = useState<Status>('pending');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [notice, setNotice] = useState(false);
  const queue = useQuery({
    queryKey: [...queryKey, status, page],
    queryFn: ({ signal }) => apiFetch<{ applications: Application[]; hasNextPage: boolean }>(`${base}?status=${status}&page=${page}`, { signal }),
    gcTime: 0,
  });
  return (
    <section className="card">
      <h2>Influencer Applications</h2>
      <label>
        Status{' '}
        <select value={status} onChange={event => {
          setSelected(undefined);
          setPage(0);
          setStatus(event.target.value as Status);
        }}>
          {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {notice && <p role="status">Decision saved.</p>}
      {queue.isLoading && <p role="status">Loading applications…</p>}
      {queue.error && <p role="alert">{queue.error.message}</p>}
      {queue.data?.applications.length === 0 && <p className="muted">No applications on this page.</p>}
      {queue.data?.applications.map(application => (
        <article key={application.id} style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'start' }}>
            <div>
              <h3>{application.legalName}</h3>
              <p className="muted">{documentLabels[application.documentType]} · {date(application.submittedAt)}</p>
              {!application.activeAccount && <p className="muted">Account inactive</p>}
            </div>
            <button className="btn secondary" type="button" aria-expanded={selected === application.id}
              onClick={() => {
                setNotice(false);
                setSelected(current => current === application.id ? undefined : application.id);
              }}>
              {selected === application.id ? 'Close' : 'Open application'}
            </button>
          </div>
          {selected === application.id && (
            <ReviewApplication key={`${application.id}:${application.version}`} application={application} onDecision={() => {
              setSelected(undefined);
              setNotice(true);
            }} />
          )}
        </article>
      ))}
      {(page > 0 || queue.data?.hasNextPage) && (
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <button className="btn secondary" type="button" disabled={page === 0} onClick={() => {
            setSelected(undefined);
            setPage(value => value - 1);
          }}>Previous</button>
          <button className="btn secondary" type="button" disabled={!queue.data?.hasNextPage} onClick={() => {
            setSelected(undefined);
            setPage(value => value + 1);
          }}>Next</button>
        </div>
      )}
    </section>
  );
}
