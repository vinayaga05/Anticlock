import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CloudUpload, Ellipsis, Eye, FilePenLine, FileVideo, ImagePlus, Link2, Monitor, RotateCcw, Save, Send, X } from 'lucide-react';
import {
  appendStudioHashtags,
  effectiveStudioKeywords,
  initialStudioPlan,
  publishingPreview,
  studioFormats,
  studioImageBytes,
  studioLabels,
  studioMaxAssets,
  studioPlatforms,
  studioPlanSchema,
  studioPreview,
  studioVideoBytes,
  type StudioAsset,
  type StudioAccounts,
  type StudioBusiness,
  type StudioConnection,
  type StudioContent,
  type StudioDraft,
  type StudioPlan,
} from '@anticlock/contracts/social-studio';
import { errorText, studioRequest, StudioError } from './client';
import { PlatformIcon } from './Platform';
import { PublishReview } from './PublishReview';
import { BrowserHandoff } from './BrowserHandoff';
import { MetadataListField } from './MetadataListField';
import { SuggestMetadata } from './SuggestMetadata';
import styles from './publishing.module.css';

type Props = {
  business: StudioBusiness;
  initial?: StudioDraft;
  onSave: (draft: StudioDraft) => void;
  onPublished: () => void;
  onManageAccounts: () => void;
  active?: boolean;
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
};

