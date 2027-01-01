'use client';

import { FullscreenMedia } from '@/components/media/FullscreenMedia';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import type { ContentType, ModerationReport, ReportStatus } from '@anticlock/contracts';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from './reports.module.css';

type ReportList = { data: ModerationReport[]; meta: { nextCursor: string | null } };
type Action = 'dismiss' | 'remove_content';
type ReportMedia = { id: string; kind: 'image' | 'video'; url: string; thumbnailUrl?: string | null };
type ReportDetails = { media?: ReportMedia[]; authorName?: string };

const STATUS_LABELS: Record<ReportStatus, string> = {
  open: 'Open',
  resolved: 'Resolved',
  dismissed: 'Dismissed',
};

const CONTENT_LABELS: Record<ContentType, string> = {
  reel: 'Clip',
  content_post: 'Post',
};

const ACTION_LABELS: Record<Action, string> = {
  dismiss: 'Dismiss report',
  remove_content: 'Remove content',
};

function label(value: string) {
  const words = value.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function reportPath(report: ModerationReport) {
  return `/admin/moderation/reports/${report.contentType}/${report.id}`;
}

function Reports() {
  const { hasPermission } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const [selectedReport, setSelectedReport] = useState<ModerationReport | null>(null);
  const [notice, setNotice] = useState('');
  const statusParam = params.get('status');
  const status = statusParam === 'dismissed' || statusParam === 'resolved' ? statusParam : 'open';
  const typeParam = params.get('contentType');
  const contentType = typeParam === 'reel' || typeParam === 'content_post' ? typeParam : '';
  const canReview = hasPermission('moderation.act');

  const reports = useInfiniteQuery({
    queryKey: ['admin', 'moderation', 'reports', status, contentType],
    enabled: canReview,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const filters = new URLSearchParams({ status, limit: '25' });
      if (contentType) filters.set('contentType', contentType);
      if (pageParam) filters.set('cursor', pageParam);
      return apiFetch<ReportList>(`/admin/moderation/reports?${filters}`, { signal });
    },
    getNextPageParam: (page) => page.meta.nextCursor ?? undefined,
  });

  function apply(nextStatus: string, nextType: string) {
    const filters = new URLSearchParams({ status: nextStatus });
    if (nextType) filters.set('contentType', nextType);
    setNotice('');
    router.replace(`/moderation?${filters}`, { scroll: false });
  }

  const rows = reports.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      <div className="page-header">
        <PageTitle icon="flag" tone="rose" title="Content reports" />
      </div>
      {!canReview ? (
        <p className="notice error" role="alert">
          You don’t have access to content reports.
        </p>
      ) : (
        <>
          {notice ? (
            <p className="notice success" role="status">
              {notice}
            </p>
          ) : null}
          <section className="card" aria-label="Reported content">
            <div className={styles.filters}>
              <div className="field">
                <label htmlFor="report-status">Status</label>
                <select
                  id="report-status"
                  value={status}
                  onChange={(event) => apply(event.target.value, contentType)}
                >
                  {Object.entries(STATUS_LABELS).map(([value, text]) => (
                    <option key={value} value={value}>
                      {text}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="report-type">Content type</label>
                <select
                  id="report-type"
                  value={contentType}
                  onChange={(event) => apply(status, event.target.value)}
                >
                  <option value="">All types</option>
                  <option value="reel">Clips</option>
                  <option value="content_post">Posts</option>
                </select>
              </div>
            </div>
            {reports.isPending ? (
              <p className="muted" role="status">
                Loading reports…
              </p>
            ) : null}
            {reports.error ? (
              <div className="notice error" role="alert">
                Couldn’t load reports. {reports.error.message}{' '}
                <button
                  type="button"
                  className="btn secondary small"
                  onClick={() => void reports.refetch()}
                >
                  Retry
                </button>
              </div>
            ) : null}
            {reports.isSuccess && rows.length === 0 ? (
              <p className={styles.empty}>No {status} reports for this filter.</p>
            ) : null}
            {rows.length ? (
              <div className="table-wrap" role="region" aria-label="Reported content table" tabIndex={0}>
                <table className={`table ${styles.table}`}>
                  <thead>
                    <tr>
                      <th scope="col">Content</th>
                      <th scope="col">Reason</th>
                      <th scope="col">Reports</th>
                      <th scope="col">Reported</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((report) => {
                      const title = report.contentTitle || report.contentCaption || 'Untitled';
                      return (
                        <tr key={`${report.contentType}-${report.id}`}>
                          <td>
                            <button
                              type="button"
                              className={styles.title}
                              onClick={() => setSelectedReport(report)}
                              aria-label={`View report for ${title}`}
                            >
                              {title}
                            </button>
                            <div className="muted">
                              {CONTENT_LABELS[report.contentType]}
                              {report.contentCreatorName ? ` · ${report.contentCreatorName}` : ''}
                            </div>
                          </td>
                          <td>{label(report.reason)}</td>
                          <td>{report.reportCount}</td>
                          <td>
                            {new Date(report.createdAt).toLocaleDateString('en-IN', {
                              dateStyle: 'medium',
                            })}
                          </td>
                          <td>
                            <span
                              className="badge"
                              data-tone={report.status === 'open' ? 'warning' : undefined}
                            >
                              {STATUS_LABELS[report.status]}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
            {reports.hasNextPage ? (
              <button
                type="button"
                className={`btn secondary ${styles.more}`}
                disabled={reports.isFetchingNextPage}
                onClick={() => void reports.fetchNextPage()}
              >
                {reports.isFetchingNextPage ? 'Loading…' : 'Load more reports'}
              </button>
            ) : null}
          </section>
          {selectedReport ? (
            <ReportDialog
              report={selectedReport}
              onClose={() => setSelectedReport(null)}
              onSuccess={(action, result) => {
                setNotice(
                  action === 'remove_content'
                    ? 'Report resolved. The content has been removed from the app.'
                    : `Report ${result}. The content stays visible according to its existing status.`,
                );
                setSelectedReport(null);
                void queryClient.invalidateQueries({ queryKey: ['admin', 'moderation', 'reports'] });
                void queryClient.invalidateQueries({ queryKey: ['admin', 'reels'] });
                void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
              }}
            />
          ) : null}
        </>
      )}
    </>
  );
}

function ReportDialog({
  report,
  onClose,
  onSuccess,
}: {
  report: ModerationReport;
  onClose: () => void;
  onSuccess: (action: Action, result: ReportStatus) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [note, setNote] = useState('');
  const [action, setAction] = useState<Action>('dismiss');
  const [previewIndex, setPreviewIndex] = useState(0);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const details = useQuery({
    queryKey: ['admin', 'moderation', 'reports', 'detail', report.contentType, report.id],
    queryFn: ({ signal }) => apiFetch<{ data: ReportDetails }>(reportPath(report), { signal }),
  });

  const reviewed = useMutation({
    mutationFn: (decision: Action) =>
      apiFetch<{ ok: boolean; status: ReportStatus }>(`${reportPath(report)}/action`, {
        method: 'POST',
        body: JSON.stringify({ action: decision, note: note.trim() }),
      }),
    onSuccess: (result, decision) => onSuccess(decision, result.status),
  });

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => {
      panel?.close();
    };
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (note.trim()) reviewed.mutate(action);
  }

  const previewVideo = useRef<HTMLVideoElement>(null);
  const media = details.data?.data.media ?? [];
  const preview = media[previewIndex];
  const contentName = report.contentTitle || CONTENT_LABELS[report.contentType];

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="review-report-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!reviewed.isPending) onClose();
      }}
    >
      <div className={styles.dialogHeader}>
        <div>
          <h2 id="review-report-title">
            {report.status === 'open' ? 'Review report' : 'Report details'}
          </h2>
          <span className="badge">{STATUS_LABELS[report.status]}</span>
        </div>
        <button
          autoFocus
          type="button"
          className="btn secondary small"
          disabled={reviewed.isPending}
          onClick={onClose}
          aria-label="Close report"
        >
          <Icon name="close" />
        </button>
      </div>
      <div className={styles.dialogBody}>
        <h3>{contentName}</h3>
        {report.contentCaption ? <p className={styles.caption}>{report.contentCaption}</p> : null}
        {details.isPending ? (
          <p className="muted" role="status">
            Loading preview…
          </p>
        ) : null}
        {details.error ? (
          <p className="notice error" role="alert">
            Couldn’t load the preview.{' '}
            <button type="button" className="btn secondary small" onClick={() => void details.refetch()}>
              Retry
            </button>
          </p>
        ) : null}
        {preview && preview.url !== failedUrl ? (
          <div className={styles.preview}>
            {preview.kind === 'video' ? (
              <video
                key={preview.url}
                ref={previewVideo}
                controls
                playsInline
                preload="metadata"
                src={preview.url}
                poster={preview.thumbnailUrl ?? undefined}
                aria-label={`Video for ${contentName}`}
                onError={() => setFailedUrl(preview.url)}
              />
            ) : (
              <img
                src={preview.url}
                alt={`Image for ${contentName}`}
                onError={() => setFailedUrl(preview.url)}
              />
            )}
          </div>
        ) : details.isSuccess ? (
          <p className="muted">Preview unavailable.</p>
        ) : null}
        {preview && preview.url !== failedUrl && (
          <FullscreenMedia kind={preview.kind} src={preview.url} title={contentName}
            poster={preview.thumbnailUrl ?? undefined} inlineVideo={previewVideo} />
        )}
        {media.length > 1 ? (
          <div className="field">
            <label htmlFor="report-media">Attachment</label>
            <select
              id="report-media"
              value={previewIndex}
              onChange={(event) => setPreviewIndex(Number(event.target.value))}
            >
              {media.map((item, index) => (
                <option key={item.id} value={index}>
                  {label(item.kind)} {index + 1}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <dl className={styles.details}>
          <div>
            <dt>Content status</dt>
            <dd>{label(report.contentStatus)}</dd>
          </div>
          <div>
            <dt>Creator</dt>
            <dd>{details.data?.data.authorName ?? report.contentCreatorName ?? 'Unavailable'}</dd>
          </div>
          <div>
            <dt>Reason</dt>
            <dd>{label(report.reason)}</dd>
          </div>
          <div>
            <dt>Reporter</dt>
            <dd>{report.reporterName || 'Unknown'}</dd>
          </div>
          {report.details ? (
            <div>
              <dt>Details</dt>
              <dd>{report.details}</dd>
            </div>
          ) : null}
          {report.resolutionAction ? (
            <div>
              <dt>Decision</dt>
              <dd>{label(report.resolutionAction)}</dd>
            </div>
          ) : null}
          {report.resolutionNote ? (
            <div>
              <dt>Decision note</dt>
              <dd>{report.resolutionNote}</dd>
            </div>
          ) : null}
        </dl>
        {report.status === 'open' ? (
          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="report-decision">Action</label>
              <select
                id="report-decision"
                value={action}
                disabled={reviewed.isPending}
                onChange={(event) => setAction(event.target.value as Action)}
                aria-describedby="report-effect"
              >
                {Object.entries(ACTION_LABELS).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
              <small id="report-effect" className="muted">
                {action === 'remove_content'
                  ? 'Hide this content from the mobile app.'
                  : 'Close this report and keep the content’s current visibility.'}
              </small>
            </div>
            <div className="field">
              <label htmlFor="report-note">Decision note</label>
              <textarea
                id="report-note"
                required
                maxLength={1000}
                rows={3}
                disabled={reviewed.isPending}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {reviewed.error ? (
              <p className="notice error" role="alert">
                {reviewed.error.message}
              </p>
            ) : null}
            <button type="submit" className="btn" disabled={!note.trim() || reviewed.isPending}>
              {reviewed.isPending ? 'Saving…' : ACTION_LABELS[action]}
            </button>
          </form>
        ) : null}
      </div>
    </dialog>
  );
}

export default function ModerationPage() {
  return (
    <AdminShell>
      <Suspense
        fallback={
          <p className="muted" role="status">
            Loading reports…
          </p>
        }
      >
        <Reports />
      </Suspense>
    </AdminShell>
  );
}
