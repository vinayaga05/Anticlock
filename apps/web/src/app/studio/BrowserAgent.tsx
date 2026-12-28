'use client';

import {
  ArrowUpRight, CalendarDays, Check, CircleX, ClipboardCopy, FileCheck2, KeyRound, Laptop, Link2,
  ListChecks, LoaderCircle, Monitor, RefreshCw, Unplug, X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { studioLabels, studioPlatforms } from '@anticlock/contracts/social-studio';
import { errorText, studioRequest } from './client';
import { PlatformIcon } from './Platform';
import { StudioStatus } from './StudioStatus';
import styles from './browserAgent.module.css';

type Device = { id: string; name: string; lastSeenAt: string | null; resumeSupported: boolean };
type BrowserJob = {
  id: string;
  assetId: string | null;
  deviceId: string | null;
  target: {
    platform: string;
    account: string;
    format: string;
    caption: string;
    title?: string;
    scheduledAt: string | null;
    scheduleMode?: string | null;
  };
  state: string;
  checkpoint: 'not_started' | 'upload_started' | 'submit_started';
  detail: string | null;
  publishedUrl: string | null;
  updatedAt: string;
};
type Pairing = { code: string; expiresAt: number };
type Section = 'devices' | 'jobs';
type Action = 'pair' | `unpair:${string}` | `cancel:${string}` | `resume:${string}` | `reconcile:${string}`;
type ResultReview = { jobId: string; url: string; reviewed: boolean };

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const cancellable = new Set(['queued', 'leased', 'needs_attention']);

function jobStatus(job: BrowserJob): Parameters<typeof StudioStatus>[0] {
  switch (job.state) {
    case 'queued': return { label: 'Queued', tone: 'neutral' };
    case 'leased': return { label: 'Running', tone: 'progress' };
    case 'processing': return { label: 'Processing', tone: 'progress' };
    case 'scheduled': return { label: 'Scheduled', tone: 'scheduled' };
    case 'published': return { label: 'Published', tone: 'success' };
    case 'needs_attention': return { label: 'Needs attention', tone: 'warning' };
    case 'needs_verification': return { label: 'Verify result', tone: 'warning' };
    case 'canceled': return { label: 'Canceled', tone: 'neutral' };
    default: return { label: 'Updating', tone: 'neutral' };
  }
}

function jobProgress(job: BrowserJob) {
  if (job.state === 'queued') {
    if (job.checkpoint === 'upload_started') return 'Waiting for the original device to resume the draft.';
    if (job.target.scheduledAt && job.target.scheduleMode !== 'native' && Date.parse(job.target.scheduledAt) > Date.now())
      return 'Waiting for the scheduled time and an eligible agent.';
    return 'Waiting for an eligible agent to come online.';
  }
  if (job.state === 'leased') {
    if (job.checkpoint === 'submit_started') return 'Submitting to the platform…';
    if (job.checkpoint === 'upload_started') return 'Preparing the upload…';
    return 'Checking the destination…';
  }
  if (job.state === 'processing') return 'Waiting for the platform to finish processing…';
  if (job.state === 'needs_attention') return 'Check the browser session and destination before retrying.';
  if (job.state === 'needs_verification') {
    return job.checkpoint === 'upload_started'
      ? 'Check the existing draft before resuming.'
      : 'Check the platform before retrying to avoid a duplicate.';
  }
  return '';
}

function ProgressMarks({ job }: { job: BrowserJob }) {
  if (job.state !== 'leased' && job.state !== 'processing') return null;
  const phase = job.state === 'processing' || job.checkpoint === 'submit_started' ? 3
    : job.checkpoint === 'upload_started' ? 2 : 1;
  return (
    <span className={styles.progressMarks} data-active="true" aria-hidden="true">
      {[1, 2, 3].map((step) => <span key={step} data-filled={step <= phase} data-current={step === phase} />)}
    </span>
  );
}

function Time({ value, title }: { value: string; title: string }) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? <time dateTime={value} title={title}>{dateFormat.format(date)}</time> : null;
}

function Skeleton({ section }: { section: Section }) {
  const devices = section === 'devices';
  return (
    <div className={styles.skeletonList} data-kind={section} aria-hidden="true">
      {Array.from({ length: devices ? 2 : 3 }, (_, index) => (
        <div key={index} className={styles.skeletonRow}>
          <span /><span /><span />
        </div>
      ))}
    </div>
  );
}

