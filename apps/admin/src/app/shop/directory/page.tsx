'use client';

import { Suspense, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  shopMapsSearch,
  shopDirectoryPriceLabel,
  type ShopDirectoryPage,
  type ShopDirectoryOptions,
} from '@anticlock/contracts';
import { AdminShell } from '@/components/AdminShell';
import { Icon, type IconName } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from './directory.module.css';
import { ShopGoogle, MerchantImage } from './ShopMedia';

export default function Page() {
  return (
    <AdminShell breadcrumbs={[{ label: 'Shop directory' }]}>
      <Suspense fallback={<p className="placeholder" role="status">Loading shops…</p>}>
        <Directory />
      </Suspense>
    </AdminShell>
  );
}
const keys = ['search', 'district', 'category', 'source', 'products', 'google'] as const;
const size = 25;

const overviewMetrics = [
  { label: 'Visible listings', icon: 'shopping-bag', tone: 'blue' },
  { label: 'Districts represented', icon: 'map-pin', tone: 'teal' },
  { label: 'Categories', icon: 'layers', tone: 'violet' },
  { label: 'With online products', icon: 'globe', tone: 'amber' },
] as const satisfies ReadonlyArray<{ label: string; icon: IconName; tone: string }>;

function formatCount(value?: number) {
  return value?.toLocaleString('en-IN') ?? '—';
}

function DataSnapshots() {
  return (
    <details className={styles.snapshots}>
      <summary className="btn secondary">
        <Icon name="arrow-down" size={16} />
        Data snapshots
        <Icon name="chevron-down" size={14} />
      </summary>
      <div className={styles.snapshotMenu}>
        <a href="/directory-data/tn-shops/records.jsonl">
          <span>Download Tamil Nadu shop snapshot</span>
          <Icon name="arrow-down" size={16} />
        </a>
        <a href="/directory-data/py-shops/records.jsonl">
          <span>Download Puducherry shop snapshot</span>
          <Icon name="arrow-down" size={16} />
        </a>
      </div>
    </details>
  );
}

