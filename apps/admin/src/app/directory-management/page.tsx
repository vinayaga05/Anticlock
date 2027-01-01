'use client';

import { Suspense, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AdminShell } from '@/components/AdminShell';
import { Icon } from '@/components/Icon';
import { PageTitle } from '@/components/PageTitle';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { DiscoverListings } from './DiscoverListings';
import { GoogleLookup } from './GoogleLookup';
import { ImportData } from './ImportData';
import { ListingEditor } from './ListingEditor';
import {
  directoryOptions,
  errorLabel,
  listingPath,
  listPath,
  managementKey,
  type Filters,
  type Kind,
  type Listing,
  type ListingDraft,
  type ListingPage,
} from './managementApi';
import styles from './management.module.css';

const emptyFilters: Filters = { q: '', district: '', category: '', visibility: 'all' };
const perPage = 25;
const kinds = [{ id: 'shop', label: 'Shops', icon: 'store' }, { id: 'service', label: 'Service providers', icon: 'users' }] as const;

type Panel = { type: 'google'; listing?: Listing } | { type: 'import' | 'discover' };
type Editor = { type: 'new'; draft?: ListingDraft } | { type: 'edit'; id: string };

function webLink(value?: string | null) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function hasLookupLocation({ district, latitude, longitude }: Listing) {
  return Boolean(district?.trim()) && latitude != null && longitude != null
    && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180
    && (latitude !== 0 || longitude !== 0);
}

