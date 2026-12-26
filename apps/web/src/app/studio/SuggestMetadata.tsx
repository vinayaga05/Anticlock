import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import {
  studioLabels,
  type StudioAsset,
  type StudioContent,
  type StudioPlan,
} from '@anticlock/contracts/social-studio';
import {
  applyStudioSuggestion,
  parseStudioSuggestion,
  studioSuggestionLimit,
  studioSuggestionLimits,
  studioSuggestionRequestSchema,
  suggestionFieldsFor,
  type StudioSuggestionCapability,
  type StudioSuggestionField,
  type StudioSuggestionRequest,
  type StudioSuggestionResponse,
  type StudioSuggestionTarget,
} from '@anticlock/contracts/social-studio-suggestions';
import { errorText, studioRequest } from './client';
import styles from './suggestions.module.css';

type Field = StudioSuggestionField;
type Language = StudioSuggestionRequest['language'];
type Proposal = { value: string; expiresAt: string; language: Language };
type Batch = {
  basis: string;
  target: string;
  proposals: Partial<Record<Field, Proposal>>;
};

const labels: Record<Field, string> = {
  title: 'Title',
  caption: 'Caption',
  description: 'Description',
  keywords: 'Keywords',
  hashtags: 'Hashtags',
};

function targetFor(plan?: StudioPlan): StudioSuggestionTarget {
  return plan ? { platform: plan.platform, format: plan.format } : { platform: 'shared' };
}

function draftBasis(content: StudioContent, assets: StudioAsset[]) {
  return JSON.stringify([content, assets.map((asset) => asset.id)]);
}

type Props = {
  base: string;
  active: boolean;
  content: StudioContent;
  assets: StudioAsset[];
  onApply: (content: StudioContent) => void;
};

