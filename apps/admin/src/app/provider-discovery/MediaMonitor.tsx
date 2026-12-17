import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import ui from './discovery.module.css';

type Stats = {
  since: string;
  estimateUsd: number | null;
  events: Record<
    | 'joined'
    | 'idReused'
    | 'deferred'
    | 'unmatched'
    | 'noPhoto'
    | 'matched'
    | 'disabled'
    | 'throttled',
    number
  >;
  operations: Array<{
    name: string;
    requests: number;
    errors: number;
    rateLimited: number;
    meanMs: number;
    maxMs: number;
    bytes: number;
  }>;
};

export function MediaMonitor() {
  const [open, setOpen] = useState(false);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['profile-media-metrics'],
    enabled: open,
    retry: false,
    queryFn: ({ signal }) => apiFetch<Stats>('/admin/provider-discovery/media-metrics', { signal }),
    refetchInterval: open ? 30000 : false,
  });
  const e = data?.events;
  const google = data?.operations.filter((row) => row.name.startsWith('Google ')) ?? [];
  return (
    <details className={ui.photoSettings} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Media API activity</summary>
      {open && (
        <>
          <div className={ui.mediaLine}>
            <p>Current server · Last 60 minutes or since restart · Updates every 30 seconds</p>
            <button
              className={ui.secondaryButton}
              disabled={isFetching}
              onClick={() => void refetch()}
            >
              {isFetching ? 'Updating…' : 'Refresh'}
            </button>
          </div>
          {error && <p role="alert">Activity unavailable. Try refreshing.</p>}
          {data && e && (
            <>
              <strong>
                {google.reduce((total, r) => total + r.requests, 0)} Google calls · {e.idReused}{' '}
                saved ID lookups · {e.joined} merged requests · {e.deferred} deferred retries
              </strong>
              {data.estimateUsd != null && google.length > 0 && (
                <p>
                  Estimated Google usage at configured rates · USD {data.estimateUsd.toFixed(4)}{' '}
                  before discounts
                </p>
              )}
              <p>
                {e.matched} with photos · {e.unmatched} unmatched · {e.noPhoto} without usable
                photos · {e.disabled} disabled · {e.throttled} throttled
              </p>
              <div style={{ overflowX: 'auto' }}>
                <table className={ui.metrics}>
                  <thead>
                    <tr>
                      {[
                        'Operation',
                        'Requests',
                        'Errors',
                        'HTTP 429',
                        'Mean ms',
                        'Peak ms',
                        'File bytes',
                      ].map((label) => (
                        <th key={label}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.operations.map((r) => (
                      <tr key={r.name}>
                        <th scope="row">{r.name}</th>
                        <td>{r.requests}</td>
                        <td>{r.errors}</td>
                        <td>{r.rateLimited}</td>
                        <td>{r.meanMs}</td>
                        <td>{r.maxMs}</td>
                        <td>{r.bytes.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>
                Errors include HTTP 4xx and 5xx responses. File bytes count responses with a
                declared length.
              </p>
            </>
          )}
        </>
      )}
    </details>
  );
}