function GoogleDetails({ listing }: { listing: Listing }) {
  const data = listing.googleDetails;
  if (!data) return <span className="muted">{listing.googleMatched ? 'Confirmed branch' : listing.googleChecked
    ? 'No confirmed branch'
    : hasLookupLocation(listing) ? 'Awaiting lookup' : 'Location needed for lookup'}</span>;
  const photo = webLink(data.photo?.src);
  const maps = webLink(data.googleMapsUri ?? data.photo?.googleMapsUri);
  const rating = data.rating == null ? null : `${data.rating.toFixed(1)} ★`;
  const reviews = data.userRatingCount == null ? null
    : `${data.userRatingCount.toLocaleString('en-IN')} ${data.userRatingCount === 1 ? 'review' : 'reviews'}`;
  return (
    <div className={styles.googleDetails}>
      {photo && <img src={photo} alt={`${listing.name} on Google Maps`} width={56} height={50} loading="lazy"
        referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
      <div>
        {(rating || reviews) && <strong>{[rating, reviews].filter(Boolean).join(' · ')}</strong>}
        <div className={styles.sub}>
          {maps ? <a href={maps} target="_blank" rel="noreferrer">Google Maps</a> : 'Google Maps'}
          {data.photo?.authorAttributions.map((author, index) => {
            const href = webLink(author.uri);
            return <span key={index}> · Photo by {href
              ? <a href={href} target="_blank" rel="noreferrer">{author.displayName || 'Contributor'}</a>
              : author.displayName || 'Contributor'}</span>;
          })}
        </div>
      </div>
    </div>
  );
}

function Workspace({ kind, canWrite }: { kind: Kind; canWrite: boolean }) {
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [offset, setOffset] = useState(0);
  const [panel, setPanel] = useState<Panel>();
  const [editor, setEditor] = useState<Editor>();
  const [saved, setSaved] = useState('');
  const [savedSources, setSavedSources] = useState(() => new Map<string, string>());
  const panelRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const options = useQuery({
    queryKey: [...managementKey, kind, 'options'],
    queryFn: ({ signal }) => directoryOptions(kind, signal),
  });
  const listings = useQuery({
    queryKey: [...managementKey, kind, 'list', filters, offset],
    queryFn: ({ signal }) => apiFetch<ListingPage>(listPath(kind, filters, perPage, offset), { signal, cache: 'no-store' }),
  });
  const id = editor?.type === 'edit' ? editor.id : undefined;
  const listing = useQuery({
    queryKey: [...managementKey, kind, 'listing', id],
    queryFn: ({ signal }) => apiFetch<Listing>(listingPath(kind, id), { signal, cache: 'no-store' }),
    enabled: !!id,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const read = (key: string) => String(form.get(key) ?? '').trim();
    const visibility = read('visibility');
    setFilters({
      q: read('q'),
      district: read('district'),
      category: read('category'),
      visibility: visibility === 'visible' || visibility === 'hidden' ? visibility : 'all',
    });
    setOffset(0);
    setPanel(undefined);
  }

  function clear() {
    setFilters(emptyFilters);
    setOffset(0);
    setPanel(undefined);
  }

  function showPanel(next: Panel) {
    setPanel(next);
    requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({ block: 'nearest' });
      panelRef.current?.focus({ preventScroll: true });
    });
  }

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: [...managementKey, kind] });
    void queryClient.invalidateQueries({ queryKey: ['admin', kind === 'shop' ? 'shop-directory' : 'service-directory'] });
  }

  function savedRecord(record: Listing) {
    setSaved(`${record.name} saved · ${record.visible ? 'Visible in app' : 'Hidden from app'}`);
    setSavedSources(sources => new Map(sources).set(record.sourceUrl, record.id));
    setEditor(undefined);
    refresh();
  }

  const count = listings.data?.total ?? 0;
  const rows = listings.data?.entries ?? [];
  const readyEditor = editor?.type === 'new' || (editor?.type === 'edit' && listing.isSuccess && !listing.isFetching);

  return (
    <>
      {canWrite ? <div className={styles.managementActions} aria-label="Listing management actions">
        <button type="button" className="btn" onClick={() => setEditor({ type: 'new' })}><Icon name="plus" size={16} /> Add listing</button>
        <button type="button" className="btn secondary" onClick={() => showPanel({ type: 'discover' })}><Icon name="search" size={16} /> Find new listings</button>
        <button type="button" className="btn secondary" onClick={() => showPanel({ type: 'import' })}><Icon name="arrow-up" size={16} /> Import listings</button>
        <button type="button" className="btn secondary" onClick={() => showPanel({ type: 'google' })}><Icon name="refresh" size={16} /> Fetch Google details</button>
      </div> : <p className="notice">You have read-only access to this directory.</p>}
      {saved && <p className="notice success" role="status">{saved}</p>}
      <form className={styles.filterPanel} key={JSON.stringify(filters)} onSubmit={apply} aria-labelledby="listing-filters">
        <div className={styles.sectionHeader}>
          <h2 id="listing-filters"><Icon name="filter" size={16} /> Filter listings</h2>
          {options.isError && <button type="button" className="btn secondary" onClick={() => void options.refetch()}>Retry filter options</button>}
        </div>
        <div className={styles.filters}>
          <label>Search<input type="search" name="q" placeholder="Business name or address" defaultValue={filters.q} maxLength={120} /></label>
          <label>District
            <select name="district" aria-label="District" defaultValue={filters.district}>
              <option value="">All districts</option>
              {options.data?.districts.map(district => <option key={district}>{district}</option>)}
            </select>
          </label>
          <label>Category
            <select name="category" aria-label="Category" defaultValue={filters.category}>
              <option value="">All categories</option>
              {options.data?.categories.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label>Visibility
            <select name="visibility" aria-label="Visibility" defaultValue={filters.visibility}>
              <option value="all">All listings</option>
              <option value="visible">Visible in app</option>
              <option value="hidden">Hidden</option>
            </select>
          </label>
        </div>
        <div className={styles.buttons}>
          <button className="btn secondary" type="submit">Apply filters</button>
          <button className={styles.inlineButton} type="button" onClick={event => { event.currentTarget.form?.reset(); clear(); }}>Clear filters</button>
        </div>
      </form>
      {canWrite && panel && <div ref={panelRef} tabIndex={-1} className={styles.panelTarget}>
        {panel.type === 'google' && <GoogleLookup key={panel.listing?.id ?? 'batch'} kind={kind} filters={filters}
          options={options.data} listing={panel.listing} onSaved={refresh} onClose={() => setPanel(undefined)} />}
        {panel.type === 'import' && <ImportData kind={kind} onSaved={refresh} onClose={() => setPanel(undefined)} />}
        {panel.type === 'discover' && <DiscoverListings kind={kind} district={filters.district} savedSources={savedSources}
          onNew={draft => setEditor({ type: 'new', draft })}
          onEdit={id => setEditor({ type: 'edit', id })}
          onClose={() => setPanel(undefined)} />}
      </div>}
      {editor?.type === 'edit' && listing.isFetching && <p className="notice" role="status">Loading listing…</p>}
      {editor?.type === 'edit' && listing.isError && <p className="notice error" role="alert">
        {errorLabel(listing.error)} <button className="btn secondary" type="button" onClick={() => void listing.refetch()}>Retry listing</button>
      </p>}
      <section className={styles.results} aria-labelledby="directory-listings">
        <header className={styles.sectionHeader}>
          <h2 id="directory-listings">{listings.data ? `${count.toLocaleString('en-IN')} ${count === 1 ? 'listing' : 'listings'}` : 'Listings'}</h2>
          {listings.isFetching && <span className="muted" role="status">Loading listings…</span>}
        </header>
        {listings.isError && <p className="notice error" role="alert">
          {errorLabel(listings.error)} <button className="btn secondary" type="button" onClick={() => void listings.refetch()}>Retry listings</button>
        </p>}
        {listings.data && !rows.length && <p className={styles.empty}>No listings match the selected filters.</p>}
        {!!rows.length && <div className="table-wrap">
          <table className="table" aria-label="Directory management listings">
            <thead><tr><th>Business</th><th>Location</th><th>Google details</th><th>Visibility</th><th>Actions</th></tr></thead>
            <tbody>{rows.map(record => <tr key={record.id}>
              <td><strong>{record.name}</strong><div className={styles.sub}>{record.category}</div></td>
              <td>{record.district || '—'}<div className={styles.sub}>{record.locality || record.city}</div></td>
              <td><GoogleDetails listing={record} /></td>
              <td><span className="badge" data-tone={record.visible ? 'success' : undefined}>{record.visible ? 'Visible' : 'Hidden'}</span></td>
              <td><div className={styles.rowActions}>
                <button type="button" className="btn secondary" aria-label={`${canWrite ? 'Edit' : 'View'} ${record.name}`} onClick={() => setEditor({ type: 'edit', id: record.id })}>
                  <Icon name={canWrite ? 'edit' : 'eye'} size={14} /> {canWrite ? 'Edit' : 'View'}
                </button>
                {canWrite && hasLookupLocation(record) && !(
                  record.googleDetails?.photo && record.googleDetails.rating != null && record.googleDetails.userRatingCount != null
                ) && <button type="button" className="btn secondary" aria-label={`Fetch Google details for ${record.name}`} onClick={() => showPanel({ type: 'google', listing: record })}>
                  <Icon name="refresh" size={14} /> Fetch Google
                </button>}
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}
        {count > perPage && <nav className={styles.pagination} aria-label="Listings pagination">
          <span>{offset + 1}–{Math.min(count, offset + perPage)} of {count.toLocaleString('en-IN')}</span>
          <button className="btn secondary" type="button" disabled={offset === 0 || listings.isFetching} onClick={() => setOffset(current => Math.max(0, current - perPage))}>Previous</button>
          <button className="btn secondary" type="button" disabled={offset + perPage >= count || listings.isFetching} onClick={() => setOffset(current => current + perPage)}>Next</button>
        </nav>}
      </section>
      {readyEditor && <ListingEditor key={listing.data?.version ?? 'new'} kind={kind}
        record={editor.type === 'edit' ? listing.data : undefined}
        draft={editor.type === 'new' ? editor.draft : undefined}
        district={filters.district} options={options.data} canWrite={canWrite}
        onClose={() => setEditor(undefined)}
        onSaved={savedRecord}
        onReload={() => void listing.refetch()}
      />}
    </>
  );
}

function DirectoryManagement() {
  const params = useSearchParams();
  const { hasPermission } = useAuth();
  const shopRead = hasPermission('catalog.read');
  const serviceRead = hasPermission('provider.read');
  const requested = params.get('kind');
  const kind: Kind = serviceRead && (requested === 'service' || !shopRead) ? 'service' : 'shop';
  const canWrite = hasPermission(kind === 'shop' ? 'catalog.write' : 'provider.verify');

  return (
    <div className={styles.workspace}>
      <header className="page-header"><PageTitle title="Directory management" icon="layers" /></header>
      {shopRead || serviceRead ? <>
        <nav className={styles.directoryTabs} aria-label="Directory type">
          {kinds.filter(item => item.id === 'shop' ? shopRead : serviceRead).map(item =>
            <Link key={item.id} href={`/directory-management?kind=${item.id}`} aria-current={item.id === kind ? 'page' : undefined}>
              <Icon name={item.icon} size={17} /> {item.label}
            </Link>,
          )}
        </nav>
        <Workspace key={kind} kind={kind} canWrite={canWrite} />
      </> : <p className="notice error" role="alert">You don’t have access to directory records.</p>}
    </div>
  );
}

export default function DirectoryManagementPage() {
  return (
    <AdminShell breadcrumbs={[{ label: 'Directory management' }]}>
      <Suspense fallback={<p role="status">Loading directory management…</p>}>
        <DirectoryManagement />
      </Suspense>
    </AdminShell>
  );
}
