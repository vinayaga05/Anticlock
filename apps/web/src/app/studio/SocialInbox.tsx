import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, MessageCircle, RefreshCw } from 'lucide-react';
import {
  socialInboxProviders,
  socialInboxSources,
  type SocialInboxDetail,
  type SocialInboxPage,
  type SocialInboxProvider,
  type SocialInboxSummary,
} from '@anticlock/contracts/social-inbox';
import { studioLabels, type StudioBusiness } from '@anticlock/contracts/social-studio';
import { errorText, studioRequest, StudioError } from './client';
import { PlatformIcon } from './Platform';
import { SocialInboxReply } from './SocialInboxReply';

const inbox = 'social-inbox';
const syncLabels = {
  pending: 'Waiting for first sync',
  ready: 'Sync active',
  delayed: 'Sync delayed',
  needs_reconnect: 'Reconnect required',
  disabled: 'Sync paused',
};

function dates(value: string | null) {
  return value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

function openOriginal(provider: SocialInboxProvider, value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const domains = {
      facebook: ['facebook.com', 'fb.watch'],
      instagram: ['instagram.com'],
      youtube: ['youtube.com', 'youtu.be'],
    }[provider];
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    return domains.some((domain) => url.hostname === domain || url.hostname.endsWith('.' + domain))
      ? url.href
      : null;
  } catch {
    return null;
  }
}

type Resource<T> = { path: string; data?: T; error?: string };

function useInboxResource<T>(path: string | null) {
  const [state, setState] = useState<Resource<T>>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    if (!path) return;
    let alive = true;
    let loading = false;

    async function load() {
      if (loading || !path) return;
      loading = true;
      try {
        const data = await studioRequest<T>(path);
        if (alive) setState({ path, data });
      } catch (error) {
        if (!alive) return;
        const blocked = error instanceof StudioError && [401, 403, 404, 410].includes(error.status);
        setState((previous) => ({
          path,
          error: blocked
            ? 'This inbox is unavailable. Check your business access and account setup.'
            : errorText(error),
          data: !blocked && previous?.path === path ? previous.data : undefined,
        }));
      } finally {
        loading = false;
      }
    }

    void load();
    const poll = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    function foreground() {
      if (!document.hidden) void load();
    }
    document.addEventListener('visibilitychange', foreground);
    return () => {
      alive = false;
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [path, revision]);

  const current = path && state?.path === path ? state : undefined;
  return { data: current?.data, error: current?.error, refresh };
}

function Source({ provider }: { provider: SocialInboxProvider }) {
  return (
    <span className="inbox-source">
      <PlatformIcon platform={provider} />
      {socialInboxSources[provider]}
    </span>
  );
}

