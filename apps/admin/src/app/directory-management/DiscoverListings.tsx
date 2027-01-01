'use client';

import type { FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { errorLabel, listingPath, managementKey, managementPath, type Kind, type ListingDraft } from './managementApi';
import styles from './management.module.css';

type OsmOptions = {
  districts: string[];
  shopCategories: { id: string; name: string }[];
  serviceCategories: { id: string; name: string }[];
};

type DiscoveryResponse = {
  source: 'OpenStreetMap';
  attribution: string;
  license: 'ODbL-1.0';
  limited: boolean;
  candidates: { record: ListingDraft; existingId?: string }[];
  skipped: number;
};

export function DiscoverListings({ kind, district, savedSources, onNew, onEdit, onClose }: {
  kind: Kind;
  district: string;
  savedSources: ReadonlyMap<string, string>;
  onNew: (draft: ListingDraft) => void;
  onEdit: (id: string) => void;
  onClose: () => void;
}) {
  const choices = useQuery({
    queryKey: [...managementKey, kind, 'osm-options'],
    queryFn: ({ signal }) => apiFetch<OsmOptions>(listingPath(kind) + '/osm-options', { signal }),
  });
  const results = useMutation({
    mutationFn: (input: { district: string; category: string; updatedSince?: string }) => apiFetch<DiscoveryResponse>(managementPath + '/osm', {
      method: 'POST',
      body: JSON.stringify({ kind, ...input }),
    }),
  });
  const districts = choices.data?.districts ?? [];
  const categories = kind === 'shop' ? choices.data?.shopCategories : choices.data?.serviceCategories;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const chosen = String(form.get('district') ?? '');
    const category = String(form.get('category') ?? '');
    const updatedSince = String(form.get('updatedSince') ?? '') || undefined;
    if (chosen && category) results.mutate({ district: chosen, category, updatedSince });
  }

  return (
    <section className={styles.taskPanel} aria-labelledby="discover-listings-title">
      <header className={styles.sectionHeader}>
        <div>
          <h2 id="discover-listings-title">Find new listings</h2>
          <p className="muted">Search OpenStreetMap in Puducherry, Karaikal, Mahe and Yanam. Review each result before adding it.</p>
        </div>
        <button type="button" className="btn secondary" disabled={results.isPending} aria-label="Close listing discovery" onClick={onClose}><Icon name="close" size={16} /></button>
      </header>
      {choices.isLoading && <p role="status">Loading search options…</p>}
      {choices.isError && <p className="notice error" role="alert">
        {errorLabel(choices.error)} <button type="button" className="btn secondary" onClick={() => void choices.refetch()}>Retry</button>
      </p>}
      {choices.data && <form onSubmit={submit}>
        <fieldset className={styles.taskFields} disabled={results.isPending} aria-label="Search scope">
          <div className={styles.formGrid}>
            <label>District
              <select name="district" aria-label="District" defaultValue={districts.includes(district) ? district : ''} required>
                <option value="">Choose a district</option>
                {districts.map(item => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>Category
              <select name="category" aria-label="Category" defaultValue="" required>
                <option value="">Choose a category</option>
                {categories?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label>Updated on or after
              <input type="date" name="updatedSince" />
            </label>
          </div>
          <div className={styles.buttons}>
            <button type="submit" className="btn" disabled={results.isPending}>
              <Icon name="search" size={16} /> {results.isPending ? 'Searching…' : 'Search OpenStreetMap'}
            </button>
          </div>
        </fieldset>
      </form>}
      {results.isError && <p className="notice error" role="alert">{errorLabel(results.error)}</p>}
      {results.data && (
        <div className={styles.taskResults}>
          <p role="status" className="muted">
            {results.data.candidates.length} {results.data.candidates.length === 1 ? 'candidate' : 'candidates'} ·{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">{results.data.attribution} · {results.data.license}</a>
          </p>
          {results.data.limited && <p className="notice">The source returned a capped result. Choose an update date or a narrower category to search for more.</p>}
          {results.data.skipped > 0 && <p className="muted">{results.data.skipped} source records lacked enough information to review.</p>}
          {results.data.candidates.length ? <div className="table-wrap">
            <table className="table" aria-label="OpenStreetMap candidates">
              <thead><tr><th>Business</th><th>Category</th><th>Source</th><th>Action</th></tr></thead>
              <tbody>{results.data.candidates.map(({ record, existingId }) => {
                const id = existingId ?? savedSources.get(record.sourceUrl);
                return <tr key={record.sourceKey ?? record.sourceUrl}>
                <td>{record.name}<div className="muted">{[record.address, record.district].filter(Boolean).join(' · ')}</div></td>
                <td>{record.category}</td>
                <td><a href={record.sourceUrl} target="_blank" rel="noreferrer">View on OpenStreetMap <Icon name="arrow-up-right" size={14} /></a></td>
                <td>
                  {id ? <button type="button" className="btn secondary" onClick={() => onEdit(id)}>View existing</button>
                    : <button type="button" className="btn secondary" onClick={() => onNew(record)}>Review listing</button>}
                </td>
              </tr>; })}</tbody>
            </table>
          </div> : <p className="notice">No named listings were found for this scope.</p>}
        </div>
      )}
    </section>
  );
}
