import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Bell, Building2, ChevronRight, Film, ImageIcon, MessageCircle, Play, RefreshCw } from 'lucide-react';
import {
  socialInboxProviders,
  type SocialInboxDetail,
  type SocialInboxPage,
  type SocialInboxPost,
  type SocialInboxPostsPage,
  type SocialInboxProvider,
  type SocialInboxSummary,
} from '@anticlock/contracts/social-inbox';
import { studioLabels, type StudioBusiness } from '@anticlock/contracts/social-studio';
import { errorText, studioRequest, StudioError } from './client';
import { PlatformIcon } from './Platform';
import { SocialInboxAssign } from './SocialInboxAssign';
import { SocialInboxReply } from './SocialInboxReply';
import styles from './socialInbox.module.css';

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

type PostGroup = { id: string; posts: SocialInboxPost[] };

function groupPosts(posts: SocialInboxPost[]) {
  const groups = new Map<string, PostGroup>();
  for (const post of posts) {
    const id = post.contentId ?? post.id;
    const group = groups.get(id);
    if (group) group.posts.push(post);
    else groups.set(id, { id, posts: [post] });
  }
  return [...groups.values()].map((group) => ({
    ...group,
    posts: group.posts.sort((left, right) =>
      socialInboxProviders.indexOf(left.provider) - socialInboxProviders.indexOf(right.provider),
    ),
  }));
}

function previewPost(group: PostGroup) {
  return group.posts.find((post) => post.media?.thumbnailUrl || post.media?.playbackUrl) ?? group.posts[0];
}

function inboxMediaUrl(value?: string | null) {
  const id = '[a-f0-9-]{36}';
  const route = new RegExp('^/v1/social-inbox/businesses/' + id + '/posts/' + id + '/media$');
  return value && route.test(value) ? '/api/studio' + value.slice('/v1'.length) : undefined;
}

function PostMedia({ post, player = false }: { post: SocialInboxPost; player?: boolean }) {
  const [unavailable, setUnavailable] = useState(false);
  const video = post.media?.kind === 'video';
  const thumbnail = inboxMediaUrl(post.media?.thumbnailUrl);
  const playback = inboxMediaUrl(post.media?.playbackUrl);
  const original = openOriginal(post.provider, post.postUrl);
  const Icon = video ? Film : post.media?.kind === 'image' ? ImageIcon : MessageCircle;

  return (
    <div className={styles.media} data-player={player || undefined}>
      {video && playback && !unavailable && (player || !thumbnail) ? (
        <video
          src={player ? playback : playback + '#t=0.1'}
          poster={thumbnail}
          aria-label={player ? post.postTitle || 'Published video' : undefined}
          aria-hidden={player ? undefined : true}
          preload="metadata"
          playsInline
          controls={player}
          muted={!player}
          onError={() => setUnavailable(true)}
        />
      ) : thumbnail && !unavailable ? (
        <img src={thumbnail} alt="" loading="lazy" onError={() => setUnavailable(true)} />
      ) : (
        <div className={styles.mediaFallback}>
          <Icon size={24} aria-hidden="true" />
          {player && original && (
            <a href={original} target="_blank" rel="noopener noreferrer">
              Open on {studioLabels[post.provider]} <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          )}
        </div>
      )}
      {video && !player && <span className={styles.playBadge}><Play size={14} aria-hidden="true" /> Video</span>}
    </div>
  );
}

