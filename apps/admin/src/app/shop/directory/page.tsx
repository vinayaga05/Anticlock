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
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from '../../service-directory/directory.module.css';
import { ShopGoogle, MerchantImage } from './ShopMedia';

export default function Page() {
  return (
    <AdminShell>
      <Suspense fallback={<p>Loading shops…</p>}>
        <Directory />
      </Suspense>
    </AdminShell>
  );
}
const keys = ['search', 'district', 'category', 'source', 'products'] as const;
const size = 25;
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
  return (
    <div className={styles.workspace}>
      <h1 className="page-title">Shop directory</h1>
      {!read ? (
        <p role="alert">You don’t have permission to view shops.</p>
      ) : (
        <>
          <p className="muted">
            Tamil Nadu · Unverified business listings. Merchant links open
            online stores. Branch stock is unknown.
          </p>
          <p className="muted">
            <a href="https://www.openstreetmap.org/copyright">
              © OpenStreetMap contributors
            </a>{' '}
            ·{' '}
            <a href="https://opendatacommons.org/licenses/odbl/1-0/">
              ODbL 1.0
            </a>{' '}
            ·{' '}
            <a href="/directory-data/tn-shops/records.jsonl">
              Download OpenStreetMap directory snapshot
            </a>{' '}
            · TringoBiz listings are labelled separately.
          </p>
          <div className={styles.summary}>
            {(
              [
                ['Visible listings', stats?.total],
                ['Districts represented', stats?.districts.length],
                ['Categories', stats?.categories.length],
                ['With online products', stats?.withProducts],
              ] as const
            ).map(([label, count]) => (
              <div className={'card ' + styles.stat} key={label}>
                <strong>{count?.toLocaleString('en-IN') ?? '—'}</strong>
                <span className="muted">{label}</span>
              </div>
            ))}
          </div>
          {options.isError && (
            <button
              className="btn secondary"
              onClick={() => void options.refetch()}
            >
              Retry filters
            </button>
          )}
          <form
            key={params.toString() + Boolean(stats)}
            onSubmit={submit}
            className="card"
          >
            <div className={styles.filters}>
              <label>
                Search
                <input
                  name="search"
                  type="search"
                  maxLength={120}
                  placeholder="Shop, locality or product"
                  defaultValue={params.get('search') ?? ''}
                />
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
            </div>
            <div className={styles.actions}>
              <button className="btn primary" type="submit">
                Apply filters
              </button>
              <Link className="btn secondary" href="/shop/directory">
                Clear filters
              </Link>
            </div>
          </form>
          <section className={'card ' + styles.results}>
            {result.isFetching && <p role="status">Loading shops…</p>}
            {result.isError && (
              <button
                className="btn secondary"
                onClick={() => void result.refetch()}
              >
                Retry shop directory
              </button>
            )}
            {data && !result.isError && (
              <>
                <div className={styles.toolbar}>
                  <h2>
                    {data.total.toLocaleString('en-IN')} matching listing
                    {data.total === 1 ? '' : 's'}
                  </h2>
                </div>
                {!data.entries.length ? (
                  <p>No matching shops on this page.</p>
                ) : (
                  <div className="table-wrap">
                    <table
                      aria-label="Shop directory"
                      className={'table ' + styles.table}
                    >
                      <thead>
                        <tr>
                          <th>Shop &amp; category</th>
                          <th>District &amp; address</th>
                          <th>Contact &amp; hours</th>
                          <th>Online products</th>
                          <th>Listing source</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.entries.map((s) => (
                          <tr key={s.id}>
                            <td>
                              {data.googleAvailable && (
                                <ShopGoogle id={s.id} name={s.name} />
                              )}
                              <strong>{s.name}</strong>
                              {[s.tamilName, s.details.englishName]
                                .filter((n) => n && n !== s.name)
                                .map((n) => (
                                  <div key={n} className={styles.sub}>
                                    {n}
                                  </div>
                                ))}
                              <div className={styles.sub}>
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
                                  </a>
                                </p>
                              )}
                            </td>
                            <td>
                              {s.district || s.city || '—'}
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
                              </a>
                            </td>
                            <td>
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
                            <td>
                              {s.merchantProducts.length ? (
                                <details>
                                  <summary>
                                    {s.merchantProducts.length} product link
                                    {s.merchantProducts.length === 1 ? '' : 's'}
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
                            <td>
                              <a
                                href={s.sourceUrl}
                                className={styles.name}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {s.sourceName}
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
                  {offset > 0 && (
                    <Link
                      href={page(Math.max(0, offset - size))}
                      className="btn secondary"
                    >
                      Previous
                    </Link>
                  )}
                  <span>
                    {data.entries.length ? offset + 1 : 0}–
                    {data.entries.length ? offset + data.entries.length : 0} of{' '}
                    {data.total}
                  </span>
                  {offset + size < data.total && (
                    <Link href={page(offset + size)} className="btn secondary">
                      Next
                    </Link>
                  )}
                </nav>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
