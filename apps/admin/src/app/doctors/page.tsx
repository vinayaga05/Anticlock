'use client';

import { Suspense, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { AdminDoctorPage, AdminDoctorOptions } from '@anticlock/contracts';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from '@/components/DirectoryWorkspace.module.css';

const limit = 25;
const filterKeys = ['q', 'district', 'ward', 'source', 'visibility', 'location'] as const;
function href(params: URLSearchParams) {
  const query = params.toString();
  return '/doctors' + (query ? '?' + query : '');
}
export default function DoctorsPage() {
  return <AdminShell><Suspense fallback={<p role="status">Loading doctors…</p>}><Doctors /></Suspense></AdminShell>;
}
function Doctors() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('provider.read');
  const router = useRouter();
  const params = useSearchParams();
  const values = Object.fromEntries(filterKeys.map(key => [key, params.get(key) ?? '']));
  const rawOffset = Number(params.get('offset') ?? 0);
  const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 && rawOffset <= 1000000 ? rawOffset : 0;
  const query = new URLSearchParams({ ...values, offset: String(offset), limit: String(limit) });
  for (const key of filterKeys) if (!query.get(key)) query.delete(key);
  const options = useQuery({
    queryKey: ['admin', 'doctors', 'options'], enabled: canRead,
    queryFn: ({signal}) => apiFetch<AdminDoctorOptions>('/admin/doctors/options', {signal}),
  });
  const records = useQuery({
    queryKey: ['admin', 'doctors', query.toString()], enabled: canRead,
    queryFn: ({signal}) => apiFetch<AdminDoctorPage>('/admin/doctors?' + query, {signal}),
  });
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const key of filterKeys) {
      const value = String(data.get(key) ?? '').trim();
      if (value && value !== 'all') next.set(key, value);
    }
    router.push(href(next));
  }
  function page(next: number) {
    const target = new URLSearchParams(params);
    target.set('offset', String(next));
    return href(target);
  }
  const counts = options.data?.counts;
  return <div className={styles.workspace}>
    <header className={styles.heading}>
      <div><PageTitle icon="heart" tone="teal" title="Doctors" />
        <p className="muted">Fetched doctor records used in Needs → Health → Doctors.</p>
      </div>
      <Link className="btn secondary" href="/provider-discovery">Provider Discovery</Link>
    </header>
    {!canRead ? <p className="notice error" role="alert">You don’t have permission to view doctors.</p> : <>
      {options.data?.sources.includes('OpenStreetMap contributors') && (
        <p className="muted"><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors · ODbL 1.0</a></p>
      )}
      <p className="notice">Records are unverified. Registration districts may be historical. Confirm outpatient availability with the hospital.</p>
      <div className={styles.summary} aria-label="Doctor directory totals">
        {([
          ['Stored records', counts?.total], ['Shown in mobile directory', counts?.published],
          ['With GPS coordinates', counts?.located], ['With ward LGD code', counts?.wardCoded],
        ] as const).map(([label, count]) => <div className={'card ' + styles.stat} key={label}>
          <strong>{count == null ? '—' : count.toLocaleString('en-IN')}</strong><span className="muted">{label}</span>
        </div>)}
      </div>
      {options.isError && <p role="alert" className="notice error">Could not load directory totals and filter choices. <button className="btn secondary" onClick={() => void options.refetch()}>Retry summary</button></p>}
      <form key={filterKeys.map(key => values[key]).join('|')} className="card" onSubmit={apply} aria-label="Doctor filters">
        <div className={styles.filters}>
          <label>Search<input type="search" name="q" maxLength={150} defaultValue={values.q} placeholder="Doctor name or TNMC number" /></label>
          <label>District<select key={options.data ? 'districts' : 'loading-districts'} aria-label="District" name="district" defaultValue={values.district}><option value="">All districts</option>
            {values.district && !options.data?.districts.includes(values.district) && <option value={values.district}>{values.district}</option>}
            {options.data?.districts.map(value => <option key={value} value={value}>{value === 'Puducherry' ? 'Puducherry (Pondicherry)' : value}</option>)}
          </select></label>
          <label>Ward number or LGD code<input name="ward" maxLength={100} defaultValue={values.ward} placeholder="e.g. 138 or 2003" /></label>
          <label>Source<select key={options.data ? 'sources' : 'loading-sources'} aria-label="Source" name="source" defaultValue={values.source}><option value="">All sources</option>
            {values.source && !options.data?.sources.includes(values.source) && <option value={values.source}>{values.source}</option>}
            {options.data?.sources.map(value => <option key={value}>{value}</option>)}
          </select></label>
          <label>Location coverage<select aria-label="Location coverage" name="location" defaultValue={values.location || 'all'}>
            <option value="all">All records</option><option value="located">Has GPS coordinates</option>
            <option value="unlocated">Missing GPS coordinates</option><option value="ward-coded">Has ward LGD code</option>
          </select></label>
          <label>Mobile visibility<select aria-label="Mobile visibility" name="visibility" defaultValue={values.visibility || 'all'}>
            <option value="all">All stored records</option><option value="published">Shown in mobile directory</option><option value="withheld">Withheld from mobile</option>
          </select></label>
        </div>
        <div className={styles.actions}><button className="btn" type="submit">Apply filters</button><Link className="btn secondary" href="/doctors">Clear filters</Link></div>
      </form>
      <section className={'card ' + styles.results} aria-label="Doctor records">
        <div className={styles.toolbar}><h2>Doctor records</h2><span className="muted" role="status">
          {!records.isPending && !records.isError && records.data ? records.data.total.toLocaleString('en-IN') + ' matching records' : ''}
        </span></div>
        {records.isPending && <p role="status" className={styles.state}>Loading doctors…</p>}
        {records.isError && <div role="alert" className="notice error"><p>Could not load doctors. {records.error.message}</p>
          <button className="btn secondary" onClick={() => void records.refetch()}>Retry doctors</button></div>}
        {records.data && !records.isError && <>
          {records.data.data.length ? <div className="table-wrap"><table className={'table ' + styles.table} aria-label="Doctors">
            <thead><tr><th>Doctor</th><th>District &amp; ward</th><th>Practice address</th><th>Contact</th><th>Source</th></tr></thead>
            <tbody>{records.data.data.map(doctor => <tr key={doctor.id}>
              <td><Link className={styles.name} href={'/doctors/' + doctor.id + '?returnTo=' + encodeURIComponent(href(new URLSearchParams(params)))}>{doctor.name}</Link>
                <div className={styles.sub}>{doctor.registrationNumber ? (doctor.registrationCouncil ?? 'TNMC') + ' ' + doctor.registrationNumber : 'Registration number not recorded'}</div>
                <div className={styles.badges}><span className="badge" data-tone="warning">Unverified</span>
                  <span className="badge" data-tone={doctor.publishable ? undefined : 'danger'}>{doctor.publishable ? 'In mobile directory' : 'Withheld'}</span></div></td>
              <td>{doctor.district}<div className={styles.sub}>{[doctor.localBody, doctor.ward ? 'Ward ' + doctor.ward : null, doctor.wardCode ? 'LGD ' + doctor.wardCode : null].filter(Boolean).join(' · ') || 'Ward not recorded'}</div></td>
              <td>{doctor.address ?? 'Practice address not recorded'}<div className={styles.sub}>{doctor.latitude != null && doctor.longitude != null ? doctor.latitude + ', ' + doctor.longitude : 'GPS not recorded'}</div></td>
              <td>{doctor.phone ?? 'Phone not recorded'}<div className={styles.sub}>{doctor.email ?? 'Email not recorded'}</div></td>
              <td>{doctor.sourceName}<div className={styles.sub}>{doctor.subcategory ?? doctor.category}</div></td>
            </tr>)}</tbody></table></div> : <p className={styles.state}>No matching doctor records. Try another search or clear the filters.</p>}
          <nav className={styles.pagination} aria-label="Doctor pages">
            {offset > 0 && <Link className="btn secondary" href={page(Math.max(0, offset - limit))}>Previous</Link>}
            <span className="muted">{records.data.data.length ? (offset + 1).toLocaleString('en-IN') + '–' + (offset + records.data.data.length).toLocaleString('en-IN') : '0'} of {records.data.total.toLocaleString('en-IN')}</span>
            {records.data.nextOffset != null && <Link className="btn secondary" href={page(records.data.nextOffset)}>Next</Link>}
          </nav>
        </>}
      </section>
    </>}
  </div>;
}