function Directory() {
  const router = useRouter();
  const params = useSearchParams();
  const { hasPermission } = useAuth();
  const read = hasPermission('catalog.read');
  const raw = Number(params.get('offset'));
  const offset =
    Number.isSafeInteger(raw) && raw >= 0 && raw <= 1000000 ? raw : 0;
  const query = new URLSearchParams({
    offset: String(offset),
    limit: String(size),
  });
  for (const k of keys) {
    const v = params.get(k);
    if (v) query.set(k, v);
  }
  const options = useQuery({
    queryKey: ['admin', 'shop-directory', 'options'],
    enabled: read,
    queryFn: ({ signal }) =>
      apiFetch<ShopDirectoryOptions>('/admin/shop/directory/options', {
        signal,
      }),
  });
  const result = useQuery({
    queryKey: ['admin', 'shop-directory', query.toString()],
    enabled: read,
    queryFn: ({ signal }) =>
      apiFetch<ShopDirectoryPage>('/admin/shop/directory?' + query, { signal }),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const k of keys) {
      const value = String(form.get(k) ?? '').trim();
      if (value) next.set(k, value);
    }
    router.push('/shop/directory?' + next);
  }
  function page(start: number) {
    const next = new URLSearchParams(params);
    next.set('offset', String(start));
    return '/shop/directory?' + next;
  }
  const data = result.data;
  const stats = options.data;
  const overviewValues = [
    stats?.total,
    stats?.districts.length,
    stats?.categories.length,
    stats?.withProducts,
  ];

  return (
    <div className={styles.workspace}>
      <header className={styles.heading}>
        <div>
          <h1 className="page-title">Shop directory</h1>
          <p>Unverified shop listings across Tamil Nadu and Puducherry.</p>
        </div>
        {read && (
          <div className={styles.headingActions}>
            <DataSnapshots />
            <Link href="/directory-management?kind=shop" className="btn secondary">Manage listings</Link>
          </div>
        )}
      </header>
      {!read ? (
        <p className="notice" role="alert">You don’t have permission to view shops.</p>
      ) : (
        <>
          <dl className={styles.summary} aria-label="Directory overview">
            {overviewMetrics.map(({ label, icon, tone }, index) => (
              <div className={styles.stat} key={label}>
                <dt>{label}</dt>
                <dd>{formatCount(overviewValues[index])}</dd>
                <span className={styles.statIcon} data-tone={tone} aria-hidden="true">
                  <Icon name={icon} size={18} />
                </span>
              </div>
            ))}
          </dl>
          <section className={styles.coverage} aria-labelledby="directory-coverage">
            <h2 id="directory-coverage">
              <Icon name="map-pin" size={16} />
              Google Maps coverage
            </h2>
            <dl>
              {([
                ['Eligible for lookup', stats?.googleEligible],
                ['Lookups completed', stats?.googleChecked],
                ['Confirmed branches', stats?.googleMatched],
                ['With photos', stats?.googlePhotos],
                ['With ratings', stats?.googleRated],
                ['With review counts', stats?.googleCounts],
              ] as const).map(([label, count]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{formatCount(count)}</dd>
                </div>
              ))}
            </dl>
          </section>
          <form
            key={params.toString() + Boolean(stats)}
            onSubmit={submit}
            className={styles.filterPanel}
            aria-labelledby="directory-filters"
          >
            <div className={styles.filterHeader}>
              <h2 id="directory-filters">
                <Icon name="settings" size={16} />
                Filter listings
              </h2>
              {options.isError && (
                <button
                  className="btn secondary"
                  type="button"
                  onClick={() => void options.refetch()}
                >
                  Retry filters
                </button>
              )}
            </div>
            <div className={styles.filters}>
              <label>
                Search
                <span className={styles.searchInput}>
                  <Icon name="search" size={17} />
                  <input
                    name="search"
                    type="search"
                    maxLength={120}
                    placeholder="Shop, locality or product"
                    defaultValue={params.get('search') ?? ''}
                  />
                </span>
              </label>
              {(
                [
                  ['district', 'District', stats?.districts],
                  ['category', 'Category', stats?.categories],
                  ['source', 'Listing source', stats?.sources],
                ] as const
              ).map(([key, label, values]) => (
                <label key={key}>
                  {label}
                  <select
                    aria-label={label}
                    name={key}
                    defaultValue={params.get(key) ?? ''}
                  >
                    <option value="">All</option>
                    {values?.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                Catalog
                <select
                  aria-label="Catalog"
                  name="products"
                  defaultValue={params.get('products') ?? ''}
                >
                  <option value="">All shops</option>
                  <option value="available">With online products</option>
                </select>
              </label>
              <label>
                Google details
                <select
                  aria-label="Google details"
                  name="google"
                  defaultValue={params.get('google') ?? ''}
                >
                  <option value="">All shops</option>
                  <option value="complete">Photo, rating and review count</option>
                  <option value="partial">Matched with missing fields</option>
                  <option value="missing-photo">Missing Google photo</option>
                  <option value="unmatched">No confirmed branch</option>
                  <option value="pending">Awaiting lookup</option>
                </select>
              </label>
            </div>
            <div className={styles.actions}>
              <Link className="btn secondary" href="/shop/directory">
                Clear filters
              </Link>
              <button className="btn primary" type="submit">
                Apply filters
              </button>
            </div>
          </form>
          <section className={styles.results} aria-label="Shop directory results">
            {result.isFetching && <p className={styles.state} role="status">Loading shops…</p>}
            {result.isError && (
              <div className={styles.state}>
                <p>Shop listings could not be loaded.</p>
                <button
                  className="btn secondary"
                  type="button"
                  onClick={() => void result.refetch()}
                >
                  Retry shop directory
                </button>
              </div>
            )}
            {data && !result.isError && (
              <>
                <div className={styles.toolbar}>
                  <h2>
                    {data.total.toLocaleString('en-IN')} matching listing
                    {data.total === 1 ? '' : 's'}
                  </h2>
                  <p>Online stores · Branch stock unknown</p>
                </div>
                {!data.entries.length ? (
                  <div className={styles.state}>
                    <span className={styles.emptyIcon}><Icon name="search" size={20} /></span>
                    <p>No matching shops on this page.</p>
                  </div>
                ) : (
                  <div className={styles.tableWrap} role="region" aria-label="Shop listings" tabIndex={0}>
                    <table
                      aria-label="Shop directory"
                      role="table"
                      className={'table ' + styles.table}
                    >
                      <thead role="rowgroup">
                        <tr role="row">
                          <th scope="col" role="columnheader">Shop &amp; category</th>
                          <th scope="col" role="columnheader">Saved Google details</th>
                          <th scope="col" role="columnheader">District &amp; address</th>
                          <th scope="col" role="columnheader">Contact &amp; hours</th>
                          <th scope="col" role="columnheader">Online products</th>
                          <th scope="col" role="columnheader">Listing source</th>
                        </tr>
                      </thead>
                      <tbody role="rowgroup">
                        {data.entries.map((s) => (
                          <tr key={s.id} role="row">
                            <td role="cell" className={styles.shop}>
                              <strong className={styles.shopName}>{s.name}</strong>
                              {[s.tamilName, s.details.englishName]
                                .filter((n) => n && n !== s.name)
                                .map((n) => (
                                  <div key={n} className={styles.sub}>
                                    {n}
                                  </div>
                                ))}
                              <div className={styles.category}>
                                {s.category.replace(/[-_]/g, ' ')}
                              </div>
                              {s.details.website && (
                                <p>
                                  <a
                                    className={styles.name}
                                    href={s.details.website}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    Shop website
                                    <Icon name="arrow-up-right" size={13} />
                                  </a>
                                </p>
                              )}
                            </td>
                            <td role="cell">
                              <span className={styles.mobileLabel} aria-hidden="true">Google details</span>
                              <ShopGoogle
                                id={s.id}
                                name={s.name}
                                listing={s}
                                lookupAvailable={!!data.googleAvailable}
                                showStatus
                              />
                            </td>
                            <td role="cell">
                              <span className={styles.mobileLabel} aria-hidden="true">District &amp; address</span>
                              <strong className={styles.district}>{s.district || s.city || '—'}</strong>
                              <div className={styles.sub}>
                                {s.address || s.details.locality || s.city}
                              </div>
                              <div className={styles.sub}>
                                {s.details.approximate ? 'Approx. ' : ''}
                                {s.latitude}, {s.longitude}
                              </div>
                              <a
                                href={shopMapsSearch(s)}
                                target="_blank"
                                rel="noreferrer"
                                className={styles.name}
                              >
                                Search Google Maps
                                <Icon name="arrow-up-right" size={13} />
                              </a>
                            </td>
                            <td role="cell">
                              <span className={styles.mobileLabel} aria-hidden="true">Contact &amp; hours</span>
                              {s.details.phone || '—'}
                              <div>{s.details.email}</div>
                              <div className={styles.sub}>
                                {s.details.openingHours ||
                                  s.hours.map((h) => (
                                    <div key={h.day}>
                                      {h.day === 'all' ? 'Daily' : h.day}{' '}
                                      {h.closed
                                        ? 'Closed'
                                        : h.opensAt + ' – ' + h.closesAt}
                                    </div>
                                  ))}
                              </div>
                            </td>
                            <td role="cell">
                              <span className={styles.mobileLabel} aria-hidden="true">Online products</span>
                              {s.merchantProducts.length ? (
                                <details className={styles.products}>
                                  <summary>
                                    {s.merchantProducts.length} product link
                                    {s.merchantProducts.length === 1 ? '' : 's'}
                                    <Icon name="chevron-down" size={14} />
                                  </summary>
                                  {s.merchantProducts.map((p) => (
                                    <p key={p.url}>
                                      <a
                                        className={styles.name}
                                        target="_blank"
                                        rel="noreferrer"
                                        href={p.url}
                                      >
                                        {p.imageUrl && (
                                          <MerchantImage src={p.imageUrl} />
                                        )}
                                        {p.name}
                                      </a>
                                      {p.price && (
                                        <span className={styles.sub}>
                                          {' '}
                                          · {shopDirectoryPriceLabel(p)}
                                        </span>
                                      )}
                                      {!p.price && p.unavailableOn && (
                                        <span className={styles.sub}>
                                          {' '}
                                          · Unavailable online ·{' '}
                                          {p.unavailableOn}
                                        </span>
                                      )}
                                    </p>
                                  ))}
                                  <div className={styles.sub}>
                                    Links checked{' '}
                                    {s.merchantProducts[0]?.checkedAt}
                                  </div>
                                </details>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td role="cell" className={styles.source}>
                              <span className={styles.mobileLabel} aria-hidden="true">Listing source</span>
                              <a
                                href={s.sourceUrl}
                                className={styles.name}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {s.sourceName}
                                <Icon name="arrow-up-right" size={13} />
                              </a>
                              <div className={styles.sub}>
                                Retrieved {s.retrievedAt.slice(0, 10)}
                              </div>
                              <div className={styles.sub}>{s.license}</div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <nav className={styles.pagination} aria-label="Shop pages">
                  <span>
                    {formatCount(data.entries.length ? offset + 1 : 0)}–
                    {formatCount(data.entries.length ? offset + data.entries.length : 0)} of{' '}
                    {formatCount(data.total)}
                  </span>
                  <div>
                    {offset > 0 && (
                      <Link
                        href={page(Math.max(0, offset - size))}
                        className="btn secondary"
                      >
                        <Icon name="arrow-left" size={15} />
                        Previous
                      </Link>
                    )}
                    {offset + size < data.total && (
                      <Link href={page(offset + size)} className="btn secondary">
                        Next
                        <Icon name="arrow-right" size={15} />
                      </Link>
                    )}
                  </div>
                </nav>
              </>
            )}
          </section>
          <footer className={styles.attribution}>
            <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
            <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>
            <span>TringoBiz listings are labelled separately.</span>
          </footer>
        </>
      )}
    </div>
  );
}
