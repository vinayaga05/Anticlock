'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { apiFetch } from '@/lib/api';
import styles from './live.module.css';

export const liveKey = ['admin', 'live'] as const;
export const livePath = '/admin/live';

export type LiveSettings = {
  enabled: boolean;
  reconnectGraceSeconds: number;
  viewerCapacity: number | null;
};

export type LivePage<T> = { data: T[]; meta: { page: number; hasMore: boolean } };

export function useLivePage<T>(
  resource: string,
  page: number,
  filters: Record<string, string> = {},
  refetchInterval?: number,
) {
  const search = new URLSearchParams({ ...filters, page: String(page) });
  return useQuery({
    queryKey: [...liveKey, resource, filters, page],
    queryFn: ({ signal }) => apiFetch<LivePage<T>>(`${livePath}/${resource}?${search}`, { signal }),
    refetchInterval,
  });
}

export function PageFeedback<T>({ query, empty }: { query: UseQueryResult<LivePage<T>>; empty: string }) {
  if (query.isPending) return <p className="muted" role="status">Loading…</p>;
  if (query.error) {
    return <div className="notice error" role="alert">
      {query.error.message}{' '}
      <button type="button" className="btn secondary" onClick={() => void query.refetch()}>Retry</button>
    </div>;
  }
  return query.data?.data.length === 0 ? <p className="muted">{empty}</p> : null;
}

export function PageButtons({ page, hasMore, setPage }: { page: number; hasMore?: boolean; setPage: (page: number) => void }) {
  if (page === 1 && !hasMore) return null;
  return (
    <div className={styles.pagination} aria-label="Pagination" role="group">
      <button type="button" className="btn secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
        Previous
      </button>
      <span className="muted">Page {page}</span>
      <button type="button" className="btn secondary" disabled={!hasMore} onClick={() => setPage(page + 1)}>
        Next
      </button>
    </div>
  );
}

export function LiveDialog({ title, pending, onClose, children }: {
  title: string;
  pending?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="admin-dialog"
      aria-labelledby={headingId}
      onCancel={event => {
        event.preventDefault();
        if (!pending) onClose();
      }}
    >
      <h2 id={headingId}>{title}</h2>
      {children}
    </dialog>
  );
}

export type HistoryTarget = { id: string; title: string };

export function humanLabel(value: string) {
  const text = value.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
