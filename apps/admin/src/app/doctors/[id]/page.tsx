'use client';

import { type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { AdminDoctor } from '@anticlock/contracts';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from '@/components/DirectoryWorkspace.module.css';

function safeUrl(value: string | null) {
  try {
    const url = new URL(value ?? '');
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function SourceLink({ value, label }: { value: string | null; label?: string }) {
  const url = safeUrl(value);
  return url ? <a href={url} target="_blank" rel="noopener noreferrer">{label ?? value}</a> : <>{value ?? 'Not recorded'}</>;
}
function Fields({ title, values }: { title: string; values: [string, ReactNode][] }) {
  return <section className={'card ' + styles.section}><h2>{title}</h2><dl className={styles.fields}>
    {values.map(([label, value]) => <div key={label} style={{display: 'contents'}}><dt>{label}</dt><dd>{value ?? 'Not recorded'}</dd></div>)}
  </dl></section>;
}
const date = (value: string | null) => value ? new Date(value).toLocaleString('en-IN') : null;

export default function DoctorPage() {
  return <AdminShell><Doctor /></AdminShell>;
}
function Doctor() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const target = params.get('returnTo') ?? '';
  const back = target === '/doctors' || target.startsWith('/doctors?') ? target : '/doctors';
  const { hasPermission } = useAuth();
  const read = hasPermission('provider.read');
  const record = useQuery({
    queryKey: ['admin', 'doctors', 'detail', id], enabled: read,
    queryFn: ({signal}) => apiFetch<AdminDoctor>('/admin/doctors/' + encodeURIComponent(id), {signal}),
  });
  const doctor = record.data;
  return <div className={styles.workspace}>
    <Link href={back} className="btn secondary">Back to doctors</Link>
    {!read ? <p role="alert" className="notice error">You don’t have permission to view doctors.</p> :
    record.isPending ? <p role="status">Loading doctor…</p> :
    record.isError ? <div role="alert" className="notice error">
      <p>{record.error instanceof ApiClientError && record.error.status === 404 ? 'Doctor record not found.' : 'Could not load doctor. ' + record.error.message}</p>
      <button className="btn secondary" onClick={() => void record.refetch()}>Retry doctor</button>
    </div> : doctor ? <>
      <header className={styles.heading} style={{marginTop: 24}}>
        <div><PageTitle icon="heart" tone="teal" title={doctor.name} />
          <div className={styles.badges}><span className="badge" data-tone="warning">Unverified</span>
            <span className="badge">{doctor.publishable ? 'In mobile directory' : 'Withheld from mobile'}</span></div></div>
      </header>
      <p className="notice">{doctor.sourceName === 'Tamil Nadu Government Gazette'
        ? 'Historical registration record. The registered-address district does not establish a current clinic location.'
        : doctor.sourceName.startsWith('Published hospital clinical affiliation')
          ? 'Published hospital affiliation. Confirm the current department and outpatient availability with the hospital before visiting.'
          : 'Imported practice details have not been verified by Knock.'}</p>
      <div className={styles.sections}>
        <Fields title="Doctor & registration" values={[
          ['Name', doctor.name], ['Registration number', doctor.registrationNumber], ['Council', doctor.registrationCouncil],
          ['Category', doctor.category], ['Qualification / specialty', doctor.subcategory],
        ]} />
        <Fields title="Practice & location" values={[
          ['Address', doctor.address], ['District', doctor.district], ['District code', doctor.districtCode],
          ['Local body', doctor.localBody], ['Locality', doctor.searchArea], ['Ward', doctor.ward], ['Ward LGD code', doctor.wardCode],
          ['Latitude', doctor.latitude], ['Longitude', doctor.longitude], ['Location evidence', doctor.locationEvidence],
          ['Map', doctor.latitude != null && doctor.longitude != null ? <SourceLink value={'https://www.openstreetmap.org/?mlat=' + doctor.latitude + '&mlon=' + doctor.longitude + '#map=17/' + doctor.latitude + '/' + doctor.longitude} label="Open recorded location" /> : null],
        ]} />
        <Fields title="Contact & ratings" values={[
          ['Work phone', doctor.phone], ['Work email', doctor.email],
          ['Rating', doctor.rating != null ? doctor.rating + ' / 5' : null],
          ['Review count', doctor.reviewCount], ['Rating source', doctor.ratingSourceName],
          ['Rating source link', <SourceLink value={doctor.ratingSourceUrl} />], ['Rating license', doctor.ratingLicense],
        ]} />
        <section className={'card ' + styles.section}><h2>Sources & record history</h2>
          <dl className={styles.fields}>
            <dt>Record ID</dt><dd>{doctor.id}</dd><dt>Source key</dt><dd>{doctor.externalKey}</dd>
            <dt>Source</dt><dd>{doctor.sourceName}</dd><dt>Primary source</dt><dd><SourceLink value={doctor.sourceUrl} /></dd>
            <dt>License / reuse basis</dt><dd>{doctor.license ?? 'Not recorded'}</dd>
            <dt>Observed</dt><dd>{date(doctor.observedAt) ?? 'Not recorded'}</dd><dt>Last updated</dt><dd>{date(doctor.updatedAt)}</dd>
            <dt>Mobile visibility</dt><dd>{doctor.publishable ? 'Published in mobile directory' : 'Withheld from mobile directory'}</dd>
          </dl>
          <ul className={styles.sources}>{[...new Set(doctor.sourceLinks)].filter(url => url !== doctor.sourceUrl).map(url => <li key={url}><SourceLink value={url} /></li>)}</ul>
        </section>
      </div>
    </> : null}
  </div>;
}
