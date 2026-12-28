import { useCallback, useEffect, useRef, useState } from 'react';
import {
  socialReplyLanes,
  type SocialInboxProvider,
  type SocialInboxReplyDelivery,
  type SocialInboxReplyJob,
  type SocialInboxReplyLane,
  type SocialInboxReplyOptions,
  type SocialInboxReplySubmit,
} from '@anticlock/contracts/social-inbox';
import { studioLabels } from '@anticlock/contracts/social-studio';
import { errorText, studioRequest, StudioError } from './client';
import { PlatformIcon } from './Platform';
import styles from './socialInbox.module.css';

type Lane = SocialInboxReplyLane;
type Mode = Lane | 'both';
type ContactLink = { url: string; expiresAt?: string };

const statuses: Record<string, string> = {
  queued: 'Queued',
  sending: 'Sending',
  sent: 'Sent',
  retrying: 'Retry scheduled',
  failed: 'Failed',
  needs_review: 'Delivery uncertain',
  canceled: 'Canceled',
};
const pending = new Set(['queued', 'sending', 'retrying']);
const lostAccess = (error: unknown) =>
  error instanceof StudioError && [401, 403, 404, 410].includes(error.status);

function Delivery({
  lane,
  delivery,
  platform,
  busy,
  retry,
}: {
  lane: Lane;
  delivery: SocialInboxReplyDelivery;
  platform: string;
  busy: boolean;
  retry: () => void;
}) {
  const name = lane === 'public' ? 'Public reply on ' + platform : 'Private Knock message';
  return (
    <div className="reply-delivery">
      <strong>{name}</strong>
      <span>{statuses[delivery.state] ?? 'Status unavailable'}</span>
      {delivery.message ? <small>{delivery.message}</small> : null}
      {delivery.state === 'needs_review' ? (
        <small>Check the destination before sending another reply.</small>
      ) : null}
      {delivery.canRetry && delivery.state !== 'needs_review' && delivery.state !== 'sent' ? (
        <button type="button" className="quiet" disabled={busy} onClick={retry}>
          {lane === 'public' ? 'Retry public reply' : 'Retry private message'}
        </button>
      ) : null}
    </div>
  );
}

