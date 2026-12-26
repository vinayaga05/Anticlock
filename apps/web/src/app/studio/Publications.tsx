import { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, CalendarDays, RefreshCw } from 'lucide-react';
import {
  deliveryLabels,
  studioLabels,
  type StudioPublication,
  type StudioDelivery,
} from '@anticlock/contracts/social-studio';
import { studioRequest, errorText } from './client';
import { PlatformIcon } from './Platform';

const pending = new Set(['scheduled', 'queued', 'processing', 'uploaded', 'submitted']);
const attention = new Set(['failed', 'review', 'needs_reconnect']);
type Page = { items: StudioPublication[]; next: string | null };

function scheduleTime(value: string, zone: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: zone,
  }).format(new Date(value));
}

export function Publications({ business }: { business: string }) {
  const path = 'businesses/' + business + '/publications';
  const [page, setPage] = useState<Page>();
  const [older, setOlder] = useState<StudioPublication[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(
    async (visible = false) => {
      if (visible) {
        setRefreshing(true);
        setError('');
      }
      try {
        setPage(await studioRequest<Page>(path));
      } catch (e) {
        setError(errorText(e));
      } finally {
        if (visible) setRefreshing(false);
      }
    },
    [path],
  );

  useEffect(() => {
    void refresh(true);
    const timer = window.setInterval(() => {
      if (!document.hidden && !working) void refresh();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [refresh, working]);

  async function loadOlder() {
    const cursor = older.length ? olderCursor : page?.next;
    if (!cursor) return;
    setLoadingOlder(true);
    setError('');
    try {
      const data = await studioRequest<Page>(path + '?before=' + cursor);
      setOlder((previous) => [...previous, ...data.items]);
      setOlderCursor(data.next);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function change(target: StudioDelivery, action: 'retry' | 'cancel') {
    if (action === 'cancel' && !window.confirm('Cancel delivery to ' + target.name + '?')) return;
    setWorking(target.id);
    setError('');
    setNotice('');
    try {
      await studioRequest(path + '/' + target.id + '/' + action, 'POST');
      setNotice(action === 'cancel' ? 'Delivery canceled.' : 'Delivery queued for retry.');
      setOlder([]);
      setOlderCursor(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      await refresh();
      setWorking(null);
    }
  }

  const items = page
    ? [...page.items, ...older.filter((item) => !page.items.some((recent) => recent.id === item.id))]
    : [];
  return (
    <section className="paper history">
      <div className="history-heading">
        <h2>Delivery history</h2>
        <button className="quiet" disabled={refreshing} onClick={() => void refresh(true)}>
          <RefreshCw size={16} />
          Refresh
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <p role="status">{notice || (refreshing ? 'Loading deliveries…' : '')}</p>
      {page && !items.length && <p>Posts appear here after you approve them in Composer.</p>}
      {items.map((item) => {
        const published = item.targets.filter((target) => target.state === 'published').length;
        const waiting = item.targets.filter((target) => pending.has(target.state)).length;
        const problems = item.targets.filter((target) => attention.has(target.state)).length;
        const canceled = item.targets.filter((target) => target.state === 'canceled').length;
        const summary = [
          published && published + ' published',
          waiting && waiting + ' in progress',
          problems && problems + ' need attention',
          canceled && canceled + ' canceled',
        ]
          .filter(Boolean)
          .join(' · ');
        const scheduled = item.scheduledAt;
        return (
          <article className="publication" key={item.id}>
            <h3>{item.title}</h3>
            <small>
              Version {item.version} · {summary}
            </small>
            <p className="delivery-date">
              <CalendarDays size={15} />
              {(scheduled ? 'Scheduled for ' : 'Approved ') +
                scheduleTime(scheduled ?? item.approvedAt, item.zone) +
                ' (' +
                item.zone +
                ')'}
            </p>
            <ul className="deliveries">
              {item.targets.map((target) => (
                <li key={target.id}>
                  <PlatformIcon platform={target.provider} />
                  <div className="delivery-account">
                    <strong>{target.name}</strong>
                    <small>{studioLabels[target.provider]}</small>
                    {target.detail && <p>{target.detail}</p>}
                    {target.remoteId && <small>Provider ID {target.remoteId}</small>}
                    {target.nativeUrl && (
                      <a href={target.nativeUrl} target="_blank" rel="noreferrer">
                        Open on {studioLabels[target.provider]} <ArrowUpRight size={13} />
                      </a>
                    )}
                    {(target.canCancel || target.canRetry) && (
                      <div className="connection-actions">
                        {target.canCancel && (
                          <button
                            className="quiet danger"
                            disabled={!!working}
                            onClick={() => void change(target, 'cancel')}
                          >
                            Cancel delivery
                          </button>
                        )}
                        {target.canRetry && (
                          <button
                            className="secondary"
                            disabled={!!working}
                            onClick={() => void change(target, 'retry')}
                          >
                            Retry delivery
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <span className="label" data-attention={attention.has(target.state) || undefined}>
                    {deliveryLabels[target.state]}
                  </span>
                </li>
              ))}
            </ul>
          </article>
        );
      })}
      {(older.length ? olderCursor : page?.next) && (
        <button className="quiet" disabled={loadingOlder} onClick={() => void loadOlder()}>
          Load older deliveries
        </button>
      )}
    </section>
  );
}