function PlatformActivity({
  posts,
  selected,
  onSelect,
  catalog = false,
}: {
  posts: SocialInboxPost[];
  selected?: string | null;
  onSelect: (id: string) => void;
  catalog?: boolean;
}) {
  return (
    <div className={styles.platforms} role="group" aria-label="Platform activity">
      {posts.map((post) => {
        const platform = studioLabels[post.provider];
        return (
          <button
            className={styles.platform}
            id={catalog ? 'studio-post-' + post.id : undefined}
            key={post.id}
            type="button"
            aria-pressed={post.id === selected}
            onClick={() => onSelect(post.id)}
          >
            <PlatformIcon platform={post.provider} />
            <span className={styles.platformIdentity}>
              <strong>{platform}</strong>
              <small>{post.accountName}</small>
            </span>
            <span className={styles.activity}>
              <span className={styles.activityCount}><MessageCircle size={14} aria-hidden="true" />
                <span>{post.threadCount} {post.threadCount === 1 ? 'comment' : 'comments'}</span>
              </span>
              {post.unreadCount > 0 && (
                <span className={styles.newActivity}><Bell size={12} aria-hidden="true" />{post.unreadCount} unread</span>
              )}
            </span>
            {!catalog && <ChevronRight size={15} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

function MediaCard({
  group,
  selected,
  onSelect,
}: {
  group: PostGroup;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const post = previewPost(group);
  const first = group.posts[0];
  const title = first.postTitle || 'Published post';
  const assigned = first.assignedBusinessName && group.posts.every(
    (item) => item.assignedBusinessId === first.assignedBusinessId,
  ) ? first.assignedBusinessName : null;
  return (
    <li className={styles.mediaCard} data-selected={group.posts.some((item) => item.id === selected) || undefined}>
      <button
        className={styles.previewButton}
        type="button"
        aria-label={'Open ' + title}
        onClick={() => onSelect((group.posts.find((item) => item.unreadCount > 0) ?? first).id)}
      >
        <PostMedia key={post.id} post={post} />
      </button>
      <div className={styles.cardTitle}>
        <h3>{title}</h3>
        {assigned && <small className={styles.business}><Building2 size={13} aria-hidden="true" /> {assigned}</small>}
      </div>
      <PlatformActivity posts={group.posts} selected={selected} onSelect={onSelect} catalog />
    </li>
  );
}

function Pagination({
  cursors,
  next,
  onChange,
  records,
}: {
  cursors: string[];
  next: string | null;
  onChange: (cursors: string[]) => void;
  records: 'posts' | 'threads';
}) {
  if (!cursors.length && !next) return null;
  return (
    <div className="inbox-pagination">
      {cursors.length > 0 && (
        <button type="button" className="quiet" onClick={() => onChange(cursors.slice(0, -1))}>
          Newer {records}
        </button>
      )}
      {next && (
        <button type="button" className="secondary" onClick={() => onChange([...cursors, next])}>
          Older {records}
        </button>
      )}
    </div>
  );
}

export function SocialInbox({ business }: { business: StudioBusiness }) {
  const [provider, setProvider] = useState<SocialInboxProvider | ''>('');
  const [accountId, setAccountId] = useState('');
  const [before, setBefore] = useState<string[]>([]);
  const [selected, select] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);

  const summary = useInboxResource<SocialInboxSummary>(inbox);
  const active = summary.data?.businesses.find((item) => item.id === business.id);
  const accounts = (active?.accounts ?? []).filter((account) => !provider || account.provider === provider);
  const account = accounts.find((item) => item.id === accountId);

  const businessPath = inbox + '/businesses/' + business.id;
  const filter = new URLSearchParams();
  if (provider) filter.set('provider', provider);
  if (account) filter.set('accountId', account.id);
  if (before.length) filter.set('before', before[before.length - 1]);
  const posts = useInboxResource<SocialInboxPostsPage>(active ? businessPath + '/posts?' + filter.toString() : null);
  const groups = groupPosts(posts.data?.items ?? []);
  const group = groups.find((item) => item.posts.some((post) => post.id === selected));
  const post = group?.posts.find((item) => item.id === selected);
  const media = group && previewPost(group);
  const groupId = group?.id;
  useEffect(() => {
    if (groupId) detailHeading.current?.focus();
  }, [groupId]);
  const refresh = useCallback(() => {
    summary.refresh();
    posts.refresh();
  }, [summary.refresh, posts.refresh]);

  function back() {
    select(null);
    window.requestAnimationFrame(() => {
      const row = selected ? document.getElementById('studio-post-' + selected) : null;
      (row ?? heading.current)?.focus();
    });
  }

  function changePage(page: string[]) {
    setBefore(page);
    select(null);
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
        {summary.error && <p role="alert">{summary.error}</p>}
        {(summary.error || summary.data) && (
          <button className="quiet" type="button" onClick={refresh}>
            Refresh
          </button>
        )}
      </section>
    );
  }

  return (
    <div className={'studio-social-inbox ' + styles.layout + (post ? ' has-detail' : '')}>
      <section className="paper inbox-list" aria-label="Published content">
        <div className="history-heading">
          <h2 ref={heading} tabIndex={-1}>Published content</h2>
          <button className="quiet" type="button" onClick={refresh} aria-label="Refresh posts" title="Refresh posts">
            <RefreshCw size={17} aria-hidden="true" />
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
                changePage([]);
              }}
            >
              <option value="">All platforms</option>
              {socialInboxProviders.map((value) => (
                <option key={value} value={value}>{studioLabels[value]}</option>
              ))}
            </select>
          </label>
          <label>
            Account
            <select
              value={account?.id ?? ''}
              onChange={(event) => {
                setAccountId(event.target.value);
                changePage([]);
              }}
            >
              <option value="">All accounts</option>
              {accounts.map((item) => (
                <option key={item.id} value={item.id}>{item.name} · {studioLabels[item.provider]}</option>
              ))}
            </select>
          </label>
        </div>
        {accounts.length > 0 && (
          <details className="inbox-health">
            <summary>Sync status</summary>
            {(account ? [account] : accounts).map((item) => (
              <p key={item.id}>
                <strong>{item.name}</strong> · {studioLabels[item.provider]} · {syncLabels[item.syncStatus]}
                {item.lastSyncedAt ? ' · Last synced ' + dates(item.lastSyncedAt) : ''}
              </p>
            ))}
          </details>
        )}
        {posts.error && <p role="alert">{posts.error}</p>}
        {posts.data ? (
          <>
            {groups.length ? (
              <ul className={styles.catalog}>
                {groups.map((item) => (
                  <MediaCard key={item.id} group={item} selected={selected} onSelect={select} />
                ))}
              </ul>
            ) : <p>No published posts</p>}
            <Pagination cursors={before} next={posts.data.next} onChange={changePage} records="posts" />
          </>
        ) : !posts.error && <p role="status">Loading posts…</p>}
      </section>
      {post && group && media ? (
        <section className={'paper inbox-detail ' + styles.workspace} aria-label="Publication activity">
          <div className="history-heading">
            <h2 ref={detailHeading} tabIndex={-1}>{group.posts[0].postTitle || 'Published post'}</h2>
            <button className="quiet" type="button" onClick={back}>
              <ArrowLeft size={15} aria-hidden="true" /> Posts
            </button>
          </div>
          <PostMedia key={media.id} post={media} player />
          <PlatformActivity posts={group.posts} selected={post.id} onSelect={select} />
          <PostComments
            key={post.id}
            post={post}
            businessPath={businessPath}
            onChange={refresh}
          />
        </section>
      ) : null}
    </div>
  );
}

function PostComments({
  post,
  businessPath,
  onChange,
}: {
  post: SocialInboxPost;
  businessPath: string;
  onChange: () => void;
}) {
  const [unread, setUnread] = useState(false);
  const [before, setBefore] = useState<string[]>([]);
  const [selected, select] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const assignButton = useRef<HTMLButtonElement>(null);
  const list = businessPath + '/threads';
  const query = new URLSearchParams({ postId: post.id });
  if (unread) query.set('unread', 'true');
  if (before.length) query.set('before', before[before.length - 1]);
  const threads = useInboxResource<SocialInboxPage>(list + '?' + query);
  const original = openOriginal(post.provider, post.postUrl);
  const read = useCallback(() => {
    onChange();
    threads.refresh();
  }, [onChange, threads.refresh]);

  function backToComments() {
    select(null);
    window.requestAnimationFrame(() => {
      const row = selected ? document.getElementById('studio-comment-' + selected) : null;
      (row ?? heading.current)?.focus();
    });
  }

  const platform = studioLabels[post.provider];

  return (
    <section className={styles.comments} aria-label={platform + ' activity'}>
      <div className={styles.commentsHeading}>
        <div>
          <h3 ref={heading} tabIndex={-1}>{platform} comments</h3>
          <small>{post.accountName}</small>
        </div>
        {original && (
          <a className={styles.original} href={original} target="_blank" rel="noopener noreferrer">
            Open on {platform} <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        )}
      </div>
      {selected ? (
        <Thread
          key={selected}
          path={list + '/' + selected}
          back={backToComments}
          onRead={read}
        />
      ) : (
        <>
          {(post.assignedBusinessName || post.canAssign) && (
            <div className={styles.assignment}>
              <span className={styles.business}>
                <Building2 size={16} aria-hidden="true" /> {post.assignedBusinessName || 'Unassigned'}
              </span>
              {post.canAssign && (
                <button className="quiet" type="button" ref={assignButton} onClick={() => setAssigning(true)}>
                  {post.assignedBusinessId ? 'Change business' : 'Assign business'}
                </button>
              )}
            </div>
          )}
          <label className="inbox-unread">
            <input
              type="checkbox"
              checked={unread}
              onChange={(event) => {
                setUnread(event.target.checked);
                setBefore([]);
              }}
            />
            Unread only{post.unreadCount > 0 ? ' (' + post.unreadCount + ')' : ''}
          </label>
          {threads.error && <p role="alert">{threads.error}</p>}
          {threads.data ? (
            <>
              {threads.data.items.length ? (
                <ul className="inbox-threads">
                  {threads.data.items.map((item) => (
                    <li key={item.id}>
                      <button
                        id={'studio-comment-' + item.id}
                        type="button"
                        className={styles.commentRow}
                        onClick={() => select(item.id)}
                      >
                        <span className="inbox-row-header">
                          <strong>{item.authorName || 'Social platform user'}</strong>
                          {item.unread && <span className="label">Unread</span>}
                        </span>
                        <span className="inbox-snippet">{item.text || 'Comment unavailable'}</span>
                        <small>
                          {item.replyCount > 0 ? item.replyCount + (item.replyCount === 1 ? ' reply · ' : ' replies · ') : ''}{dates(item.updatedAt)}
                        </small>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p>{unread ? 'No unread comments' : 'No comments yet'}</p>}
              <Pagination cursors={before} next={threads.data.next} onChange={setBefore} records="threads" />
            </>
          ) : !threads.error && <p role="status">Loading comments…</p>}
          {assigning && post.canAssign && (
            <SocialInboxAssign
              businessPath={businessPath}
              post={post}
              close={() => {
                setAssigning(false);
                window.requestAnimationFrame(() => assignButton.current?.focus());
              }}
              onSaved={onChange}
            />
          )}
        </>
      )}
    </section>
  );
}

function Thread({
  path,
  back,
  onRead,
}: {
  path: string;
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
  return (
    <section className={styles.thread} aria-label="Selected comment">
      <div className="history-heading">
        <h2 tabIndex={-1} ref={heading}>
          Comment
        </h2>
        <button className="quiet" type="button" onClick={back}>
          <ArrowLeft size={15} aria-hidden="true" /> Comments
        </button>
      </div>
      {first.error ? <p role="alert">{first.error}</p> : null}
      {!item && !first.error ? <p role="status">Loading thread…</p> : null}
      {item ? (
        <>
          <article className="inbox-comment">
            <div className={styles.commentMeta}>
              <strong>{item.authorName || 'Social platform user'}</strong>
              <small>{dates(item.createdAt)}</small>
            </div>
            <p>{item.text || 'Comment unavailable'}</p>
            {item.canReply !== false && item.rootCommentId ? (
              <button
                className="quiet"
                type="button"
                aria-label={'Reply to ' + (item.authorName || 'original comment')}
                onClick={() => setReplyingTo(item.rootCommentId)}
              >
                Reply on {studioLabels[item.provider]}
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
          {!!replies?.replies.length && <h3 className={styles.repliesHeading}>Replies</h3>}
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
                    {item.canReply !== false && (
                      <button
                        className="quiet"
                        type="button"
                        aria-label={'Reply to ' + (reply.authorName || 'comment')}
                        onClick={() => setReplyingTo(reply.id)}
                      >
                        Reply on {studioLabels[item.provider]}
                      </button>
                    )}
                  </article>
                ))
              ) : null}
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
          {item.canReply !== false && replyingTo ? (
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
