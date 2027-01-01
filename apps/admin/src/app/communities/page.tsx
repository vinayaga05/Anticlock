'use client';

import { FullscreenMedia } from '@/components/media/FullscreenMedia';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CommunityDetail,
  CommunityListResponse,
  CommunityPost,
  CommunityPostReport,
} from '@anticlock/contracts';
import { useEffect, useRef, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from './communities.module.css';

type ReportsPage = { reports: CommunityPostReport[]; nextCursor: string | null };
type ReportPost = { post: CommunityPost; mediaKind?: 'image' | 'video'; thumbnailUrl?: string | null };

function text(value: string) {
  const words = value.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default function CommunitiesPage() {
  return (
    <AdminShell>
      <Communities />
    </AdminShell>
  );
}

function Communities() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('catalog.read');
  const canModerate = canRead && hasPermission('moderation.act');
  const [tab, setTab] = useState<'communities' | 'reports'>('communities');
  const [communityStatus, setCommunityStatus] = useState('');
  const [reportStatus, setReportStatus] = useState<'open' | 'resolved'>('open');
  const [community, setCommunity] = useState<CommunityDetail | null>(null);
  const [report, setReport] = useState<CommunityPostReport | null>(null);
  const [notice, setNotice] = useState('');
  const qc = useQueryClient();
  const communities = useInfiniteQuery({
    queryKey: ['admin', 'communities', communityStatus],
    enabled: canRead && tab === 'communities',
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: '25' });
      if (communityStatus) params.set('status', communityStatus);
      if (pageParam) params.set('cursor', pageParam);
      return apiFetch<CommunityListResponse>(`/admin/communities?${params}`, { signal });
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const reports = useInfiniteQuery({
    queryKey: ['admin', 'community-reports', reportStatus],
    enabled: canModerate && tab === 'reports',
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ status: reportStatus, limit: '25' });
      if (pageParam) params.set('cursor', pageParam);
      return apiFetch<ReportsPage>(`/admin/communities/posts/reports?${params}`, { signal });
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const records = communities.data?.pages.flatMap((page) => page.communities) ?? [];
  const postReports = reports.data?.pages.flatMap((page) => page.reports) ?? [];
  const active = tab === 'communities' ? communities : reports;

  function updated(message: string) {
    setNotice(message);
    void qc.invalidateQueries({ queryKey: ['admin', 'communities'] });
    void qc.invalidateQueries({ queryKey: ['admin', 'community-reports'] });
  }

  return (
    <>
      <div className="page-header">
        <PageTitle icon="users" tone="rose" title="Communities" />
      </div>
      {!canRead ? (
        <p className="notice error" role="alert">
          You don’t have access to communities.
        </p>
      ) : (
        <>
          {canModerate ? (
            <div className="toolbar" aria-label="Community views">
              <div className="tabs">
                <button
                  type="button"
                  className={`tab${tab === 'communities' ? ' active' : ''}`}
                  aria-pressed={tab === 'communities'}
                  onClick={() => {
                    setNotice('');
                    setTab('communities');
                  }}
                >
                  Directory
                </button>
                <button
                  type="button"
                  className={`tab${tab === 'reports' ? ' active' : ''}`}
                  aria-pressed={tab === 'reports'}
                  onClick={() => {
                    setNotice('');
                    setTab('reports');
                  }}
                >
                  Post reports
                </button>
              </div>
            </div>
          ) : null}
          {notice ? (
            <p className="notice success" role="status">
              {notice}
            </p>
          ) : null}
          <section
            className="card"
            aria-label={tab === 'communities' ? 'Community directory' : 'Community post reports'}
          >
            {tab === 'communities' ? (
              <div className={`field ${styles.filter}`}>
                <label htmlFor="community-status">Status</label>
                <select
                  id="community-status"
                  value={communityStatus}
                  onChange={(event) => setCommunityStatus(event.target.value)}
                >
                  <option value="">All statuses</option>
                  <option value="published">Published</option>
                  <option value="draft">Draft</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            ) : (
              <div className={`field ${styles.filter}`}>
                <label htmlFor="community-report-status">Status</label>
                <select
                  id="community-report-status"
                  value={reportStatus}
                  onChange={(event) =>
                    setReportStatus(event.target.value === 'resolved' ? 'resolved' : 'open')
                  }
                >
                  <option value="open">Open</option>
                  <option value="resolved">Resolved</option>
                </select>
              </div>
            )}
            {active.isPending ? (
              <p className="muted" role="status">
                {tab === 'communities' ? 'Loading communities…' : 'Loading reports…'}
              </p>
            ) : null}
            {active.error ? (
              <div className="notice error" role="alert">
                {active.error.message}{' '}
                <button
                  type="button"
                  className="btn secondary small"
                  onClick={() => void active.refetch()}
                >
                  Retry
                </button>
              </div>
            ) : null}
            {active.isSuccess && (tab === 'communities' ? !records.length : !postReports.length) ? (
              <p className={styles.empty}>
                {tab === 'communities'
                  ? 'No communities with this status.'
                  : `No ${reportStatus} community post reports.`}
              </p>
            ) : null}
            {tab === 'communities' && records.length ? (
              <div
                className="table-wrap"
                role="region"
                aria-label="Community directory table"
                tabIndex={0}
              >
                <table className={`table ${styles.table}`}>
                  <thead>
                    <tr>
                      <th scope="col">Community</th>
                      <th scope="col">Owner</th>
                      <th scope="col">Members</th>
                      <th scope="col">Posts</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <button
                            type="button"
                            className={styles.record}
                            aria-label={`View ${item.name}`}
                            onClick={() => setCommunity(item)}
                          >
                            {item.name}
                          </button>
                        </td>
                        <td>{item.ownerName}</td>
                        <td>{item.memberCount}</td>
                        <td>{item.postCount}</td>
                        <td>
                          <span className="badge">{text(item.status)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {tab === 'reports' && postReports.length ? (
              <div
                className="table-wrap"
                role="region"
                aria-label="Community post reports table"
                tabIndex={0}
              >
                <table className={`table ${styles.table}`}>
                  <thead>
                    <tr>
                      <th scope="col">Post</th>
                      <th scope="col">Community</th>
                      <th scope="col">Reason</th>
                      <th scope="col">Reporter</th>
                    </tr>
                  </thead>
                  <tbody>
                    {postReports.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <button
                            type="button"
                            className={`${styles.record} ${styles.excerpt}`}
                            aria-label={`View report in ${item.communityName}`}
                            onClick={() => setReport(item)}
                          >
                            {item.postContent || 'Post'}
                          </button>
                        </td>
                        <td>{item.communityName}</td>
                        <td>{text(item.reason)}</td>
                        <td>{item.reporterName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {active.hasNextPage ? (
              <button
                type="button"
                className={`btn secondary ${styles.more}`}
                disabled={active.isFetchingNextPage}
                onClick={() => void active.fetchNextPage()}
              >
                {active.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </button>
            ) : null}
          </section>
        </>
      )}
      {community ? (
        <CommunityPanel
          community={community}
          canModerate={canModerate}
          close={() => setCommunity(null)}
          onSuccess={(message) => {
            setCommunity(null);
            updated(message);
          }}
        />
      ) : null}
      {report ? (
        <CommunityReportPanel report={report} close={() => setReport(null)} onSuccess={updated} />
      ) : null}
    </>
  );
}

function CommunityPanel({
  community,
  canModerate,
  close,
  onSuccess,
}: {
  community: CommunityDetail;
  canModerate: boolean;
  close: () => void;
  onSuccess: (message: string) => void;
}) {
  const [reason, setReason] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const suspend = useMutation({
    mutationFn: () =>
      apiFetch(`/admin/communities/${community.id}/suspend`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      }),
    onSuccess: () =>
      onSuccess(`${community.name} was archived. It’s hidden from the app’s community directory.`),
  });

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => {
      panel?.close();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="community-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!suspend.isPending) close();
      }}
    >
      <div className={styles.dialogHead}>
        <h2 id="community-title">{community.name}</h2>
        <button
          autoFocus
          type="button"
          className="btn secondary small"
          onClick={close}
          disabled={suspend.isPending}
          aria-label="Close community details"
        >
          <Icon name="close" />
        </button>
      </div>
      <div className={styles.dialogBody}>
        <dl className={styles.details}>
          <div>
            <dt>Status</dt>
            <dd>{text(community.status)}</dd>
          </div>
          <div>
            <dt>Owner</dt>
            <dd>{community.ownerName}</dd>
          </div>
          <div>
            <dt>Members</dt>
            <dd>{community.memberCount}</dd>
          </div>
          <div>
            <dt>Posts</dt>
            <dd>{community.postCount}</dd>
          </div>
          <div>
            <dt>Description</dt>
            <dd>{community.description || 'No description provided.'}</dd>
          </div>
        </dl>
        {canModerate && community.status === 'published' ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (reason.trim()) suspend.mutate();
            }}
          >
            <div className="field">
              <label htmlFor="community-note">Reason for suspension</label>
              <textarea
                id="community-note"
                maxLength={1000}
                required
                rows={3}
                aria-describedby="suspend-effect"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                disabled={suspend.isPending}
              />
              <small className="muted" id="suspend-effect">
                Suspension archives this community and removes it from the app’s directory.
              </small>
            </div>
            {suspend.error ? (
              <p className="notice error" role="alert">
                {suspend.error.message}
              </p>
            ) : null}
            <button type="submit" className="btn" disabled={suspend.isPending || !reason.trim()}>
              {suspend.isPending ? 'Saving…' : 'Suspend community'}
            </button>
          </form>
        ) : null}
      </div>
    </dialog>
  );
}

function CommunityReportPanel({
  report,
  close,
  onSuccess,
}: {
  report: CommunityPostReport;
  close: () => void;
  onSuccess: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState<'resolve' | 'remove'>('resolve');
  const postKey = ['admin', 'community-reports', 'post', report.postId];
  const query = useQuery({
    queryKey: postKey,
    queryFn: () => apiFetch<ReportPost>(`/admin/communities/posts/${report.postId}`),
  });
  const review = useMutation({
    mutationFn: (decision: 'resolve' | 'remove') =>
      apiFetch(
        decision === 'resolve'
          ? `/admin/communities/posts/reports/${report.id}/resolve`
          : `/admin/communities/posts/${report.postId}/remove`,
        { method: 'POST' },
      ),
    onMutate: () => setNotice(''),
    onSuccess: (_, decision) => {
      if (decision === 'resolve') {
        onSuccess('Community post report resolved.');
        close();
      } else {
        setAction('resolve');
        setNotice('Post removed from the app. Resolve the report to close it.');
        void qc.invalidateQueries({ queryKey: postKey });
      }
    },
  });

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => {
      panel?.close();
    };
  }, []);

  const previewVideo = useRef<HTMLVideoElement>(null);
  const post = query.data?.post;

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="community-report-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!review.isPending) close();
      }}
    >
      <div className={styles.dialogHead}>
        <h2 id="community-report-title">Post report</h2>
        <button
          autoFocus
          type="button"
          className="btn secondary small"
          onClick={close}
          disabled={review.isPending}
          aria-label="Close post report"
        >
          <Icon name="close" />
        </button>
      </div>
      <div className={styles.dialogBody}>
        <dl className={styles.details}>
          <div>
            <dt>Community</dt>
            <dd>{report.communityName}</dd>
          </div>
          <div>
            <dt>Reason</dt>
            <dd>{text(report.reason)}</dd>
          </div>
          <div>
            <dt>Reporter</dt>
            <dd>{report.reporterName}</dd>
          </div>
          <div>
            <dt>Report status</dt>
            <dd>{text(report.status)}</dd>
          </div>
          {post ? (
            <div>
              <dt>Post status</dt>
              <dd>{text(post.status)}</dd>
            </div>
          ) : null}
          {report.details ? (
            <div>
              <dt>Details</dt>
              <dd>{report.details}</dd>
            </div>
          ) : null}
        </dl>
        <p className={styles.post}>{post?.content ?? report.postContent}</p>
        {post?.mediaUrl ? (
          query.data?.mediaKind === 'video' ? (
            <video
              className={styles.preview}
              ref={previewVideo}
              src={post.mediaUrl}
              poster={query.data?.thumbnailUrl ?? undefined}
              aria-label="Reported post video"
              controls
              playsInline
              preload="metadata"
            />
          ) : (
            <img className={styles.preview} src={post.mediaUrl} alt="Reported post attachment" />
          )
        ) : null}
        {post?.mediaUrl && (
          <FullscreenMedia kind={query.data?.mediaKind === 'video' ? 'video' : 'image'} src={post.mediaUrl}
            title="Reported post attachment" poster={query.data?.thumbnailUrl ?? undefined} inlineVideo={previewVideo} />
        )}
        {query.isPending ? (
          <p role="status" className="muted">
            Loading full post…
          </p>
        ) : null}
        {query.error ? (
          <p className="notice error" role="alert">
            {query.error.message}
          </p>
        ) : null}
        {notice ? (
          <p className="notice success" role="status">
            {notice}
          </p>
        ) : null}
        {review.error ? (
          <p className="notice error" role="alert">
            {review.error.message}
          </p>
        ) : null}
        {report.status === 'open' ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              review.mutate(action);
            }}
          >
            <div className="field">
              <label htmlFor="community-report-action">Action</label>
              <select
                id="community-report-action"
                value={action}
                onChange={(event) => setAction(event.target.value === 'remove' ? 'remove' : 'resolve')}
                disabled={review.isPending}
              >
                <option value="resolve">Resolve report</option>
                {post?.status === 'visible' ? <option value="remove">Remove post</option> : null}
              </select>
            </div>
            <button type="submit" className="btn" disabled={review.isPending}>
              {review.isPending ? 'Saving…' : action === 'remove' ? 'Remove post' : 'Resolve report'}
            </button>
          </form>
        ) : null}
      </div>
    </dialog>
  );
}
