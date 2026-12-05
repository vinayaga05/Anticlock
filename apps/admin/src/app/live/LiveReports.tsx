'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { formatLocalDate } from '@/lib/adminFormats';
import { apiFetch } from '@/lib/api';
import { humanLabel, LiveDialog, liveKey, livePath, PageButtons, PageFeedback, useLivePage, type HistoryTarget } from './liveControls';
import styles from './live.module.css';

type ReportStatus = 'open' | 'resolved' | 'dismissed';
type Report = {
  id: string;
  sessionId: string;
  title: string;
  commentId: string | null;
  commentBody: string | null;
  reporterName: string | null;
  reason: string;
  status: ReportStatus;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
};

export function LiveReports({ showHistory }: { showHistory: (target: HistoryTarget) => void }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<ReportStatus>('open');
  const [selected, setSelected] = useState<Report | null>(null);
  const [notice, setNotice] = useState('');
  const reports = useLivePage<Report>('reports', page, { status });

  return (
    <section className="card" aria-labelledby="live-reports-heading">
      <div className={styles.sectionHeader}><h2 id="live-reports-heading">Reports</h2></div>
      <div className={`field ${styles.filters}`}>
        <label htmlFor="live-report-status">Status</label>
        <select id="live-report-status" value={status} onChange={event => {
          setPage(1);
          setNotice('');
          setStatus(event.target.value as ReportStatus);
        }}>
          <option value="open">Open</option>
          <option value="resolved">Resolved</option>
          <option value="dismissed">Dismissed</option>
        </select>
      </div>
      {notice ? <p className="notice success" role="status">{notice}</p> : null}
      <PageFeedback query={reports} empty={`No ${status} reports.`} />
      <ul className={styles.list}>
        {reports.data?.data.map(report => (
          <li key={report.id} className={styles.item}>
            <div>
              <h3>{report.title}</h3>
              <p>{report.reason}</p>
              <div className={styles.facts}>
                <span>{report.commentId ? 'Comment report' : 'Broadcast report'}</span>
                <time dateTime={report.createdAt}>{formatLocalDate(report.createdAt)}</time>
              </div>
            </div>
            <div className={styles.actions}>
              <button type="button" className="btn secondary" onClick={() => showHistory({ id: report.sessionId, title: report.title })} aria-label={`View history for ${report.title}`}>
                History
              </button>
              <button type="button" className="btn secondary" onClick={() => setSelected(report)} aria-label={`Review report for ${report.title}`}>
                {report.status === 'open' ? 'Review' : 'Details'}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <PageButtons page={page} hasMore={reports.data?.meta.hasMore} setPage={setPage} />
      {selected ? <ReportDialog report={selected} onClose={() => setSelected(null)} onReviewed={decision => {
        setNotice(`Report ${decision}.`);
        setSelected(null);
      }} /> : null}
    </section>
  );
}

function ReportDialog({ report, onClose, onReviewed }: {
  report: Report;
  onClose: () => void;
  onReviewed: (status: 'dismissed' | 'resolved') => void;
}) {
  const [note, setNote] = useState('');
  const [decision, setDecision] = useState<'resolved' | 'dismissed'>('resolved');
  const queryClient = useQueryClient();
  const review = useMutation({
    mutationFn: () => apiFetch(`${livePath}/reports/${report.id}`, { method: 'PATCH', body: JSON.stringify({ status: decision, note }) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...liveKey, 'reports'] });
      void queryClient.invalidateQueries({ queryKey: [...liveKey, 'history'] });
      onReviewed(decision);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    review.mutate();
  }

  return (
    <LiveDialog title={report.status === 'open' ? 'Review Live report' : 'Live report details'} pending={review.isPending} onClose={onClose}>
      <div className={styles.details}>
        <p><strong>{report.title}</strong> · {humanLabel(report.status)}</p>
        <p><strong>Reason</strong> {report.reason}</p>
        {report.commentId ? <p><strong>Reported comment</strong> {report.commentBody ?? 'Comment unavailable'}</p> : null}
        <p><strong>Reported by</strong> {report.reporterName ?? 'Unavailable account'}</p>
        {report.status !== 'open' ? <p><strong>Reviewed</strong> {formatLocalDate(report.updatedAt)}</p> : null}
        {report.resolutionNote ? <p><strong>Resolution note</strong> {report.resolutionNote}</p> : null}
      </div>
      {review.error ? <p className="notice error" role="alert">{review.error.message}</p> : null}
      {report.status === 'open' ? (
        <form onSubmit={submit}>
          <div className="field">
            <label htmlFor="live-report-review">Decision</label>
            <select id="live-report-review" value={decision} onChange={event => setDecision(event.target.value as typeof decision)}>
              <option value="resolved">Resolve report</option>
              <option value="dismissed">Dismiss report</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="live-report-note">Optional resolution note</label>
            <textarea id="live-report-note" value={note} maxLength={500} onChange={event => setNote(event.target.value)} />
          </div>
          <div className={styles.actions}>
            <button type="button" className="btn secondary" autoFocus disabled={review.isPending} onClick={onClose}>Cancel</button>
            <button type="submit" className="btn" disabled={review.isPending}>{review.isPending ? 'Saving…' : 'Save decision'}</button>
          </div>
        </form>
      ) : <button type="button" className="btn secondary" autoFocus onClick={onClose}>Close</button>}
    </LiveDialog>
  );
}
