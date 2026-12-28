import { Clock3, Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  approvalSchema,
  publishingPreview,
  studioLabels,
  type StudioApproval,
  type StudioBusiness,
  type StudioConnection,
  type StudioDraft,
} from '@anticlock/contracts/social-studio';
import { errorText, studioRequest } from './client';
import { PlatformIcon } from './Platform';
import styles from './publishing.module.css';

type ReviewProps = {
  business: StudioBusiness;
  draft: StudioDraft;
  targets: StudioConnection[];
  busy: boolean;
  setBusy: (value: boolean) => void;
  onClose: () => void;
  onPublished: () => void;
};

function localInstants(value: string) {
  if (!value) return [];
  // Reject daylight-saving gaps and offer both offsets for a repeated time.
  const local = new Date(value + 'Z').getTime();
  if (!Number.isFinite(local)) return [];
  const day = 86_400_000;
  const offsets = new Set([-day, 0, day].map((offset) => new Date(local + offset).getTimezoneOffset()));
  return [...offsets]
    .map((offset) => ({ offset, date: new Date(local + offset * 60_000) }))
    .filter(({ offset, date }) => date.getTimezoneOffset() === offset)
    .map(({ date }) => date)
    .sort((a, b) => a.getTime() - b.getTime());
}

export function PublishReview({
  business,
  draft,
  targets,
  busy,
  setBusy,
  onClose,
  onPublished,
}: ReviewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef<{ key: string; approval: StudioApproval } | null>(null);
  const [mode, setMode] = useState<'now' | 'schedule'>('now');
  const [date, setDate] = useState('');
  const [occurrence, setOccurrence] = useState('');
  const [scheduleConsent, setScheduleConsent] = useState(false);
  const [youtubeConsent, setYouTubeConsent] = useState(false);
  const [failure, setFailure] = useState('');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const formatTime = (time: Date) =>
    new Intl.DateTimeFormat(undefined, {
      timeZone: zone,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'shortOffset',
    }).format(time);
  const options = localInstants(date);
  const time =
    options.length === 1 ? options[0] : options.find((candidate) => candidate.toISOString() === occurrence);
  const validTime = time !== undefined && time.getTime() > Date.now();
  const youtube = targets.some((account) => account.provider === 'youtube');
  const destinations = targets.map((account) => ({
    account,
    preview: publishingPreview(draft, account.provider),
  }));
  const allowed =
    destinations.length > 0 &&
    destinations.every(({ preview }) => preview && !preview.issues.length) &&
    (mode === 'now' || (validTime && scheduleConsent)) &&
    (!youtube || youtubeConsent);
  const api = 'businesses/' + business.id;
  const media = '/api/studio/' + api + '/assets/';
  const label =
    mode === 'schedule'
      ? youtube
        ? 'Schedule upload'
        : 'Schedule posts'
      : youtube
      ? 'Upload & publish now'
      : 'Publish now';

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    heading.current?.focus({ preventScroll: true });
    if (modal) modal.scrollTop = 0;
    return () => modal?.close();
  }, []);

  async function approve() {
    if (!allowed || busy) return;
    const content = {
      draftId: draft.id,
      version: draft.version,
      targets: targets.map(({ id, externalId, name, provider }) => ({
        id,
        externalId,
        name,
        provider,
      })),
      zone,
      scheduledAt: mode === 'schedule' && time ? time.toISOString() : null,
      scheduleConsent: mode === 'schedule' && scheduleConsent,
      youtubeConsent: youtube && youtubeConsent,
      confirmed: true as const,
    };
    const key = JSON.stringify(content);
    if (request.current?.key !== key) {
      const validated = approvalSchema.safeParse({
        ...content,
        id: crypto.randomUUID(),
      });
      if (!validated.success) {
        setFailure('Review the account selection and scheduled time.');
        return;
      }
      request.current = { key, approval: validated.data };
    }
    setBusy(true);
    setFailure('');
    try {
      await studioRequest<{ id: string }>(api + '/publications', 'POST', request.current.approval);
      onPublished();
    } catch (cause) {
      setFailure(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="review-heading"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void approve();
        }}
      >
        <h2 ref={heading} tabIndex={-1} id="review-heading">
          Review post
        </h2>
        <p>
          {business.name} · Draft version {draft.version}
        </p>
        <fieldset disabled={busy}>
          {destinations.map(({ account, preview }) => (
            <article key={account.id} className={styles.preview}>
              <div className="identity">
                <PlatformIcon platform={account.provider} />
                <div>
                  <h3>{account.name}</h3>
                  <small>
                    {studioLabels[account.provider]} · Account {account.externalId}
                  </small>
                </div>
              </div>
              {preview ? (
                <>
                  <p>
                    {preview.plan.format} · {preview.visibility}
                  </p>
                  {preview.title && <strong>{preview.title}</strong>}
                  {preview.text && <p className="post-text">{preview.text}</p>}
                  {preview.plan.platform === 'youtube' && (
                    <dl className={styles.metadata}>
                      <div>
                        <dt>Audience</dt>
                        <dd>{preview.plan.madeForKids ? 'Made for kids' : 'Not made for kids'}</dd>
                      </div>
                      <div>
                        <dt>Category ID</dt>
                        <dd>{preview.plan.category}</dd>
                      </div>
                      {!!preview.tags.length && (
                        <div>
                          <dt>Tags</dt>
                          <dd>{preview.tags.join(', ')}</dd>
                        </div>
                      )}
                    </dl>
                  )}
                  {preview.plan.platform === 'instagram' && preview.plan.format === 'Reel' && (
                    <p>
                      Cover frame{' '}
                      {preview.plan.coverMs === undefined
                        ? 'selected by Instagram'
                        : preview.plan.coverMs / 1000 + ' s'}
                    </p>
                  )}
                </>
              ) : (
                <p>Choose a format for this account.</p>
              )}
            </article>
          ))}
          {draft.assets.length > 0 && (
            <section className={styles.reviewMedia} aria-labelledby="review-media">
              <h3 id="review-media">Media</h3>
              <div className="gallery">
                {draft.assets.map((asset, index) =>
                  asset.mime === 'video/mp4' ? (
                    <video
                      key={asset.id}
                      src={media + asset.id}
                      preload="metadata"
                      controls
                      playsInline
                      aria-label={'Video ' + (index + 1)}
                    />
                  ) : (
                    <img
                      key={asset.id}
                      src={media + asset.id}
                      alt={'Photo ' + (index + 1) + ' in this publication'}
                    />
                  )
                )}
              </div>
            </section>
          )}
          <fieldset className={styles.timing}>
            <legend>Publish time</legend>
            <div className={styles.controls}>
              <label className={styles.option}>
                <input
                  type="radio"
                  name="timing"
                  checked={mode === 'now'}
                  onChange={() => {
                    setMode('now');
                    setScheduleConsent(false);
                  }}
                />
                Publish now
              </label>
              <label className={styles.option}>
                <input
                  type="radio"
                  name="timing"
                  checked={mode === 'schedule'}
                  onChange={() => setMode('schedule')}
                />
                Schedule
              </label>
            </div>
            {mode === 'schedule' && (
              <>
                <label>
                  Date and time · {zone}
                  <input
                    type="datetime-local"
                    required
                    value={date}
                    onChange={(event) => {
                      setDate(event.target.value);
                      setOccurrence('');
                      setScheduleConsent(false);
                    }}
                  />
                </label>
                {options.length > 1 && (
                  <label>
                    This local time occurs twice. Choose the offset.
                    <select
                      value={occurrence}
                      required
                      onChange={(event) => {
                        setOccurrence(event.target.value);
                        setScheduleConsent(false);
                      }}
                    >
                      <option value="">Choose a time</option>
                      {options.map((candidate) => (
                        <option key={candidate.toISOString()} value={candidate.toISOString()}>
                          {formatTime(candidate)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {time ? (
                  <p>{validTime ? formatTime(time) + ' · ' + zone : 'Choose a time in the future.'}</p>
                ) : date && options.length === 0 ? (
                  <p>This local time does not occur. Choose another time.</p>
                ) : null}
                <label className={styles.option}>
                  <input
                    type="checkbox"
                    checked={scheduleConsent}
                    disabled={!validTime}
                    onChange={(event) => setScheduleConsent(event.target.checked)}
                  />
                  Publish this version to the selected accounts at this time.
                </label>
              </>
            )}
          </fieldset>
          {youtube && (
            <div className={styles.notice}>
              <p>
                By clicking upload, you certify that the content you are uploading complies with the{' '}
                <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
                  YouTube Terms of Service
                </a>{' '}
                (including the YouTube Community Guidelines). Please be sure not to violate others’ copyright
                or privacy rights.
              </p>
              <label className={styles.option}>
                <input
                  type="checkbox"
                  checked={youtubeConsent}
                  onChange={(event) => setYouTubeConsent(event.target.checked)}
                />
                I authorize this YouTube upload and confirm the audience and visibility shown above.
              </label>
            </div>
          )}
        </fieldset>
        {failure && <p role="alert">{failure}</p>}
        <div className={styles.footer}>
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>
            Back
          </button>
          <button type="submit" className="primary" disabled={!allowed || busy}>
            {mode === 'schedule' ? <Clock3 size={16} aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
            {busy ? 'Saving approval…' : label}
          </button>
        </div>
      </form>
    </dialog>
  );
}