export function Composer({
  business,
  initial,
  onSave,
  onPublished,
  onManageAccounts,
  active = true,
  dirty,
  setDirty,
  busy,
  setBusy,
}: Props) {
  const [content, setContent] = useState<StudioContent>(
    initial?.content ?? { title: '', text: '', plans: [] }
  );
  const [assets, setAssets] = useState(initial?.assets ?? []);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [accounts, setAccounts] = useState<StudioAccounts>();
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountsError, setAccountsError] = useState('');
  const [browserHandoff, setBrowserHandoff] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<{
    draft: StudioDraft;
    targets: StudioConnection[];
  }>();
  const [square, setSquare] = useState<{
    original: string;
    copy: StudioAsset;
  }>();
  const id = useRef(initial?.id);
  const removedPlans = useRef(new Map<StudioPlan['platform'], StudioPlan>());
  const upload = useRef<HTMLInputElement>(null);
  const base = 'businesses/' + business.id;
  const media = '/api/studio/' + base + '/assets/';
  const canSave = !!(
    content.title.trim() ||
    content.text.trim() ||
    content.description?.trim() ||
    assets.length
  );
  const draft = {
    id: initial?.id ?? '',
    version: initial?.version ?? 0,
    updatedAt: '',
    content,
    assets,
  };
  const destinations = (accounts?.accounts ?? []).filter((account) =>
    content.plans.some((plan) => plan.platform === account.provider),
  ).map((account) => {
    const preview = publishingPreview(draft, account.provider);
    const issue =
      account.status === 'needs_reconnect'
        ? 'Reconnect in Accounts.'
        : account.status === 'paused'
        ? 'This connection is paused.'
        : account.publishIssue ?? (!preview ? 'Choose a format for this platform above.' : null);
    return { account, preview, issue, problems: preview?.issues ?? [] };
  });
  const chosen = destinations.filter(({ account }) => selected.includes(account.id));
  const canReview =
    !busy &&
    !accountsLoading &&
    !accountsError &&
    !conflict &&
    chosen.length > 0 &&
    chosen.every(({ preview, issue, problems }) => preview && !issue && !problems.length);
  const loadAccounts = useCallback(
    async (signal?: AbortSignal) => {
      setAccountsLoading(true);
      setAccountsError('');
      try {
        const result = await studioRequest<StudioAccounts>(base + '/accounts');
        if (signal?.aborted) return;
        setAccounts(result);
        setSelected((previous) =>
          previous.filter((id) => result.accounts.some((account) => account.id === id))
        );
      } catch (cause) {
        if (!signal?.aborted) setAccountsError(errorText(cause));
      } finally {
        if (!signal?.aborted) setAccountsLoading(false);
      }
    },
    [base]
  );
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void loadAccounts(controller.signal);
    return () => controller.abort();
  }, [active, loadAccounts]);
  function change(patch: Partial<StudioContent>) {
    setDirty(true);
    setStatus('');
    setError('');
    setContent((current) => ({ ...current, ...patch }));
  }
  async function addFiles(files: File[]) {
    if (!files.length || busy) return;
    setError('');
    if (assets.length + files.length > studioMaxAssets) return setError('Choose up to ten files.');
    setBusy(true);
    const added = [...assets];
    try {
      for (const [index, file] of files.entries()) {
        if (
          !['image/jpeg', 'image/png', 'video/mp4'].includes(file.type) ||
          file.size > (file.type === 'video/mp4' ? studioVideoBytes : studioImageBytes)
        ) {
          setError('Choose a JPEG or PNG up to 5 MB, or an H.264 MP4 up to 32 MB.');
          break;
        }
        setStatus('Uploading ' + (index + 1) + ' of ' + files.length + '…');
        const asset = await studioRequest<StudioAsset>(base + '/assets', 'POST', file);
        if (added.some((a) => a.id === asset.id)) {
          setError('This file is already attached.');
          continue;
        }
        added.push(asset);
        setAssets([...added]);
        setDirty(true);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStatus('');
      setBusy(false);
    }
  }
  async function save(copy = false) {
    setBusy(true);
    setStatus('Saving…');
    setError('');
    try {
      if (!id.current || copy) id.current = crypto.randomUUID();
      const result = await studioRequest<StudioDraft>(base + '/drafts/' + id.current, 'PUT', {
        content,
        assetIds: assets.map((asset) => asset.id),
        version: copy ? 0 : initial?.version ?? 0,
      });
      onSave(result);
      setDirty(false);
      setConflict(false);
      setStatus('Draft saved');
      return result;
    } catch (e) {
      setError(errorText(e));
      setStatus('');
      setConflict(e instanceof StudioError && e.code === 'draft_changed');
    } finally {
      setBusy(false);
    }
  }
  async function openReview() {
    if (!canReview) return;
    const saved = dirty || !initial ? await save() : initial;
    if (saved)
      setReview({
        draft: saved,
        targets: chosen.map(({ account }) => account),
      });
  }

  async function prepareSquare(asset: StudioAsset) {
    setBusy(true);
    setError('');
    setStatus('Preparing square JPEG…');
    try {
      const copy = await studioRequest<StudioAsset>(base + '/assets/' + asset.id + '/square', 'POST');
      setSquare({ original: asset.id, copy });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setStatus('');
      setBusy(false);
    }
  }
  return (
    <>
      <div className="columns">
        <fieldset disabled={busy} className="editor">
          <section className="paper">
            <h2><FilePenLine size={19} aria-hidden="true" /> Content</h2>
            <label>
              Title <span className="hint">Optional</span>
              <input
                value={content.title}
                maxLength={250}
                placeholder="Give this draft a title"
                onChange={(e) => change({ title: e.target.value })}
              />
            </label>
            <label>
              Post text
              <textarea
                rows={5}
                value={content.text}
                maxLength={10000}
                placeholder="What would you like to share?"
                onChange={(e) => change({ text: e.target.value })}
              />
            </label>
            <details>
              <summary>Shared metadata</summary>
              <label>
                YouTube description{' '}
                <span className="hint">
                  {content.description === undefined ? 'Uses post text' : 'Optional'}
                </span>
                <textarea
                  rows={3}
                  maxLength={10000}
                  value={content.description ?? content.text}
                  onChange={(event) => change({ description: event.target.value })}
                />
              </label>
              {content.description !== undefined && (
                <button type="button" className="quiet" onClick={() => change({ description: undefined })}>
                  <RotateCcw size={14} /> Use post text
                </button>
              )}
              <MetadataListField
                kind="keywords"
                value={content.keywords ?? []}
                onChange={(keywords) => change({ keywords })}
              />
              <MetadataListField
                kind="hashtags"
                value={content.hashtags ?? []}
                onChange={(hashtags) => change({ hashtags })}
              />
            </details>
            <input
              ref={upload}
              type="file"
              hidden
              multiple
              accept="image/jpeg,image/png,video/mp4"
              aria-label="Upload media"
              onChange={(e) => {
                void addFiles(Array.from(e.target.files ?? []));
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="drop"
              disabled={assets.length >= studioMaxAssets}
              onClick={() => upload.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void addFiles(Array.from(e.dataTransfer.files));
              }}
            >
              <CloudUpload size={25} />
              <span>
                <strong>Add media</strong>
                <small>JPEG or PNG up to 5 MB · H.264 MP4 up to 32 MB</small>
              </span>
            </button>
            {!!assets.length && (
              <div className="attachments">
                {assets.map((asset, i) => (
                  <div key={asset.id} className={styles.attachment}>
                    {asset.durationMs ? (
                      <FileVideo size={22} />
                    ) : (
                      <ImageAsset src={media + asset.id} index={i} />
                    )}
                    <span>
                      {asset.width} × {asset.height} ·{' '}
                      {asset.durationMs
                        ? Math.ceil(asset.durationMs / 1000) + 's'
                        : asset.mime.split('/')[1].toUpperCase()}
                    </span>
                    <button
                      className="quiet"
                      aria-label={'Remove media ' + (i + 1)}
                      onClick={() => {
                        setAssets(assets.filter((item) => item.id !== asset.id));
                        if (square?.original === asset.id) setSquare(undefined);
                        change({});
                      }}
                    >
                      <X size={16} />
                    </button>
                    {asset.mime !== 'video/mp4' &&
                      content.plans.some((plan) => plan.platform === 'instagram') &&
                      (asset.mime !== 'image/jpeg' ||
                        asset.width !== asset.height ||
                        asset.width < 320 ||
                        asset.width > 1440) && (
                        <button
                          className={`quiet ${styles.squareAction}`}
                          onClick={() => void prepareSquare(asset)}
                          aria-label={'Prepare square JPEG for photo ' + (i + 1)}
                        >
                          Prepare square JPEG
                        </button>
                      )}
                  </div>
                ))}
              </div>
            )}
            {square && (
              <div className={styles.rendition}>
                <img src={media + square.copy.id} alt="Preview of square JPEG copy" />
                <div>
                  <strong>Square JPEG copy</strong>
                  <p>
                    Padded to 1080 × 1080. Using this copy replaces the selected photo for all destinations.
                  </p>
                  <div className={styles.controls}>
                    <button
                      className="secondary"
                      onClick={() => {
                        if (
                          assets.some((asset) => asset.id === square.copy.id && asset.id !== square.original)
                        ) {
                          setError('This copy is already attached.');
                          return;
                        }
                        setAssets(
                          assets.map((asset) => (asset.id === square.original ? square.copy : asset))
                        );
                        setSquare(undefined);
                        change({});
                      }}
                    >
                      Use square copy
                    </button>
                    <button className="quiet" onClick={() => setSquare(undefined)}>
                      Keep original
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
          <section className="paper">
            <h2><Monitor size={19} aria-hidden="true" /> Platforms</h2>
            <div className="choices">
              {studioPlatforms.map((platform) => {
                const selected = content.plans.find((plan) => plan.platform === platform);
                return (
                  <button
                    key={platform}
                    aria-pressed={!!selected}
                    onClick={() => {
                      if (selected) {
                        removedPlans.current.set(platform, selected);
                        setSelected((previous) => previous.filter((id) =>
                          !accounts?.accounts.some((account) => account.id === id && account.provider === platform)
                        ));
                      }
                      change({
                        plans: selected
                          ? content.plans.filter((p) => p.platform !== platform)
                          : [
                              ...content.plans,
                              removedPlans.current.get(platform) ?? initialStudioPlan(platform),
                            ],
                      });
                    }}
                  >
                    <PlatformIcon platform={platform} />
                    {studioLabels[platform]}
                    {selected && <Check size={14} />}
                  </button>
                );
              })}
            </div>
            {content.plans.map((plan, index) => (
              <Overrides
                key={plan.platform}
                plan={plan}
                content={content}
                update={(next) =>
                  change({
                    plans: content.plans.map((old, i) => (i === index ? next : old)),
                  })
                }
              />
            ))}
          </section>
          <SuggestMetadata base={base} active={active} content={content} assets={assets} onApply={change} />
          <section className="paper" aria-labelledby="destination-heading">
            <h2 id="destination-heading"><Send size={19} aria-hidden="true" /> Post to</h2>
            {accountsLoading ? (
              <p role="status">Loading connected accounts…</p>
            ) : accountsError ? (
              <>
                <p role="alert">{accountsError}</p>
                <button className="quiet" onClick={() => void loadAccounts()}>
                  Refresh accounts
                </button>
              </>
            ) : !accounts?.accounts.length ? (
              <button type="button" className="quiet" onClick={onManageAccounts}>
                <Link2 size={16} aria-hidden="true" /> Connect accounts
              </button>
            ) : !content.plans.length ? (
              <p>Select a platform first.</p>
            ) : !destinations.length ? (
              <button type="button" className="quiet" onClick={onManageAccounts}>
                <Link2 size={16} aria-hidden="true" /> Connect an account
              </button>
            ) : (
              <>
                {destinations.map(({ account, issue, preview, problems }) => {
                  const checked = selected.includes(account.id);
                  return (
                    <div key={account.id} className={styles.destination}>
                      <label className={styles.option}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!checked && Boolean(issue || chosen.length >= 20)}
                          onChange={(event) => {
                            const enabled = event.target.checked;
                            setSelected((previous) =>
                              enabled ? [...previous, account.id] : previous.filter((id) => id !== account.id)
                            );
                          }}
                        />
                        <PlatformIcon platform={account.provider} />
                        <span>
                          <strong>{account.name}</strong>
                          <small>
                            {studioLabels[account.provider]}
                            {preview && ' · ' + preview.plan.format}
                          </small>
                        </span>
                      </label>
                      {issue && <p>{issue}</p>}
                      {checked && problems.length > 0 && (
                        <ul className="issues">
                          {problems.map((message) => (
                            <li key={message}>{message}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </section>
        </fieldset>
        <section aria-label="Post previews" className="previews">
          <h2>
            <Eye size={18} /> Preview <span className="label">Draft only</span>
          </h2>
          {content.plans.length ? (
            content.plans.map((plan) => (
              <Preview
                key={plan.platform}
                plan={plan}
                business={business}
                content={content}
                assets={assets}
                media={media}
              />
            ))
          ) : (
            <Preview business={business} content={content} assets={assets} media={media} />
          )}
        </section>
      </div>
      <div className={`actions ${styles.actions}`}>
        <div className="shell">
          <div>
            {error ? (
              <p role="alert">{error}</p>
            ) : (
              <p role="status">
                {status ||
                  (dirty
                    ? 'Unsaved changes'
                    : initial
                    ? 'Saved · Version ' + initial.version
                    : '')}
              </p>
            )}
          </div>
          <div className={styles.controls}>
            <details className="studio-more">
              <summary className="secondary" aria-label="More publishing options" title="More publishing options">
                <Ellipsis size={20} aria-hidden="true" />
              </summary>
              <div className="studio-more-panel">
                <button type="button" className="quiet" disabled={busy} onClick={(event) => {
                  event.currentTarget.closest('details')?.removeAttribute('open');
                  setBrowserHandoff(true);
                }}>
                  <Monitor size={16} aria-hidden="true" /> Publish with browser
                </button>
              </div>
            </details>
            {conflict ? (
              <button className="secondary" disabled={busy || !canSave} onClick={() => void save(true)}>
                Save a copy
              </button>
            ) : (
              <button
                className={chosen.length ? 'secondary' : 'primary'}
                disabled={!canSave || !dirty || busy}
                onClick={() => void save()}
              >
                <Save size={17} /> Save draft
              </button>
            )}
            {chosen.length > 0 && (
              <button className="primary" disabled={!canReview} onClick={() => void openReview()}>
                <Send size={17} aria-hidden="true" /> Review &amp; publish
              </button>
            )}
          </div>
        </div>
      </div>
      {review && (
        <PublishReview
          business={business}
          draft={review.draft}
          targets={review.targets}
          busy={busy}
          setBusy={setBusy}
          onClose={() => setReview(undefined)}
          onPublished={() => {
            setReview(undefined);
            setSelected([]);
            onPublished();
          }}
        />
      )}
      {browserHandoff && <BrowserHandoff business={business.id} content={content} assets={assets} media={media}
        saveDraft={() => dirty || !initial ? save() : Promise.resolve(initial)} onClose={() => setBrowserHandoff(false)} />}
    </>
  );
}

function Overrides({
  plan,
  content,
  update,
}: {
  plan: StudioPlan;
  content: StudioContent;
  update: (next: StudioPlan) => void;
}) {
  const formats = studioFormats[plan.platform];
  function field(key: 'title' | 'text', label: string, override?: string) {
    const props = {
      value:
        override ??
        (key === 'text' && plan.platform === 'youtube' ? content.description ?? content.text : content[key]),
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) =>
        update(studioPlanSchema.parse({ ...plan, [key]: e.target.value })),
    };
    return (
      <div className="override">
        <label>
          {label} {override === undefined && <span className="hint">Shared</span>}
          {key === 'title' ? (
            <input {...props} maxLength={250} />
          ) : (
            <textarea {...props} maxLength={10000} rows={3} />
          )}
        </label>
        {override !== undefined && (
          <button
            className="quiet"
            onClick={() => update(studioPlanSchema.parse({ ...plan, [key]: undefined }))}
          >
            <RotateCcw size={14} /> Reset to shared
          </button>
        )}
      </div>
    );
  }
  return (
    <details open={plan.platform === 'youtube' || undefined}>
      <summary>
        {studioLabels[plan.platform]} · {plan.format}
      </summary>
      {formats.length > 1 && (
        <label>
          Format
          <select
            value={plan.format}
            onChange={(e) => update(studioPlanSchema.parse({ ...plan, format: e.target.value }))}
          >
            {formats.map((format) => (
              <option key={format}>{format}</option>
            ))}
          </select>
        </label>
      )}
      {plan.platform === 'youtube' && field('title', 'Video title', plan.title)}
      {plan.platform === 'instagram' && plan.format === 'Reel' && (
        <label>
          Cover time (seconds) <span className="hint">Optional</span>
          <input
            type="number"
            min={0}
            max={3600}
            step={0.001}
            value={plan.coverMs === undefined ? '' : plan.coverMs / 1000}
            onChange={(event) => {
              const seconds = event.target.valueAsNumber;
              if (!event.target.value) update({ ...plan, coverMs: undefined });
              else if (seconds >= 0 && seconds <= 3600)
                update({ ...plan, coverMs: Math.round(seconds * 1000) });
            }}
          />
        </label>
      )}
      {plan.platform !== 'snapchat' &&
        field(
          'text',
          plan.platform === 'youtube' ? 'Description' : plan.platform === 'x' ? 'Post text' : 'Caption',
          plan.text
        )}
      {plan.platform !== 'snapchat' && (
        <MetadataListField
          kind="hashtags"
          value={plan.hashtags ?? content.hashtags ?? []}
          inherited={plan.hashtags === undefined}
          onChange={(hashtags) => update({ ...plan, hashtags })}
          onReset={() => update({ ...plan, hashtags: undefined })}
        />
      )}
      {plan.platform === 'youtube' && (
        <>
          <div className="pair">
            <label>
              Tags{' '}
              {!plan.tags.trim() && plan.useSharedKeywords !== false && (
                <span className="hint">Shared keywords</span>
              )}
              <input
                value={
                  plan.tags.trim() || plan.useSharedKeywords === false
                    ? plan.tags
                    : effectiveStudioKeywords(content, plan).join(', ')
                }
                maxLength={500}
                onChange={(e) => update({ ...plan, tags: e.target.value, useSharedKeywords: false })}
              />
            </label>
            <label>
              Category ID
              <input
                value={plan.category}
                inputMode="numeric"
                maxLength={80}
                onChange={(e) => update({ ...plan, category: e.target.value })}
              />
            </label>
          </div>
          {(plan.tags.trim() || plan.useSharedKeywords === false) && (
            <button
              type="button"
              className="quiet"
              onClick={() => update({ ...plan, tags: '', useSharedKeywords: true })}
            >
              <RotateCcw size={14} /> Reset tags to shared keywords
            </button>
          )}
          <div className="pair">
            <label>
              Visibility
              <select
                value={plan.visibility}
                onChange={(e) =>
                  update(
                    studioPlanSchema.parse({
                      ...plan,
                      visibility: e.target.value,
                    })
                  )
                }
              >
                <option value="private">Private</option>
                <option value="unlisted">Unlisted</option>
                <option value="public">Public</option>
              </select>
            </label>
            <label>
              Made for kids?
              <select
                value={plan.madeForKids === null ? '' : String(plan.madeForKids)}
                onChange={(e) =>
                  update({
                    ...plan,
                    madeForKids: e.target.value ? e.target.value === 'true' : null,
                  })
                }
              >
                <option value="">Select</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            </label>
          </div>
        </>
      )}
    </details>
  );
}

type PreviewProps = {
  plan?: StudioPlan;
  business: StudioBusiness;
  content: StudioContent;
  assets: StudioAsset[];
  media: string;
};
function Preview({ plan, business, content, assets, media }: PreviewProps) {
  const { title, text, issues } = plan
    ? studioPreview(content, plan, assets)
    : {
        title: content.title,
        text: appendStudioHashtags(content.text || content.description || '', content.hashtags ?? []),
        issues: [],
      };
  const reelVideo = useRef<HTMLVideoElement>(null);
  const cover = plan?.platform === 'instagram' && plan.format === 'Reel' ? plan.coverMs : undefined;
  useEffect(() => {
    const video = reelVideo.current;
    if (video && cover !== undefined && video.readyState >= 1 && cover / 1000 < video.duration) {
      video.currentTime = cover / 1000;
    }
  }, [cover]);
  return (
    <article className="paper preview">
      <div className="identity">
        {plan ? (
          <PlatformIcon platform={plan.platform} />
        ) : (
          <span className="initial">{business.name.slice(0, 1)}</span>
        )}
        <div>
          <strong>{business.name}</strong>
          <small>{plan ? studioLabels[plan.platform] + ' · ' + plan.format : 'Shared content'}</small>
        </div>
      </div>
      {title && <h3>{title}</h3>}
      {text && <div className="post-text">{text}</div>}
      {assets.length ? (
        <div className="gallery">
          {assets.map((a, i) =>
            a.durationMs ? (
              <video
                key={a.id}
                ref={assets.length === 1 ? reelVideo : undefined}
                src={media + a.id}
                preload="metadata"
                controls
                playsInline
                aria-label={'Video ' + (i + 1)}
                onLoadedMetadata={(event) => {
                  if (
                    assets.length === 1 &&
                    cover !== undefined &&
                    cover / 1000 < event.currentTarget.duration
                  ) {
                    event.currentTarget.currentTime = cover / 1000;
                  }
                }}
              />
            ) : (
              <ImageAsset key={a.id} src={media + a.id} index={i} />
            )
          )}
        </div>
      ) : (
        !title &&
        !text && (
          <div className="placeholder">
            <ImagePlus size={29} />
            <p>Add text or media to see your preview.</p>
          </div>
        )
      )}
      {plan?.platform === 'youtube' && (
        <p>
          {[
            plan.visibility,
            plan.madeForKids === null
              ? 'Audience unset'
              : plan.madeForKids
              ? 'Made for kids'
              : 'Not made for kids',
            plan.category,
            effectiveStudioKeywords(content, plan).join(', '),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {issues.length > 0 && (
        <ul className="issues">
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
    </article>
  );
}

function ImageAsset({ src, index }: { src: string; index: number }) {
  // Private originals require the member's cookie, so bypass the public Next image optimizer.
  return <img src={src} alt={'Draft image ' + (index + 1)} loading="lazy" />;
}