export function BrowserAgent({ business, canManage }: { business: string; canManage: boolean }) {
  const [devices, setDevices] = useState<Device[]>();
  const [jobs, setJobs] = useState<BrowserJob[]>();
  const [loadErrors, setLoadErrors] = useState<Partial<Record<Section, string>>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [actionError, setActionError] = useState<{ key: Action; section: Section; message: string }>();
  const [notice, setNotice] = useState<{ section: Section; message: string }>();
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [resultReview, setResultReview] = useState<ResultReview | null>(null);
  const resultLink = useRef<HTMLInputElement>(null);
  const resultTrigger = useRef<HTMLButtonElement>(null);
  const activeRequest = useRef(0);
  const inFlight = useRef(false);
  const inAction = useRef(false);
  const path = `businesses/${business}`;

  const refresh = useCallback(async (mode: 'poll' | 'manual' | 'mutation' = 'poll') => {
    if (mode !== 'mutation' && (inFlight.current || inAction.current)) return;
    const request = ++activeRequest.current;
    inFlight.current = true;
    if (mode === 'manual') setRefreshing(true);

    const [deviceResult, jobResult] = await Promise.allSettled([
      canManage ? studioRequest<{ devices: Device[] }>(path + '/browser-devices') : Promise.resolve({ devices: [] }),
      studioRequest<{ jobs: BrowserJob[] }>(path + '/browser-jobs'),
    ]);
    if (activeRequest.current !== request) return;
    if (deviceResult.status === 'fulfilled') setDevices(deviceResult.value.devices);
    if (jobResult.status === 'fulfilled') setJobs(jobResult.value.jobs);
    setLoadErrors({
      devices: deviceResult.status === 'rejected' ? errorText(deviceResult.reason) : undefined,
      jobs: jobResult.status === 'rejected' ? errorText(jobResult.reason) : undefined,
    });
    inFlight.current = false;
    setLoading(false);
    setRefreshing(false);
  }, [canManage, path]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10_000);
    return () => {
      activeRequest.current++;
      inFlight.current = false;
      window.clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!pairing) return;
    const timer = window.setTimeout(() => {
      setPairing(null);
      setNotice({ section: 'devices', message: 'Pairing code expired. Select Pair device for a new code.' });
    }, Math.max(0, pairing.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [pairing]);

  const resultJobId = resultReview?.jobId;
  useEffect(() => {
    if (resultJobId) resultLink.current?.focus();
  }, [resultJobId]);

  async function run(key: Action, section: Section, operation: () => Promise<void>) {
    if (inAction.current) return;
    inAction.current = true;
    setAction(key);
    setActionError(undefined);
    setNotice(undefined);
    try {
      await operation();
    } catch (cause) {
      setActionError({ key, section, message: errorText(cause) });
    } finally {
      inAction.current = false;
      setAction(null);
    }
  }

  async function copyPairingCode() {
    if (!pairing || pairing.expiresAt <= Date.now()) return;
    try {
      await navigator.clipboard.writeText(pairing.code);
      setNotice({ section: 'devices', message: 'Pairing code copied.' });
    } catch {
      setNotice({ section: 'devices', message: 'Select the pairing code to copy it.' });
    }
  }

  function closeReview() {
    setReviewing(null);
    setReviewed(false);
  }

  function closeResultReview() {
    setResultReview(null);
    setActionError(undefined);
    resultTrigger.current?.focus();
  }

  function sectionError(section: Section) {
    return (
      <>
        {loadErrors[section] && <p className={styles.alert} role="alert">{loadErrors[section]}</p>}
        {actionError?.section === section && !actionError.key.startsWith('reconcile:') &&
          <p className={styles.alert} role="alert">{actionError.message}</p>}
        <p className={notice?.section === section ? styles.notice : styles.liveStatus} role="status">
          {notice?.section === section ? notice.message : ''}
        </p>
      </>
    );
  }

  return (
    <div className={styles.layout}>
      <p className={styles.liveStatus} role="status">
        {loading ? 'Loading Browser Agent…' : refreshing ? 'Refreshing agent status…' : ''}
      </p>
      <section className={`paper ${styles.panel}`} aria-labelledby="agent-devices" aria-busy={loading || refreshing}>
        <div className={styles.heading}>
          <h2 id="agent-devices" className={styles.title}><Monitor size={19} aria-hidden="true" /> Devices</h2>
          {canManage && (
            <button type="button" className="primary" disabled={loading || Boolean(action)} onClick={() => void run('pair', 'devices', async () => {
              const { code, expiresInSeconds } = await studioRequest<{ code: string; expiresInSeconds: number }>(
                path + '/browser-pairing', 'POST',
              );
              setPairing({ code, expiresAt: Date.now() + expiresInSeconds * 1000 });
            })}>
              {action === 'pair' ? <LoaderCircle size={16} className={styles.spinner} aria-hidden="true" /> : <KeyRound size={16} aria-hidden="true" />}
              Pair device
            </button>
          )}
        </div>
        {sectionError('devices')}
        {pairing && (
          <div className={styles.pairing}>
            <div className={styles.heading}>
              <strong>Pairing code</strong>
              <button type="button" className="quiet" aria-label="Hide pairing code" title="Hide pairing code"
                onClick={() => { setPairing(null); setNotice(undefined); }}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <p>Enter this code in your desktop agent within five minutes. Keep it private.</p>
            <code className={styles.code}>{pairing.code}</code>
            <button type="button" className="secondary" onClick={() => void copyPairingCode()}>
              <ClipboardCopy size={15} aria-hidden="true" /> Copy code
            </button>
          </div>
        )}
        {canManage && loading && <Skeleton section="devices" />}
        {(!canManage || devices?.length === 0) && (
          <div className={styles.empty}>
            <Laptop size={24} aria-hidden="true" />
            <p>{canManage ? 'No paired devices.' : 'An owner or admin manages devices.'}</p>
          </div>
        )}
        {Boolean(devices?.length) && (
          <ul className={styles.deviceList}>
            {devices?.map((device) => {
              const online = Boolean(device.lastSeenAt && Date.now() - Date.parse(device.lastSeenAt) < 90_000);
              const key: Action = `unpair:${device.id}`;
              return (
                <li className={styles.device} key={device.id}>
                  <span className={styles.deviceIcon}><Laptop size={18} aria-hidden="true" /></span>
                  <div className={styles.deviceIdentity}>
                    <strong>{device.name}</strong>
                    <StudioStatus label={online ? 'Online' : 'Offline'} tone={online ? 'success' : 'neutral'} />
                  </div>
                  <button type="button" className="quiet danger" disabled={Boolean(action)} onClick={() => void run(key, 'devices', async () => {
                    await studioRequest(path + '/browser-devices/' + device.id + '/unpair', 'POST');
                    await refresh('mutation');
                    setNotice({ section: 'devices', message: 'Device unpaired.' });
                  })}>
                    {action === key ? <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" /> : <Unplug size={15} aria-hidden="true" />}
                    Unpair
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className={`paper ${styles.panel}`} aria-labelledby="agent-jobs" aria-busy={loading || refreshing}>
        <div className={styles.heading}>
          <h2 id="agent-jobs" className={styles.title}><ListChecks size={19} aria-hidden="true" /> Browser jobs</h2>
          <button type="button" className="quiet" aria-label="Refresh agent status" title="Refresh agent status"
            disabled={loading || refreshing || Boolean(action)} onClick={() => void refresh('manual')}>
            <RefreshCw size={18} className={refreshing ? styles.spinner : undefined} aria-hidden="true" />
          </button>
        </div>
        {sectionError('jobs')}
        {loading && <Skeleton section="jobs" />}
        {jobs?.length === 0 && <div className={styles.empty}><ListChecks size={24} aria-hidden="true" /><p>No browser jobs yet.</p></div>}
        {Boolean(jobs?.length) && (
          <ul className={styles.jobList}>
            {jobs?.map((job) => {
              const platform = studioPlatforms.find((item) => item === job.target.platform);
              const progress = jobProgress(job);
              const caption = job.target.caption;
              const longCaption = caption.length > 120;
              const hasDetail = Boolean(job.detail && job.detail !== progress);
              const assetId = canManage && job.state === 'needs_verification' && job.checkpoint === 'upload_started'
                && job.target.platform === 'facebook' && job.target.format === 'photo' && !job.target.scheduledAt
                ? job.assetId : null;
              const canResume = assetId && devices?.some((device) => device.id === job.deviceId && device.resumeSupported);
              const reviewOpen = Boolean(assetId && reviewing === job.id);
              const canRecord = canManage && job.checkpoint === 'submit_started'
                && job.target.scheduleMode !== 'native' &&
                (job.state === 'processing' || job.state === 'needs_verification');
              const openResult = canRecord && resultReview?.jobId === job.id ? resultReview : null;
              const cancelKey: Action = `cancel:${job.id}`;
              const resumeKey: Action = `resume:${job.id}`;
              const resultKey: Action = `reconcile:${job.id}`;
              const resultId = 'agent-result-' + job.id;
              return (
                <li key={job.id} className={styles.job} tabIndex={-1}>
                  <div className={styles.jobTop}>
                    <div className={styles.jobIdentity}>
                      {platform ? <PlatformIcon platform={platform} /> : <Monitor size={19} aria-hidden="true" />}
                      <div className={styles.titleLine}>
                        <h3>{job.target.account}</h3>
                        <small className={styles.meta}>
                          {platform ? studioLabels[platform] : job.target.platform} · {job.target.format}
                        </small>
                      </div>
                    </div>
                    <StudioStatus {...jobStatus(job)} />
                  </div>
                  {job.target.platform === 'youtube' && job.target.title && <p className={styles.jobTitle}>{job.target.title}</p>}
                  {caption && !reviewOpen && <p className={styles.caption}>{longCaption ? caption.slice(0, 120) + '…' : caption}</p>}
                  {progress && (
                    <div className={styles.progress}>
                      <ProgressMarks job={job} />
                      <span>{progress}</span>
                    </div>
                  )}
                  <small className={styles.meta}>
                    {job.target.scheduledAt && <span><CalendarDays size={14} aria-hidden="true" />
                      {job.target.scheduleMode === 'native' ? 'Platform schedule' : 'Desktop schedule'}{' '}
                      <Time value={job.target.scheduledAt} title="Scheduled time" />
                    </span>}
                    {job.updatedAt && <span>Updated <Time value={job.updatedAt} title="Last updated" /></span>}
                  </small>
                  {(hasDetail || (longCaption && !reviewOpen)) && (
                    <details className={styles.detail}>
                      <summary>{hasDetail ? 'Details' : 'Full caption'}</summary>
                      {hasDetail && <p>{job.detail}</p>}
                      {longCaption && !reviewOpen && <p className={styles.caption}>{caption}</p>}
                    </details>
                  )}
                  {assetId && !canResume && <p>Start the updated agent on the original device to resume.</p>}
                  {(job.publishedUrl || canRecord || cancellable.has(job.state) || (assetId && !reviewOpen)) && (
                    <div className={styles.actions}>
                      {job.publishedUrl && <a href={job.publishedUrl} target="_blank" rel="noopener noreferrer">
                        <ArrowUpRight size={16} aria-hidden="true" /> Open post
                      </a>}
                      {canRecord && <button type="button" className="secondary" disabled={Boolean(action)}
                        aria-expanded={Boolean(openResult)} aria-controls={openResult ? resultId : undefined}
                        onClick={(event) => {
                          if (openResult) {
                            closeResultReview();
                          } else {
                            resultTrigger.current = event.currentTarget;
                            setActionError(undefined);
                            setResultReview({ jobId: job.id, url: '', reviewed: false });
                          }
                        }}>
                        <Link2 size={16} aria-hidden="true" /> Record result
                      </button>}
                      {assetId && !reviewOpen && <button type="button" className="secondary" disabled={Boolean(action) || !canResume}
                        onClick={() => { setReviewing(job.id); setReviewed(false); }}>
                        <FileCheck2 size={16} aria-hidden="true" /> Review Facebook draft
                      </button>}
                      {cancellable.has(job.state) && <button type="button" className="quiet danger" disabled={Boolean(action)}
                        onClick={() => void run(cancelKey, 'jobs', async () => {
                          const result = await studioRequest<{ state: string }>(path + '/browser-jobs/' + job.id + '/cancel', 'POST');
                          await refresh('mutation');
                          const message = result.state === 'needs_verification' ? 'Check the platform for a draft or post.' : 'Job canceled.';
                          setNotice({ section: 'jobs', message });
                        })}>
                        {action === cancelKey ? <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" /> : <CircleX size={15} aria-hidden="true" />}
                        Cancel job
                      </button>}
                    </div>
                  )}
                  {openResult && (
                    <form id={resultId} className={styles.review} aria-labelledby={resultId + '-title'}
                      onSubmit={(event) => {
                        event.preventDefault();
                        const url = openResult.url.trim();
                        if (!openResult.reviewed || !url) return;
                        void run(resultKey, 'jobs', async () => {
                          const result = await studioRequest<{ state: 'published'; publishedUrl: string }>(
                            path + '/browser-jobs/' + job.id + '/reconcile', 'POST', { url, reviewed: true },
                          );
                          resultTrigger.current?.closest('li')?.focus();
                          setResultReview(null);
                          setJobs((current) => current?.map((item) => item.id === job.id
                            ? { ...item, state: result.state, publishedUrl: result.publishedUrl, detail: null }
                            : item));
                          setNotice({ section: 'jobs', message: 'Existing result recorded.' });
                          await refresh('mutation');
                        });
                      }}>
                      <div className={styles.heading}>
                        <h3 id={resultId + '-title'}>Record existing result</h3>
                        <button type="button" className="quiet" onClick={closeResultReview} disabled={Boolean(action)}
                          aria-label="Close result review" title="Close result review"><X size={16} aria-hidden="true" /></button>
                      </div>
                      <p>Save the link to the matching {job.target.platform === 'youtube' ? 'video' : 'post'} on {job.target.account}. This only updates Knock.</p>
                      <label className={styles.resultField}>
                        {job.target.platform === 'youtube' ? 'Video link' : 'Post link'}
                        <input ref={resultLink} type="url" inputMode="url" required maxLength={2048}
                          placeholder="https://" autoComplete="off" disabled={Boolean(action)} value={openResult.url}
                          onChange={(event) => setResultReview({ ...openResult, url: event.target.value, reviewed: false })} />
                      </label>
                      <label className={styles.checkLabel}>
                        <input type="checkbox" checked={openResult.reviewed} required disabled={Boolean(action)}
                          onChange={(event) => setResultReview({ ...openResult, reviewed: event.target.checked })} />
                        I checked that this result matches the job and is available on the platform.
                      </label>
                      {actionError?.key === resultKey && <p className={styles.resultError} role="alert">{actionError.message}</p>}
                      <button type="submit" className="secondary" disabled={Boolean(action) || !openResult.reviewed || !openResult.url.trim()}>
                        {action === resultKey ? <LoaderCircle size={16} className={styles.spinner} aria-hidden="true" /> : <FileCheck2 size={16} aria-hidden="true" />}
                        Save result
                      </button>
                    </form>
                  )}
                  {assetId && reviewOpen && (
                    <section className={styles.review} aria-labelledby={'agent-review-' + job.id}>
                      <div className={styles.heading}>
                        <h3 id={'agent-review-' + job.id}>Review Facebook draft</h3>
                        <button type="button" className="quiet" onClick={closeReview} disabled={Boolean(action)}
                          aria-label="Close draft review" title="Close draft review"><X size={16} aria-hidden="true" /></button>
                      </div>
                      <p>Compare the open draft on the original paired device.</p>
                      <img className={styles.reviewPhoto} src={`/api/studio/${path}/assets/${assetId}`}
                        alt="Photo to match in the Facebook draft" />
                      <p className={styles.caption}>{caption}</p>
                      <ul className={styles.checklist}>
                        <li><Check size={15} aria-hidden="true" /> Match the photo, Page and caption.</li>
                        <li><Check size={15} aria-hidden="true" /> Set audience to Public. Turn off story and Instagram sharing.</li>
                      </ul>
                      <p>The agent resumes the existing upload after verifying these settings.</p>
                      <label className={styles.checkLabel}>
                        <input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />
                        I verified the open draft and its sharing settings.
                      </label>
                      <button type="button" className="secondary" disabled={Boolean(action) || !reviewed || !canResume}
                        onClick={() => {
                          if (reviewed && reviewing === job.id && canResume) void run(resumeKey, 'jobs', async () => {
                            await studioRequest(path + '/browser-jobs/' + job.id + '/resume', 'POST', { reviewed: true });
                            closeReview();
                            await refresh('mutation');
                            setNotice({ section: 'jobs', message: 'Draft queued to resume.' });
                          });
                        }}>
                        {action === resumeKey ? <LoaderCircle size={16} className={styles.spinner} aria-hidden="true" /> : <FileCheck2 size={16} aria-hidden="true" />}
                        Resume draft
                      </button>
                    </section>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