export function SocialInbox({ business }: { business: StudioBusiness }) {
  const [provider, setProvider] = useState<SocialInboxProvider | ''>('');
  const [accountId, setAccountId] = useState('');
  const [unread, setUnread] = useState(false);
  const [before, setBefore] = useState<string[]>([]);
  const [selected, select] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const summary = useInboxResource<SocialInboxSummary>(inbox);
  const active = summary.data?.businesses.find((item) => item.id === business.id);
  const accounts = (active?.accounts ?? []).filter((account) => !provider || account.provider === provider);
  const account = accounts.find((item) => item.id === accountId);

  const list = inbox + '/businesses/' + business.id + '/threads';
  const filter = new URLSearchParams();
  if (provider) filter.set('provider', provider);
  if (account) filter.set('accountId', account.id);
  if (unread) filter.set('unread', 'true');
  if (before.length) filter.set('before', before[before.length - 1]);
  const threads = useInboxResource<SocialInboxPage>(active ? list + '?' + filter.toString() : null);
  const refresh = () => {
    summary.refresh();
    threads.refresh();
  };
  const read = useCallback(() => {
    summary.refresh();
    threads.refresh();
  }, [summary.refresh, threads.refresh]);

  function back() {
    const target = selected ? 'studio-comment-' + selected : null;
    select(null);
    window.requestAnimationFrame(() => {
      const row = target ? document.getElementById(target) : null;
      (row ?? heading.current)?.focus();
    });
  }

  if (!active) {
    return (
      <section className="paper empty">
        <MessageCircle size={28} aria-hidden="true" />
        <h2>
          {summary.error
            ? 'Social Inbox unavailable'
            : summary.data
            ? 'No social inbox for this business'
            : 'Loading Social Inbox…'}
        </h2>
        {summary.error ? <p role="alert">{summary.error}</p> : null}
        {summary.error || summary.data ? (
          <button className="quiet" type="button" onClick={refresh}>
            Refresh
          </button>
        ) : null}
      </section>
    );
  }

  return (
    <div className={'studio-social-inbox' + (selected ? ' has-detail' : '')}>
      <section className="paper inbox-list" aria-label="Comment threads">
        <div className="history-heading">
          <h2 ref={heading} tabIndex={-1}>
            Comment threads
          </h2>
          <button className="quiet" type="button" onClick={refresh}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
        <div className="inbox-filters">
          <label>
            Platform
            <select
              value={provider}
              onChange={(event) => {
                setProvider(event.target.value as SocialInboxProvider | '');
                setAccountId('');
                setBefore([]);
                select(null);
              }}
            >
              <option value="">All platforms</option>
              {socialInboxProviders.map((value) => (
                <option key={value} value={value}>
                  {studioLabels[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Account
            <select
              value={account?.id ?? ''}
              onChange={(event) => {
                setAccountId(event.target.value);
                setBefore([]);
                select(null);
              }}
            >
              <option value="">All accounts</option>
              {accounts.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {studioLabels[item.provider]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="inbox-unread">
          <input
            type="checkbox"
            checked={unread}
            onChange={(event) => {
              setUnread(event.target.checked);
              setBefore([]);
              select(null);
            }}
          />
          Unread only{active.unreadCount > 0 ? ' (' + active.unreadCount + ')' : ''}
        </label>
        {accounts.length ? (
          <details className="inbox-health">
            <summary>Sync status</summary>
            {(account ? [account] : accounts).map((item) => (
              <p key={item.id}>
                <strong>{item.name}</strong> · {studioLabels[item.provider]} · {syncLabels[item.syncStatus]}
                {item.lastSyncedAt ? ' · Last synced ' + dates(item.lastSyncedAt) : ''}
              </p>
            ))}
          </details>
        ) : null}
        {threads.error ? <p role="alert">{threads.error}</p> : null}
        {threads.data ? (
          <>
            {threads.data.items.length ? (
              <ul className="inbox-threads">
                {threads.data.items.map((item) => (
                  <li key={item.id}>
                    <button
                      id={'studio-comment-' + item.id}
                      type="button"
                      aria-pressed={selected === item.id}
                      className="inbox-row"
                      onClick={() => select(item.id)}
                    >
                      <span className="inbox-row-header">
                        <Source provider={item.provider} />
                        {item.unread ? <span className="label">Unread</span> : null}
                      </span>
                      <strong>{item.authorName || 'Social platform user'}</strong>
                      <span className="inbox-snippet">{item.text || 'Comment unavailable'}</span>
                      <small>
                        {item.accountName} · {item.postTitle || 'Published post'}
                      </small>
                      <small>
                        {dates(item.updatedAt)} · {item.replyCount}{' '}
                        {item.replyCount === 1 ? 'reply' : 'replies'}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{unread ? 'No unread comments' : 'No comments on tracked posts yet'}</p>
            )}
            {before.length || threads.data.next ? (
              <div className="inbox-pagination">
                {before.length ? (
                  <button type="button" className="quiet" onClick={() => setBefore(before.slice(0, -1))}>
                    Newer threads
                  </button>
                ) : null}
                {threads.data.next ? (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setBefore([...before, threads.data!.next!])}
                  >
                    Older threads
                  </button>
                ) : null}
              </div>
            ) : null}
          </>
        ) : !threads.error ? (
          <p role="status">Loading comments…</p>
        ) : null}
      </section>
      {selected ? (
        <Thread
          key={selected}
          path={list + '/' + selected}
          business={business.name}
          back={back}
          onRead={read}
        />
      ) : (
        <section className="paper empty inbox-preview">
          <MessageCircle size={26} aria-hidden="true" />
          <h2>Choose a comment thread</h2>
        </section>
      )}
    </div>
  );
}

function Thread({
  path,
  business,
  back,
  onRead,
}: {
  path: string;
  business: string;
  back: () => void;
  onRead: () => void;
}) {
  const [earlier, setEarlier] = useState<string[]>([]);
  const [readError, setReadError] = useState('');
  const [retry, setRetry] = useState(0);
  const [visible, setVisible] = useState(true);
  const [replyingTo, setReplyingTo] = useState<string>();
  const observed = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useInboxResource<SocialInboxDetail>(path);
  const page = useInboxResource<SocialInboxDetail>(
    earlier.length ? path + '?repliesAfter=' + encodeURIComponent(earlier[earlier.length - 1]) : null,
  );
  const item = first.data;
  const unread = item?.unread;
  const cursor = item?.readCursor;

  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    const sync = () => setVisible(!document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  useEffect(() => {
    if (!visible || document.hidden || !cursor || !unread || earlier.length || first.error) return;
    if (observed.current === cursor) return;
    observed.current = cursor;
    let active = true;
    void studioRequest(path + '/read', 'POST', { cursor }).then(
      () => {
        if (!active) return;
        setReadError('');
        onRead();
      },
      (error: unknown) => {
        if (!active) return;
        setReadError(errorText(error));
        if (error instanceof StudioError && [403, 404, 410].includes(error.status)) first.refresh();
      },
    );
    return () => {
      active = false;
    };
  }, [cursor, earlier.length, first.error, first.refresh, onRead, path, retry, unread, visible]);

  const replies = earlier.length ? page.data : item;
  const original = item ? openOriginal(item.provider, item.postUrl) : null;
  return (
    <section className="paper inbox-detail" aria-label="Selected comment thread">
      <div className="history-heading">
        <h2 tabIndex={-1} ref={heading}>
          Comment thread
        </h2>
        <button className="quiet" type="button" onClick={back}>
          <ArrowLeft size={15} /> Threads
        </button>
      </div>
      {first.error ? <p role="alert">{first.error}</p> : null}
      {!item && !first.error ? <p role="status">Loading thread…</p> : null}
      {item ? (
        <>
          <div className="inbox-original">
            <Source provider={item.provider} />
            <small>
              {business} · {item.accountName}
            </small>
            <h3>{item.postTitle || 'Published post'}</h3>
            {item.postPreview && item.postPreview !== item.postTitle ? <p>{item.postPreview}</p> : null}
            {original ? (
              <a href={original} target="_blank" rel="noopener noreferrer">
                Open on {studioLabels[item.provider]} <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            ) : null}
          </div>
          <article className="inbox-comment">
            <strong>{item.authorName || 'Social platform user'}</strong>
            <small>{dates(item.createdAt)}</small>
            <p>{item.text || 'Comment unavailable'}</p>
            {item.rootCommentId ? (
              <button
                className="quiet"
                type="button"
                aria-label={'Reply to ' + (item.authorName || 'original comment')}
                onClick={() => setReplyingTo(item.rootCommentId)}
              >
                Reply
              </button>
            ) : null}
          </article>
          {readError ? (
            <>
              <p role="alert">{readError}</p>
              <button
                className="quiet"
                type="button"
                onClick={() => {
                  observed.current = null;
                  setRetry((value) => value + 1);
                }}
              >
                Try marking as read again
              </button>
            </>
          ) : null}
          <h3>Replies</h3>
          {page.error ? <p role="alert">{page.error}</p> : null}
          {replies ? (
            <>
              {replies.replies.length ? (
                replies.replies.map((reply) => (
                  <article className="inbox-comment" key={reply.id}>
                    <strong>{reply.authorName || 'Social platform user'}</strong>
                    <small>
                      {dates(reply.createdAt)}
                      {Date.parse(reply.updatedAt) > Date.parse(reply.createdAt) ? ' · Edited' : ''}
                    </small>
                    <p>{reply.text || 'Comment unavailable'}</p>
                    <button
                      className="quiet"
                      type="button"
                      aria-label={'Reply to ' + (reply.authorName || 'comment')}
                      onClick={() => setReplyingTo(reply.id)}
                    >
                      Reply
                    </button>
                  </article>
                ))
              ) : (
                <p>No replies yet</p>
              )}
              {earlier.length || replies.repliesNext ? (
                <div className="inbox-pagination">
                  {earlier.length ? (
                    <button className="quiet" type="button" onClick={() => setEarlier(earlier.slice(0, -1))}>
                      Newer replies
                    </button>
                  ) : null}
                  {replies.repliesNext ? (
                    <button
                      className="secondary"
                      type="button"
                      onClick={() => setEarlier([...earlier, replies.repliesNext!])}
                    >
                      Earlier replies
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : !page.error ? (
            <p role="status">Loading replies…</p>
          ) : null}
          {replyingTo ? (
            <SocialInboxReply
              key={replyingTo}
              commentId={replyingTo}
              path={path}
              provider={item.provider}
              close={() => setReplyingTo(undefined)}
              onChange={first.refresh}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}
