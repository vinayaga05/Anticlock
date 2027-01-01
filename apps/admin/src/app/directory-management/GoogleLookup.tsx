'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { managementPath, errorLabel, type Filters, type Kind, type Listing, type Options } from './managementApi';
import styles from './management.module.css';

const outcomes = {
  complete: 'All details saved',
  partial: 'Confirmed with missing details',
  unmatched: 'No confirmed branch',
  conflict: 'Saved branch preserved',
  unavailable: 'Google unavailable',
  skipped: 'No lookup needed',
} as const;

type Candidate = { id: string; name: string; district: string; category: string; visible: boolean };
type Result = {
  id: string;
  status: keyof typeof outcomes;
  photo: boolean;
  rating: boolean;
  reviewCount: boolean;
};
type LookupResponse = {
  available: boolean;
  candidates: Candidate[];
  results: Result[];
  processed: number;
  matched: number;
  complete: number;
  conflicts: number;
  unavailable: number;
  skipped: number;
  hasMore: boolean;
};
type LookupRequest = { preview: true; excludeIds?: string[] } | { preview: false; ids: string[] };
type LookupReport = LookupResponse & { interruption?: string; remaining?: string[] };
const batchSize = 4;

type Props = {
  kind: Kind;
  filters: Filters;
  options?: Options;
  listing?: Listing;
  onClose: () => void;
  onSaved: () => void;
};

function foundDetails(result: Result) {
  return [
    result.photo && 'Photo',
    result.rating && 'Rating',
    result.reviewCount && 'Review count',
  ].filter(Boolean).join(' · ') || '—';
}