export function SuggestMetadata({ base, active, content, assets, onApply }: Props) {
  const [capability, setCapability] = useState<StudioSuggestionCapability>();
  const [open, setOpen] = useState(false);
  const [language, setLanguage] = useState<Language>('en');
  const [destination, setDestination] = useState<StudioPlan['platform'] | 'shared'>('shared');
  const [excluded, setExcluded] = useState<Field[]>([]);
  const [details, setDetails] = useState('');
  const [tone, setTone] = useState('');
  const [market, setMarket] = useState('');
  const [transcript, setTranscript] = useState('');
  const [assetId, setAssetId] = useState('');
  const [approvedAssetId, setApprovedAssetId] = useState('');
  const [pending, setPending] = useState(false);
  const [batch, setBatch] = useState<Batch>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [, setExpiryTick] = useState(0);
  const currentRequest = useRef<symbol | null>(null);
  const path = base + '/suggestions';
  const plan = content.plans.find((candidate) => candidate.platform === destination);
  const target = targetFor(plan);
  const targetKey = JSON.stringify(target);
  const fields = suggestionFieldsFor(target);
  const chosenFields = fields.filter((field) => !excluded.includes(field));
  const basis = draftBasis(content, assets);
  const attachment = capability?.includesMedia ? assets.find((asset) => asset.id === assetId) : undefined;
  const approvedAttachment = attachment?.id === approvedAssetId ? attachment : undefined;
  const currentBasis = useRef({ basis, targetKey });
  currentBasis.current = { basis, targetKey };
  const batchMatches = batch?.basis === basis && batch.target === targetKey;
  const proposals = Object.entries(batch?.proposals ?? {}) as [Field, Proposal][];
  const expiresNext = Math.min(
    ...proposals.map(([, proposal]) => Date.parse(proposal.expiresAt)).filter((time) => time > Date.now())
  );
  const title = plan?.platform === 'youtube' ? plan.title ?? content.title : content.title;
  const text =
    plan?.platform === 'youtube'
      ? plan.text ?? content.description ?? content.text
      : (plan && 'text' in plan ? plan.text : undefined) ?? content.text;
  const hasInput = [title, text, details, transcript].some((value) => value.trim()) || !!approvedAttachment;

  useEffect(() => {
    if (!active) {
      setPending(false);
      return;
    }
    let mounted = true;
    void studioRequest<StudioSuggestionCapability>(path).then(
      (result) => {
        if (mounted) setCapability(result);
      },
      () => {
        if (mounted) setCapability(undefined);
      }
    );
    return () => {
      mounted = false;
      currentRequest.current = null;
    };
  }, [active, path]);

  useEffect(() => {
    if (!Number.isFinite(expiresNext)) return;
    const timeout = window.setTimeout(
      () => setExpiryTick((previous) => previous + 1),
      expiresNext - Date.now() + 5
    );
    return () => window.clearTimeout(timeout);
  }, [expiresNext]);

  async function generate(requested: Field[]) {
    if (!capability?.enabled || !hasInput || !requested.length || currentRequest.current) return;
    const request = Symbol();
    currentRequest.current = request;
    setPending(true);
    setError('');
    setNotice('');
    const input = studioSuggestionRequestSchema.safeParse({
      language,
      target,
      fields: requested,
      title,
      text,
      ...(details.trim() ? { details: details.trim() } : {}),
      ...(tone.trim() ? { tone: tone.trim() } : {}),
      ...(market.trim() ? { market: market.trim() } : {}),
      ...(transcript.trim() ? { transcript: transcript.trim() } : {}),
      ...(approvedAttachment ? { mediaId: approvedAttachment.id } : {}),
    });
    if (!input.success) {
      currentRequest.current = null;
      setPending(false);
      setError('Check the selected fields and optional context before generating.');
      return;
    }
    try {
      const result = await studioRequest<StudioSuggestionResponse>(path, 'POST', input.data);
      if (currentRequest.current !== request) return;
      if (basis !== currentBasis.current.basis || targetKey !== currentBasis.current.targetKey) {
        setNotice(
          'The draft changed while suggestions were loading. Generate again to use the latest version.'
        );
        return;
      }
      const proposals: Batch['proposals'] = {};
      for (const field of requested) {
        const value = result.suggestions[field];
        if (typeof value === 'string' && value.trim())
          proposals[field] = { value, expiresAt: result.expiresAt, language };
      }
      if (!Object.keys(proposals).length || !(Date.parse(result.expiresAt) > Date.now())) {
        setNotice('No current suggestions returned. Try again with more context.');
        return;
      }
      setBatch((previous) => ({
        basis,
        target: targetKey,
        proposals: {
          ...(previous?.basis === basis && previous.target === targetKey ? previous.proposals : {}),
          ...proposals,
        },
      }));
      const missing = requested.filter((field) => !proposals[field]);
      setNotice(
        missing.length
          ? 'Suggestions ready for review. Try again for ' +
              missing.map((field) => labels[field].toLowerCase()).join(', ') +
              '.'
          : 'Suggestions ready for review.'
      );
    } catch (cause) {
      if (currentRequest.current === request) setError(errorText(cause));
    } finally {
      if (currentRequest.current === request) {
        currentRequest.current = null;
        setPending(false);
      }
    }
  }

  function editProposal(field: Field, value: string | null) {
    setBatch((current) => {
      const proposal = current?.proposals[field];
      if (!current || !proposal) return current;
      const next = { ...current.proposals };
      if (value === null) delete next[field];
      else next[field] = { ...proposal, value };
      return { ...current, proposals: next };
    });
  }

  function apply(field: Field, proposal: Proposal) {
    if (!batch || !batchMatches || Date.parse(proposal.expiresAt) <= Date.now()) return;
    const next = applyStudioSuggestion(content, target, field, proposal.value);
    if (next === content) {
      setError('Edit this suggestion to fit the selected field before applying.');
      return;
    }
    const proposals = { ...batch.proposals };
    delete proposals[field];
    setBatch({ ...batch, basis: draftBasis(next, assets), proposals });
    onApply(next);
    setNotice(labels[field] + ' applied to this draft.');
    setError('');
  }

  if (!capability?.enabled) return null;

  return (
    <section className={`paper ${styles.panel}`} aria-labelledby="suggestions-heading">
      <h2 id="suggestions-heading">
        <Sparkles size={19} aria-hidden /> AI suggestions
      </h2>
      {!open ? (
        <>
          <p>Generate English or Tamil metadata from draft content you choose to share.</p>
          <button className="secondary" type="button" onClick={() => setOpen(true)}>
            Open AI suggestions
          </button>
        </>
      ) : (
        <>
          <p>
            Generate sends the current title and text, any context entered below, and an attachment only if
            you approve it. Review suggestions before applying them.
          </p>
          <fieldset disabled={pending} className={styles.options}>
            <div className="pair">
              <label>
                Language
                <select
                  value={language}
                  onChange={(event) => setLanguage(event.target.value === 'ta' ? 'ta' : 'en')}
                >
                  <option value="en">English</option>
                  <option value="ta" lang="ta">
                    தமிழ் · Tamil
                  </option>
                </select>
              </label>
              <label>
                Apply to
                <select
                  value={plan?.platform ?? 'shared'}
                  onChange={(event) => {
                    const next = content.plans.find((candidate) => candidate.platform === event.target.value);
                    setDestination(next?.platform ?? 'shared');
                    setExcluded([]);
                  }}
                >
                  <option value="shared">Shared content</option>
                  {content.plans
                    .filter((candidate) => suggestionFieldsFor(targetFor(candidate)).length > 0)
                    .map((candidate) => (
                      <option key={candidate.platform} value={candidate.platform}>
                        {studioLabels[candidate.platform]} · {candidate.format}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <fieldset className={styles.fields}>
              <legend>Fields to suggest</legend>
              {fields.map((field) => (
                <label className={styles.option} key={field}>
                  <input
                    type="checkbox"
                    checked={!excluded.includes(field)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setExcluded((previous) =>
                        checked ? previous.filter((value) => value !== field) : [...previous, field]
                      );
                    }}
                  />
                  {labels[field]}
                </label>
              ))}
            </fieldset>
            <details>
              <summary>
                Add context <span className="hint">Optional</span>
              </summary>
              <div className="pair">
                <label>
                  Tone
                  <input
                    value={tone}
                    onChange={(event) => setTone(event.target.value)}
                    maxLength={studioSuggestionLimits.tone}
                    placeholder="Friendly and informative"
                  />
                </label>
                <label>
                  Market
                  <input
                    value={market}
                    onChange={(event) => setMarket(event.target.value)}
                    maxLength={studioSuggestionLimits.market}
                    placeholder="Chennai, India"
                  />
                </label>
              </div>
              <label>
                Product or campaign details
                <textarea
                  rows={3}
                  value={details}
                  onChange={(event) => setDetails(event.target.value)}
                  maxLength={studioSuggestionLimits.details}
                />
              </label>
              <label>
                Transcript you provide
                <textarea
                  rows={3}
                  value={transcript}
                  onChange={(event) => setTranscript(event.target.value)}
                  maxLength={studioSuggestionLimits.transcript}
                />
              </label>
              <p>Include only context you want to share for this draft.</p>
            </details>
            {capability.includesMedia && assets.length > 0 && (
              <div className={styles.media}>
                <label>
                  Include an attachment <span className="hint">Optional</span>
                  <select
                    value={attachment?.id ?? ''}
                    onChange={(event) => {
                      setAssetId(event.target.value);
                      setApprovedAssetId('');
                    }}
                  >
                    <option value="">Text only</option>
                    {assets.map((asset, index) => (
                      <option key={asset.id} value={asset.id}>
                        {asset.mime === 'video/mp4' ? 'Video' : 'Photo'} {index + 1} · {asset.width} ×{' '}
                        {asset.height}
                      </option>
                    ))}
                  </select>
                </label>
                {attachment && (
                  <label className={styles.option}>
                    <input
                      type="checkbox"
                      checked={!!approvedAttachment}
                      onChange={(event) => setApprovedAssetId(event.target.checked ? attachment.id : '')}
                    />
                    I approve sending this attachment for AI suggestions.
                  </label>
                )}
              </div>
            )}
          </fieldset>
          {!hasInput && <p>Add draft text or optional context to generate suggestions.</p>}
          <div className={styles.controls}>
            <button
              className="secondary"
              type="button"
              disabled={pending || !hasInput || !chosenFields.length}
              onClick={() => void generate(chosenFields)}
            >
              {pending ? 'Generating…' : 'Generate suggestions'}
            </button>
            <button className="quiet" type="button" onClick={() => setOpen(false)} disabled={pending}>
              Close suggestions
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          <p role="status" aria-live="polite">
            {notice || (pending ? 'Generating suggestions…' : '')}
          </p>
          {proposals.length > 0 && !batchMatches && (
            <p>The draft or target changed. Generate again before applying these suggestions.</p>
          )}
          {proposals.map(([field, proposal]) => {
            const valid = !!parseStudioSuggestion(field, proposal.value, target);
            const expired = !(Date.parse(proposal.expiresAt) > Date.now());
            return (
              <article className={styles.proposal} key={field}>
                <label>
                  Suggested {labels[field].toLowerCase()}
                  <small>{proposal.language === 'ta' ? 'Generated in Tamil' : 'Generated in English'}</small>
                  <textarea
                    value={proposal.value}
                    rows={field === 'caption' || field === 'description' ? 4 : 2}
                    maxLength={studioSuggestionLimit(field, target)}
                    disabled={pending}
                    lang={proposal.language}
                    onChange={(event) => editProposal(field, event.target.value)}
                  />
                </label>
                {field === 'keywords' && <small>Separate keywords with commas.</small>}
                {field === 'hashtags' && <small>Separate hashtags with spaces.</small>}
                {expired ? (
                  <p>Suggestion expired. Regenerate to apply a current version.</p>
                ) : (
                  !valid && <p>Check the length and format for this field.</p>
                )}
                <div className={styles.controls}>
                  <button
                    className="primary"
                    type="button"
                    disabled={pending || !batchMatches || !valid || expired}
                    onClick={() => apply(field, proposal)}
                  >
                    Apply {labels[field].toLowerCase()}
                  </button>
                  <button
                    className="quiet"
                    type="button"
                    disabled={pending || !hasInput || batch?.target !== targetKey}
                    onClick={() => void generate([field])}
                    aria-label={'Regenerate ' + labels[field].toLowerCase()}
                  >
                    Regenerate
                  </button>
                  <button
                    className="quiet"
                    type="button"
                    onClick={() => editProposal(field, null)}
                    aria-label={'Discard ' + labels[field].toLowerCase()}
                  >
                    Discard
                  </button>
                </div>
              </article>
            );
          })}
        </>
      )}
    </section>
  );
}
