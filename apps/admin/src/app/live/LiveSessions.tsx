'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { formatLocalDate } from '@/lib/adminFormats';
import { apiFetch } from '@/lib/api';
import { humanLabel, LiveDialog, liveKey, livePath, PageButtons, PageFeedback, useLivePage, type HistoryTarget } from './liveControls';
import styles from './live.module.css';

type Session = {
  id: string;
  title: string;
  hostName: string | null;
  hostProfileType: 'personal' | 'business';
  hostProfileId: string;
  audience: 'public' | 'followers';
  practice: boolean;
  status: 'backstage' | 'starting' | 'live' | 'ending';
  viewerCount: number;
  peakViewerCount: number;
  startedAt: string | null;
  hostHeartbeatAt: string;
};

type Moderator = { userId: string; name: string; handle: string | null };

export function LiveSessions({ showHistory }: { showHistory: (session: HistoryTarget) => void }) {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<{ kind: 'stop' | 'moderators'; session: Session } | null>(null);
  const [notice, setNotice] = useState('');
  const sessions = useLivePage<Session>('sessions', page, {}, 15_000);

  return (
    <section className="card" aria-labelledby="live-active-heading">
      <div className={styles.sectionHeader}>
        <h2 id="live-active-heading">Active broadcasts</h2>
        <button type="button" className="btn secondary" disabled={sessions.isFetching} onClick={() => void sessions.refetch()}>
          {sessions.isFetching ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {notice ? <p className="notice success" role="status">{notice}</p> : null}
      <PageFeedback query={sessions} empty="There are no active broadcasts." />
      <ul className={styles.list}>
        {sessions.data?.data.map(session => (
          <li key={session.id} className={styles.item}>
            <div>
              <h3>{session.title}</h3>
              <p>{session.hostName ?? 'Unavailable host'} · {humanLabel(session.hostProfileType)}</p>
              <div className={styles.facts}>
                <span className="badge" data-tone={session.status === 'live' ? 'success' : 'warning'}>{humanLabel(session.status)}</span>
                {session.practice ? <span>Practice</span> : <span>{session.audience === 'followers' ? 'Followers only' : 'Public'}</span>}
                <span>{session.viewerCount} watching</span>
                <span>{session.peakViewerCount} peak</span>
                {session.startedAt ? <span>Started {formatLocalDate(session.startedAt)}</span> : null}
                <span>Last host check-in {formatLocalDate(session.hostHeartbeatAt)}</span>
              </div>
            </div>
            <div className={styles.actions}>
              {session.status !== 'ending' ? (
                <button type="button" className="btn secondary" onClick={() => setAction({ kind: 'moderators', session })} aria-label={`Manage moderators for ${session.title}`}>
                  Moderators
                </button>
              ) : null}
              <button type="button" className="btn secondary" onClick={() => showHistory(session)} aria-label={`View history for ${session.title}`}>
                History
              </button>
              <button type="button" className={`btn secondary ${styles.danger}`} onClick={() => setAction({ kind: 'stop', session })} aria-label={`Stop broadcast ${session.title}`}>
                {session.status === 'ending' ? 'Retry stop' : 'Stop broadcast'}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <PageButtons page={page} hasMore={sessions.data?.meta.hasMore} setPage={setPage} />
      {action?.kind === 'stop' ? <StopDialog session={action.session} onClose={() => setAction(null)} onStopped={() => {
        setNotice(`Stop requested for ${action.session.title}.`);
        setAction(null);
      }} /> : null}
      {action?.kind === 'moderators' ? <ModeratorsDialog session={action.session} onClose={() => setAction(null)} /> : null}
    </section>
  );
}

function StopDialog({ session, onClose, onStopped }: { session: Session; onClose: () => void; onStopped: () => void }) {
  const queryClient = useQueryClient();
  const stop = useMutation({
    mutationFn: () => apiFetch<void>(`${livePath}/sessions/${session.id}/stop`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...liveKey, 'sessions'] });
      void queryClient.invalidateQueries({ queryKey: [...liveKey, 'history'] });
      onStopped();
    },
  });

  return (
    <LiveDialog title="Stop broadcast?" pending={stop.isPending} onClose={onClose}>
      <p>{session.title} will close for the host and everyone watching.</p>
      {stop.error ? <p className="notice error" role="alert">{stop.error.message}</p> : null}
      <div className={styles.actions}>
        <button type="button" className="btn secondary" autoFocus disabled={stop.isPending} onClick={onClose}>Keep broadcast open</button>
        <button type="button" className={`btn secondary ${styles.danger}`} disabled={stop.isPending} onClick={() => stop.mutate()}>
          {stop.isPending ? 'Stopping…' : 'Stop broadcast'}
        </button>
      </div>
    </LiveDialog>
  );
}

function ModeratorsDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const [userId, setUserId] = useState('');
  const [notice, setNotice] = useState('');
  const queryClient = useQueryClient();
  const moderatorPath = `${livePath}/sessions/${session.id}/moderators`;
  const moderatorKey = [...liveKey, 'moderators', session.id];
  const moderators = useQuery({
    queryKey: moderatorKey,
    queryFn: ({ signal }) => apiFetch<{ data: Moderator[] }>(moderatorPath, { signal }),
  });
  const update = useMutation({
    mutationFn: ({ id, grant }: { id: string; grant: boolean }) => apiFetch<void>(`${moderatorPath}/${encodeURIComponent(id)}`, {
      method: grant ? 'PUT' : 'DELETE',
    }),
    onSuccess: (_, { grant }) => {
      if (grant) setUserId('');
      setNotice(grant ? 'Moderator added.' : 'Moderator access removed.');
      void queryClient.invalidateQueries({ queryKey: moderatorKey });
      void queryClient.invalidateQueries({ queryKey: [...liveKey, 'history'] });
    },
  });

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice('');
    update.mutate({ id: userId.trim(), grant: true });
  }

  return (
    <LiveDialog title={`Moderators · ${session.title}`} pending={update.isPending} onClose={onClose}>
      <p>Moderators can manage comments and viewers in this broadcast.</p>
      <form className={styles.filterForm} onSubmit={add}>
        <div className={`field ${styles.stretchField}`}>
          <label htmlFor="live-moderator-id">Knock user ID</label>
          <input id="live-moderator-id" value={userId} maxLength={36} required onChange={event => setUserId(event.target.value)} aria-describedby="live-moderator-help" />
        </div>
        <button type="submit" className="btn" disabled={update.isPending || !userId.trim()}>Add moderator</button>
      </form>
      <p id="live-moderator-help" className="muted">Find a user ID in <Link href="/app-users">App users</Link>.</p>
      {notice ? <p className="notice success" role="status">{notice}</p> : null}
      {update.error ? <p className="notice error" role="alert">{update.error.message}</p> : null}
      {moderators.isPending ? <p className="muted" role="status">Loading moderators…</p> : null}
      {moderators.error ? <p className="notice error" role="alert">{moderators.error.message}</p> : null}
      {moderators.data?.data.length === 0 ? <p className="muted">No moderators assigned.</p> : null}
      <ul className={styles.list}>
        {moderators.data?.data.map(moderator => (
          <li className={styles.item} key={moderator.userId}>
            <div><h3>{moderator.name}</h3>{moderator.handle ? <p className="muted">@{moderator.handle}</p> : null}</div>
            <button type="button" className="btn secondary" disabled={update.isPending} aria-label={`Remove moderator access for ${moderator.name}`}
              onClick={() => { setNotice(''); update.mutate({ id: moderator.userId, grant: false }); }}>
              Remove access
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="btn secondary" autoFocus disabled={update.isPending} onClick={onClose}>Done</button>
    </LiveDialog>
  );
}

type HistoryEvent = {
  id: string;
  sessionId: string;
  title: string;
  actorKind: 'mobile' | 'admin' | 'system';
  actorName: string | null;
  action: string;
  targetUserId: string | null;
  commentId: string | null;
  createdAt: string;
};

export function LiveHistory({ target, reset }: { target: HistoryTarget | null; reset: () => void }) {
  const [page, setPage] = useState(1);
  const history = useLivePage<HistoryEvent>('history', page, target ? { sessionId: target.id } : {});

  return (
    <section className="card" aria-labelledby="live-history-heading">
      <div className={styles.sectionHeader}>
        <h2 id="live-history-heading">Moderation history</h2>
        {target ? <button type="button" className="btn secondary" onClick={() => { setPage(1); reset(); }}>Show all broadcasts</button> : null}
      </div>
      {target ? <p className="muted">{target.title}</p> : null}
      <PageFeedback query={history} empty="No moderation actions recorded." />
      <ul className={styles.list}>
        {history.data?.data.map(event => (
          <li className={styles.item} key={event.id}>
            <div>
              <h3>{humanLabel(event.action)}</h3>
              <p>{event.title} · {event.actorName ?? humanLabel(event.actorKind)}</p>
              <div className={styles.facts}>
                {event.targetUserId ? <span>User {event.targetUserId}</span> : null}
                {event.commentId ? <span>Comment {event.commentId}</span> : null}
              </div>
            </div>
            <time className="muted" dateTime={event.createdAt}>{formatLocalDate(event.createdAt)}</time>
          </li>
        ))}
      </ul>
      <PageButtons page={page} hasMore={history.data?.meta.hasMore} setPage={setPage} />
    </section>
  );
}