export function GoogleLookup({ kind, filters, options, listing, onClose, onSaved }: Props) {
  const [district, setDistrict] = useState(listing?.district || filters.district);
  const [category, setCategory] = useState(listing ? '' : filters.category);
  const [visibility, setVisibility] = useState<Filters['visibility']>(
    (listing ? !listing.visible : filters.visibility === 'hidden') ? 'hidden' : 'visible',
  );
  const [recheckUnmatched, setRecheckUnmatched] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [deferred, setDeferred] = useState<string[]>([]);
  const [preview, setPreview] = useState<LookupResponse>();
  const [report, setReport] = useState<LookupReport>();
  const [progress, setProgress] = useState<{ completed: number; total: number }>();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const lookup = useMutation({
    mutationFn: async (request: LookupRequest): Promise<LookupReport> => {
      const send = (body: LookupRequest) => apiFetch<LookupResponse>(managementPath + '/google', {
        method: 'POST',
        body: JSON.stringify({
          kind,
          district: district || undefined,
          category: category || undefined,
          visibility,
          recheckUnmatched: recheckUnmatched || undefined,
          ...body,
        }),
      });
      if (request.preview) return send(request);
      const combined: LookupReport = {
        available: true, candidates: [], results: [], processed: 0, matched: 0,
        complete: 0, conflicts: 0, unavailable: 0, skipped: 0, hasMore: false,
      };
      const { ids } = request;
      setProgress({ completed: 0, total: ids.length });
      for (let offset = 0; offset < ids.length; offset += batchSize) {
        if (!mounted.current) break;
        const batch = ids.slice(offset, offset + batchSize);
        try {
          const current = await send({ preview: false, ids: batch });
          combined.candidates.push(...current.candidates);
          combined.results.push(...current.results);
          for (const key of ['processed', 'matched', 'complete', 'conflicts', 'unavailable', 'skipped'] as const) combined[key] += current[key];
          combined.hasMore = current.hasMore;
          if (mounted.current) setProgress({ completed: offset + batch.length, total: ids.length });
        } catch (error) {
          if (!offset) throw error;
          combined.interruption = errorLabel(error);
          combined.remaining = ids.slice(offset);
          break;
        }
      }
      return combined;
    },
    onSuccess: (response, request) => {
      if (request.preview) {
        setPreview(response);
        setSelection(response.candidates.map(item => item.id));
        setReport(undefined);
      } else {
        setReport(previous => {
          if (!previous?.remaining?.length || !request.ids.every(id => previous.remaining?.includes(id))) return response;
          return {
            ...response,
            candidates: [...previous.candidates, ...response.candidates],
            results: [...previous.results, ...response.results],
            processed: previous.processed + response.processed,
            matched: previous.matched + response.matched,
            complete: previous.complete + response.complete,
            conflicts: previous.conflicts + response.conflicts,
            unavailable: previous.unavailable + response.unavailable,
            skipped: previous.skipped + response.skipped,
          };
        });
        setSelection(response.remaining ?? []);
        const toDefer = response.results.filter(item => item.status === 'conflict' || item.status === 'unavailable');
        const received = new Set(response.results.map(item => item.id));
        setDeferred(ids => [...new Set([...ids.filter(id => !received.has(id)), ...toDefer.map(item => item.id)])]);
        onSaved();
      }
    },
    onSettled: () => setProgress(undefined),
  });
  const names = new Map([...(preview?.candidates ?? []), ...(report?.candidates ?? []), ...(listing ? [listing] : [])].map(item => [item.id, item.name]));

  function resetPreview() {
    lookup.reset();
    setPreview(undefined);
    setSelection([]);
    setReport(undefined);
    setDeferred([]);
  }

  function toggle(id: string) {
    setSelection(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!listing && !district) return;
    if (listing) lookup.mutate({ preview: false, ids: [listing.id] });
    else lookup.mutate({ preview: true, excludeIds: deferred.slice(-200) });
  }

  return (
    <section className={styles.taskPanel} aria-labelledby="google-lookup-title">
      <header className={styles.sectionHeader}>
        <div>
          <h2 id="google-lookup-title">Fetch Google details</h2>
          <p className="muted">{listing
            ? `Check ${listing.name} in ${listing.district} for a confirmed branch match.`
            : 'Choose a district and optionally a category. Preview up to 40 listings with missing details.'}</p>
          {(!listing || !listing.visible) && <p className="muted">Hidden listings stay hidden during lookup.</p>}
        </div>
        <button type="button" className="btn secondary" disabled={lookup.isPending} aria-label="Close Google lookup" onClick={onClose}><Icon name="close" size={16} /></button>
      </header>
      <form onSubmit={submit}>
        <fieldset disabled={lookup.isPending} className={styles.taskFields} aria-label="Google lookup scope">
          {!listing && <div className={styles.formGrid}>
            <label>District
              <select aria-label="District" value={district} required onChange={event => { setDistrict(event.target.value); resetPreview(); }}>
                <option value="">Choose a district</option>
                {options?.districts.map(item => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>Category
              <select aria-label="Category" value={category} onChange={event => { setCategory(event.target.value); resetPreview(); }}>
                <option value="">All categories</option>
                {options?.categories.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
            <label>Lookup visibility
              <select aria-label="Lookup visibility" value={visibility} onChange={event => {
                const value = event.target.value;
                setVisibility(value === 'hidden' || value === 'all' ? value : 'visible');
                resetPreview();
              }}>
                <option value="visible">Visible in app</option>
                <option value="hidden">Hidden</option>
                <option value="all">All listings</option>
              </select>
            </label>
          </div>}
          {kind === 'service' && <label className={styles.checkbox}>
            <input type="checkbox" checked={recheckUnmatched} onChange={event => { setRecheckUnmatched(event.target.checked); resetPreview(); }} />
            Retry an address search for previously unmatched listings
          </label>}
          <div className={styles.buttons}>
            <button type="submit" className={listing ? 'btn' : 'btn secondary'} disabled={lookup.isPending || (!listing && !district)}>
              <Icon name={listing ? 'refresh' : 'eye'} size={16} />
              {lookup.isPending ? 'Working…' : listing ? 'Fetch missing details' : report?.hasMore ? 'Preview next batch' : 'Preview batch'}
            </button>
            {!listing && deferred.length > 0 && <button type="button" className="btn secondary" onClick={() => {
              const retry = deferred.slice(0, batchSize);
              lookup.mutate({ preview: false, ids: retry });
            }}>Retry {Math.min(batchSize, deferred.length)} deferred {deferred.length === 1 ? 'listing' : 'listings'}</button>}
          </div>
        </fieldset>
      </form>
      {progress && <p className="notice" role="status">
        {progress.completed} of {progress.total} processed. Keep this page open during the lookup.
      </p>}
      {lookup.isError && <p className="notice error" role="alert">{errorLabel(lookup.error)}</p>}
      {(preview?.available === false || report?.available === false) && <p className="notice error" role="alert">Google lookup is disabled or unavailable.</p>}
      {preview?.available && !report && (preview.candidates.length ? (
        <div className={styles.taskResults}>
          <p className="muted">A confirmed match can add a photo, rating and review count.</p>
          <div className="table-wrap">
            <table className="table" aria-label="Google lookup preview">
              <thead><tr><th>
                <input type="checkbox" aria-label="Select all Google lookup candidates"
                  checked={selection.length === preview.candidates.length} disabled={lookup.isPending}
                  onChange={event => setSelection(event.target.checked ? preview.candidates.map(item => item.id) : [])} />
              </th><th>Listing</th><th>Category</th></tr></thead>
              <tbody>{preview.candidates.map(item => <tr key={item.id}>
                <td><input type="checkbox" aria-label={`Select ${item.name}`} checked={selection.includes(item.id)} disabled={lookup.isPending} onChange={() => toggle(item.id)} /></td>
                <td>{item.name} <div className="muted">{item.district}
                  {visibility === 'all' && (item.visible ? ' · Visible' : ' · Hidden')}
                </div></td>
                <td>{item.category}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <button type="button" className="btn" disabled={lookup.isPending || !selection.length} onClick={() => lookup.mutate({ preview: false, ids: selection })}>
            <Icon name="refresh" size={16} /> Fetch details for {selection.length} {selection.length === 1 ? 'listing' : 'listings'}
          </button>
        </div>
      ) : <p className="notice" role="status">There are no eligible listings in this scope.</p>)}
      {report?.available && <div className={styles.taskResults}>
        {report.interruption && <p className="notice error" role="alert">{report.interruption} Completed results were saved.</p>}
        {!!report.remaining?.length && <button className="btn secondary" type="button" disabled={lookup.isPending}
          onClick={() => lookup.mutate({ preview: false, ids: report.remaining! })}>
          Retry {report.remaining.length} remaining {report.remaining.length === 1 ? 'listing' : 'listings'}
        </button>}
        <p className="notice" role="status">
          {report.processed} checked · {report.matched} confirmed · {report.complete} complete
          {report.conflicts ? ` · ${report.conflicts} saved matches preserved` : ''}
          {report.unavailable ? ` · ${report.unavailable} unavailable` : ''}
          {report.skipped ? ` · ${report.skipped} skipped` : ''}
        </p>
        {report.results.length > 0 && <div className="table-wrap">
          <table className="table" aria-label="Google lookup results">
            <thead><tr><th>Listing</th><th>Outcome</th><th>Google details available</th></tr></thead>
            <tbody>{report.results.map(item => <tr key={item.id}>
              <td>{names.get(item.id) || item.id}</td>
              <td>{outcomes[item.status]}</td>
              <td>{foundDetails(item)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {!listing && report.hasMore && <p className="muted">Preview the next batch to continue.</p>}
      </div>}
    </section>
  );
}