export function SocialInboxReply({
  path,
  commentId,
  provider,
  close,
  onChange,
}: {
  path: string;
  commentId: string;
  provider: SocialInboxProvider;
  close: () => void;
  onChange: () => void;
}) {
  const platform = studioLabels[provider];
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const operation = useRef(false);
  const mounted = useRef(false);
  const [options, setOptions] = useState<SocialInboxReplyOptions>();
  const [jobs, setJobs] = useState<SocialInboxReplyJob[]>([]);
  const [mode, setMode] = useState<Mode | null>(null);
  const [publicText, setPublicText] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [privateText, setPrivateText] = useState('');
  const [recipientSearch, setRecipientSearch] = useState('');
  const [recipients, setRecipients] = useState<{ id: string; name: string; handle: string | null }[]>([]);
  const [recipientId, setRecipientId] = useState('');
  const [review, setReview] = useState<SocialInboxReplySubmit>();
  const [attempted, setAttempted] = useState(false);
  const [viewJobs, setViewJobs] = useState(false);
  const [link, setLink] = useState<ContactLink>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  const query = '?commentId=' + encodeURIComponent(commentId);
  const activeJobs = jobs.some((job) => socialReplyLanes.some((lane) => pending.has(job[lane]?.state ?? '')));
  const title = review ? 'Review and send' : viewJobs ? 'Reply delivery' : 'Reply to comment';
  const preview = review
    ? socialReplyLanes.filter((lane) => (lane === 'public' ? !!review.publicText : !!review.privateText))
    : [];

  const clearUnavailable = useCallback(() => {
    setOptions(undefined);
    setJobs([]);
    setReview(undefined);
    setSuggestion('');
    setAttempted(false);
    setLink(undefined);
  }, []);

  const readOptions = useCallback(async () => {
    setOptions(undefined);
    setError('');
    try {
      const result = await studioRequest<SocialInboxReplyOptions>(path + '/reply-options' + query + (recipientId ? '&recipientId=' + encodeURIComponent(recipientId) : ''));
      if (!mounted.current) return;
      setOptions(result);
      setJobs(result.jobs);
      setMode((previous) => previous ?? (result.public.eligible ? 'public' : null));
    } catch (cause) {
      if (!mounted.current) return;
      if (lostAccess(cause)) clearUnavailable();
      setError(errorText(cause));
    }
  }, [clearUnavailable, path, query, recipientId]);

  const refreshJobs = useCallback(async () => {
    try {
      const result = await studioRequest<{ jobs: SocialInboxReplyJob[] }>(path + '/reply-jobs' + query);
      if (mounted.current) setJobs(result.jobs);
      return result.jobs;
    } catch (cause) {
      if (mounted.current && lostAccess(cause)) {
        clearUnavailable();
        setError(errorText(cause));
      }
      return undefined;
    }
  }, [clearUnavailable, path, query]);

  useEffect(() => {
    mounted.current = true;
    const dialog = modal.current;
    dialog?.showModal();
    heading.current?.focus({ preventScroll: true });
    void readOptions();
    return () => {
      mounted.current = false;
      dialog?.close();
    };
  }, [readOptions]);

  useEffect(() => {
    if (!activeJobs) return;
    const poll = window.setInterval(() => {
      if (!document.hidden && !operation.current) void refreshJobs();
    }, 4000);
    return () => window.clearInterval(poll);
  }, [activeJobs, refreshJobs]);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    if (modal.current) modal.current.scrollTop = 0;
  }, [title]);

  const showPublic = mode === 'public' || mode === 'both';
  const showPrivate = mode === 'private' || mode === 'both';
  const valid =
    options &&
    !!mode &&
    (!showPublic ||
      (options.public.eligible &&
        publicText.trim().length > 0 &&
        publicText.length <= (options.public.maxLength ?? 1000))) &&
    (!showPrivate ||
      (options.private.eligible &&
        privateText.trim().length > 0 &&
        privateText.length <= (options.private.maxLength ?? 1000)));

  function beginReview() {
    if (!valid || !options) return;
    setStatus('');
    setError('');
    setReview({
      id: crypto.randomUUID(),
      commentId: options.commentId,
      approvalToken: options.approvalToken,
      ...(showPublic ? { publicText: publicText.trim() } : {}),
      ...(showPrivate ? { privateText: privateText.trim() } : {}),
      confirmed: true,
    });
  }

  async function run(action: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await action();
    } catch (cause) {
      if (!mounted.current) return;
      if (lostAccess(cause)) clearUnavailable();
      setError(errorText(cause));
    } finally {
      operation.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function showQueued(job: SocialInboxReplyJob) {
    setJobs((previous) => [job, ...previous.filter((item) => item.id !== job.id)]);
    setReview(undefined);
    setAttempted(false);
    setViewJobs(true);
    setPublicText('');
    setSuggestion('');
    setPrivateText('');
    setMode(null);
    setStatus('Reply queued.');
    onChange();
  }

  function confirm() {
    if (!review) return;
    void run(async () => {
      setAttempted(true);
      try {
        const job = await studioRequest<SocialInboxReplyJob>(path + '/replies', 'POST', review);
        if (mounted.current) showQueued(job);
      } catch (cause) {
        if (!mounted.current) return;
        const recorded = (await refreshJobs())?.find((job) => job.id === review.id);
        if (!mounted.current) return;
        if (recorded) showQueued(recorded);
        else if (cause instanceof StudioError && [400, 409, 422].includes(cause.status)) {
          setReview(undefined);
          setAttempted(false);
          await readOptions();
          if (mounted.current) setError(errorText(cause));
        } else throw cause;
      }
    });
  }

  function retry(jobId: string, lane: Lane) {
    void run(async () => {
      const result = await studioRequest<SocialInboxReplyJob>(
        path + '/replies/' + encodeURIComponent(jobId) + '/' + lane + '/retry',
        'POST',
        {},
      );
      if (mounted.current) {
        setJobs((previous) => [result, ...previous.filter((item) => item.id !== result.id)]);
        setStatus(lane === 'public' ? 'Public reply queued for retry.' : 'Private message queued for retry.');
        onChange();
      }
    });
  }

  function createLink() {
    void run(async () => {
      const result = await studioRequest<ContactLink>(path + '/contact-link', 'POST', { commentId });
      if (mounted.current) setLink(result);
    });
  }

  function suggestReply() {
    void run(async () => {
      const result = await studioRequest<{ suggestion: string }>(path + '/reply-suggestion', 'POST', { commentId });
      if (mounted.current) setSuggestion(result.suggestion);
    });
  }

  function dismiss() {
    if (operation.current) return;
    if (
      !review ||
      !attempted ||
      window.confirm('The reply status is unavailable. Check delivery history before starting another reply.')
    )
      close();
  }

  function requestFreshOptions() {
    setReview(undefined);
    setAttempted(false);
    setViewJobs(false);
    setLink(undefined);
    void readOptions();
  }

  return (
    <dialog
      className="studio-reply-dialog"
      ref={modal}
      aria-labelledby="studio-reply-title"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <div className="reply-heading">
        <h2 id="studio-reply-title" ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <button type="button" className="quiet" disabled={busy} onClick={dismiss}>
          Close
        </button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {status ? <p role="status">{status}</p> : null}
      {!options ? (
        error ? (
          <button type="button" className="secondary" onClick={requestFreshOptions}>
            Reload options
          </button>
        ) : (
          <p role="status">Checking reply routes…</p>
        )
      ) : (
        <>
          <div className={styles.replyPlatform}>
            <PlatformIcon platform={provider} />
            <span>{platform}</span>
            {options.public.sender && <small>{options.public.sender}</small>}
          </div>
          <blockquote className={'inbox-comment reply-original ' + styles.replyOriginal}>
            <strong>{options.original.authorName || 'Social platform user'}</strong>
            <p>{options.original.text}</p>
          </blockquote>
          {review ? (
            <div className="reply-review">
              {preview.map((lane) => (
                <section className="reply-destination" key={lane}>
                  <h3>{lane === 'public' ? 'Public on ' + platform : 'Private in Knock'}</h3>
                  {options[lane].sender ? <small>From {options[lane].sender}</small> : null}
                  {lane === 'private' && options.private.recipient ? (
                    <small>To {options.private.recipient}</small>
                  ) : null}
                  <p>{lane === 'public' ? review.publicText : review.privateText}</p>
                </section>
              ))}
              <div className="reply-actions">
                {!attempted ? (
                  <button
                    type="button"
                    className="quiet"
                    disabled={busy}
                    onClick={() => setReview(undefined)}
                  >
                    Edit messages
                  </button>
                ) : null}
                <button type="button" className="primary" disabled={busy} onClick={confirm}>
                  {busy
                    ? 'Confirming…'
                    : attempted
                    ? 'Retry confirmation'
                    : preview.length === 2
                    ? 'Send both'
                    : preview[0] === 'public'
                    ? 'Send public reply'
                    : 'Send in Knock'}
                </button>
              </div>
            </div>
          ) : viewJobs ? (
            <div className="reply-actions">
              <button type="button" className="quiet" disabled={busy} onClick={requestFreshOptions}>
                Write another reply
              </button>
            </div>
          ) : (
            <>
              <details className={styles.recipientSearch}>
                <summary>Choose a Knock recipient</summary>
                <label>
                  Find a Knock user
                  <input value={recipientSearch} onChange={(event) => setRecipientSearch(event.target.value)} placeholder="Name or username" />
                </label>
                <button type="button" className="quiet" disabled={busy || recipientSearch.trim().length < 2} onClick={() => void run(async () => {
                  const result = await studioRequest<{ users: { id: string; name: string; handle: string | null }[] }>(path + '/recipients' + query + '&q=' + encodeURIComponent(recipientSearch.trim()));
                  setRecipients(result.users);
                })}>Search users</button>
                {recipients.length > 0 && <label>Knock recipient
                  <select value={recipientId} onChange={(event) => { setRecipientId(event.target.value); setMode(null); }}>
                    <option value="">Select a user</option>
                    {recipients.map((user) => <option key={user.id} value={user.id}>{user.name}{user.handle ? ' (@' + user.handle + ')' : ''}</option>)}
                  </select>
                </label>}
                {recipientId && <small>Confirm the recipient’s identity before sending.</small>}
              </details>
              <fieldset className={'reply-routes ' + styles.replyRoutes}>
                <legend>Destination</legend>
                {[
                  ['public', 'Public on ' + platform],
                  ['private', 'Private in Knock'],
                  ['both', 'Send both'],
                ].map(([value, label]) => {
                  const route = value as Mode;
                  const disabled =
                    route === 'both'
                      ? !options.public.eligible || !options.private.eligible
                      : !options[route].eligible;
                  return (
                    <label key={route}>
                      <input
                        type="radio"
                        name="studio-reply-route"
                        value={route}
                        checked={mode === route}
                        disabled={disabled || busy}
                        onChange={() => setMode(route)}
                      />
                      <span>{label}</span>
                    </label>
                  );
                })}
              </fieldset>
              {!options.public.eligible && options.public.reason ? (
                <p>Public reply · {options.public.reason}</p>
              ) : null}
              {!options.private.eligible && options.private.reason && (recipientId || !options.public.eligible) ? (
                <p>{options.private.reason}</p>
              ) : null}
              {showPublic && options.public.eligible ? (
                <div>
                  <label>
                    Public reply on {platform}
                    <textarea
                      aria-describedby="studio-public-reply-note"
                      rows={3}
                      maxLength={options.public.maxLength ?? 1000}
                      value={publicText}
                      onChange={(event) => setPublicText(event.target.value)}
                    />
                  </label>
                  <small id="studio-public-reply-note">
                    Keep contact and order details private.
                  </small>
                  <button type="button" className="quiet" disabled={busy} onClick={suggestReply}>
                    {busy ? 'Working…' : 'Suggest a reply with AI'}
                  </button>
                  {suggestion ? <div className="reply-destination">
                    <strong>AI suggestion</strong>
                    <p>{suggestion}</p>
                    <button type="button" className="quiet" disabled={busy} onClick={() => {
                      if (publicText.trim() && !window.confirm('Replace your current public reply with this suggestion?')) return;
                      setPublicText(suggestion);
                      setSuggestion('');
                    }}>
                      Use suggestion
                    </button>
                    <button type="button" className="quiet" disabled={busy} onClick={() => setSuggestion('')}>Dismiss</button>
                  </div> : null}
                </div>
              ) : null}
              {showPrivate && options.private.eligible ? (
                <label>
                  Private Knock message
                  <textarea
                    rows={3}
                    maxLength={options.private.maxLength ?? 1000}
                    value={privateText}
                    onChange={(event) => setPrivateText(event.target.value)}
                  />
                </label>
              ) : null}
              <div className="reply-actions">
                <button type="button" className="primary" disabled={!valid || busy} onClick={beginReview}>
                  Review reply
                </button>
              </div>
              {options.canCreateContactLink ? (
                <div className="reply-contact">
                  <button type="button" className="quiet" disabled={busy} onClick={createLink}>
                    Create Knock contact link
                  </button>
                  {link ? (
                    <>
                      <p>This link lets the commenter start a conversation in Knock.</p>
                      {link.expiresAt ? (
                        <small>Expires {new Date(link.expiresAt).toLocaleString()}</small>
                      ) : null}
                      <input
                        readOnly
                        aria-label="Knock contact link"
                        value={link.url}
                        onFocus={(event) => event.target.select()}
                      />
                      <button
                        type="button"
                        className="quiet"
                        onClick={() => {
                          if (!navigator.clipboard) {
                            setError('Select the contact link to copy it.');
                            return;
                          }
                          void navigator.clipboard.writeText(link.url).then(
                            () => setStatus('Contact link copied.'),
                            () => setError('Select the contact link to copy it.'),
                          );
                        }}
                      >
                        Copy contact link
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
          {jobs.length ? (
            <section className="reply-jobs" aria-label="Delivery history" aria-live="polite">
              <div className="reply-heading">
                <h3>Delivery history</h3>
                <button type="button" className="quiet" disabled={busy} onClick={() => void refreshJobs()}>
                  Refresh status
                </button>
              </div>
              {jobs.map((job) => (
                <div className="reply-job" key={job.id}>
                  {socialReplyLanes.map((lane) => {
                    const delivery = job[lane];
                    return delivery ? (
                      <Delivery
                        key={lane}
                        lane={lane}
                        delivery={delivery}
                        platform={platform}
                        busy={busy || !!review}
                        retry={() => retry(job.id, lane)}
                      />
                    ) : null;
                  })}
                </div>
              ))}
            </section>
          ) : null}
        </>
      )}
    </dialog>
  );
}
