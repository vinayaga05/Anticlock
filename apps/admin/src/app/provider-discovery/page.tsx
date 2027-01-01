'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon, type IconName } from '@/components/Icon';
import { MediaMonitor } from './MediaMonitor';
import { PlaceGallery, PlaceReviews, PhotoSettings } from './PlacePhotos';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { DoctorImports, DoctorProvenance, doctorImportSettingsQuery } from './DoctorImports';
import { ResearchTools } from './ResearchTools';
import { ProfileMedia, MediaEditor, type Asset } from './ProfileMedia';
import ui from './discovery.module.css';

const base = '/admin/provider-discovery';
const views = [
  { value: 'directory', label: 'Directory', icon: 'users' },
  { value: 'research', label: 'Coverage & research', icon: 'layers' },
  { value: 'imports', label: 'Doctor imports', icon: 'inbox' },
] as const;
type Item = { id: string; name: string };
type Area = Item & { kind: string };
type Coverage = { areas: Area[]; categories: Item[] };
type ReviewStatus = 'candidate' | 'shortlisted' | 'rejected';
type DoctorData = {
  subSpecialty?: string;
  registrationNumber?: string;
  registrationCouncil?: string;
  registrationState?: string;
  clinicName?: string;
  city?: string;
  area?: string;
  state?: string;
  latitude?: number;
  longitude?: number;
  email?: string;
  consultationFee?: number;
  languages?: string[];
};
type Candidate = Item & {
  status: ReviewStatus;
  decision_reason: string | null;
  address: string;
  phone: string | null;
  website: string | null;
  pincode: string | null;
  specialty: string | null;
  area_id: string;
  category_id: string;
  source: string;
  source_ref: string;
  permission_ref: string;
  observed_at: string;
  profile_media: Asset[];
  sourced_photo_url: string | null;
  sourced_qualification: string | null;
  sourced_experience: string | null;
  sourced_opening_hours: string | null;
  sourced_consultation_hours: string | null;
  consultation_source_url: string | null;
  detail_source_url: string | null;
  detail_observed_at: string | null;
  doctor_data?: DoctorData | null;
  doctor_source_type?: number | null;
  doctor_last_synced_at?: string | null;
  possible: (Item & { reason: string; status: string; area_id: string })[];
};
type Counts = {
  total: number;
  candidate: number;
  shortlisted: number;
  rejected: number;
};
type Queue = { data: Candidate[]; counts: Counts; nextOffset: number | null };
const statuses: { value: ReviewStatus; label: string }[] = [
  { value: 'candidate', label: 'Pending review' },
  { value: 'shortlisted', label: 'Shortlisted' },
  { value: 'rejected', label: 'Rejected' },
];
const sourceName = (source: string) =>
  source === 'openstreetmap'
    ? 'OpenStreetMap'
    : source === 'overture maps places'
    ? 'Overture Maps'
    : source === 'official government'
    ? 'Puducherry Government'
      : source.replace(/^doctor import: /, '');
const safeWebsite = (website: string | null) => {
  try {
    const u = new URL(website ?? '');
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u : null;
  } catch {
    return null;
  }
};
const statusName = (status: string) => statuses.find((s) => s.value === status)?.label ?? status;
const dateLabel = (date: string) =>
  new Date(date).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const initials = (name: string) =>
  name
    .replace(/^(dr\.?|docteur|prof\.?)\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toLocaleUpperCase();

export default function ProviderDiscoveryPage() {
  return (
    <AdminShell>
      <Workspace />
    </AdminShell>
  );
}

function Workspace() {
  const { hasPermission } = useAuth();
  const read = hasPermission('provider.read');
  const edit = hasPermission('provider.verify');
  const cache = useQueryClient();
  const [view, setView] = useState<(typeof views)[number]['value']>('directory');
  const [status, setStatus] = useState<ReviewStatus>('candidate');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [areaId, setAreaId] = useState('');
  const categoryId = 'health.doctors';
  const [source, setSource] = useState('');
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Candidate | null>(null);
  const returnScroll = useRef(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setOffset(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  const coverage = useQuery({
    queryKey: ['discovery', 'coverage', categoryId],
    enabled: read && view !== 'imports',
    queryFn: ({ signal }) =>
      apiFetch<Coverage>(
        base + '/coverage?categoryId=' + encodeURIComponent(categoryId || 'health.doctors'),
        { signal }
      ),
  });
  const queue = useQuery({
    queryKey: ['discovery', 'queue', status, offset, term, areaId, categoryId, source],
    enabled: read && view === 'directory',
    gcTime: 0,
    queryFn: ({ signal }) =>
      apiFetch<Queue>(
        base +
          '/candidates?' +
          new URLSearchParams({
            status,
            offset: String(offset),
            search: term,
            areaId,
            categoryId,
            source,
          }),
        { signal }
      ),
  });
  const totals = useQuery({
    queryKey: ['discovery', 'totals', categoryId],
    enabled: read && view === 'directory',
    queryFn: ({ signal }) =>
      apiFetch<Counts>(base + '/candidate-counts?' + new URLSearchParams({ categoryId }), { signal }),
    staleTime: 60_000,
  });
  const doctorSources = useQuery({
    ...doctorImportSettingsQuery,
    enabled: read && view === 'directory',
  }).data?.sources ?? [];
  const areaLabel = (id: string) =>
    coverage.data?.areas.find((a) => a.id === id)?.name ?? 'Area confirmation pending';
  const categoryLabel = (id: string) =>
    coverage.data?.categories.find((c) => c.id === id)?.name ?? 'Service details pending';
  const wards = coverage.data?.areas.filter((a) => a.kind === 'ward') ?? [];
  const review = useMutation({
    mutationFn: ({ id, status, reason }: { id: string; status: ReviewStatus; reason: string }) =>
      apiFetch(base + '/candidates/' + id + '/review', {
        method: 'POST',
        body: JSON.stringify({ status, reason }),
      }),
    onSuccess: async (_, values) => {
      setSelected((row) =>
        row?.id === values.id
          ? { ...row, status: values.status, decision_reason: values.reason }
          : row
      );
      await cache.invalidateQueries({ queryKey: ['discovery'] });
    },
  });
  function openProfile(row: Candidate) {
    returnScroll.current = window.scrollY;
    review.reset();
    setSelected(row);
    window.scrollTo({ top: 0 });
  }
  function backToList() {
    const id = selected?.id;
    setSelected(null);
    review.reset();
    requestAnimationFrame(() => {
      document.getElementById('candidate-' + id)?.focus({ preventScroll: true });
      window.scrollTo({ top: returnScroll.current });
    });
  }
  function clearFilters() {
    setSearch('');
    setTerm('');
    setAreaId('');
    setSource('');
    setOffset(0);
  }
  const total = totals.data;
  const filteredCount = queue.data?.counts[status];
  const activeFilters = Boolean(term || areaId || source);
  if (!read) return <p>Provider read access is required.</p>;

  return (
    <div className={ui.workspace}>
      {selected ? (
        <Profile
          key={selected.id}
          row={queue.data?.data.find(row => row.id === selected.id) ?? selected}
          onMediaChange={async (profile_media) => {
            const id = selected.id;
            setSelected(old => old?.id === id ? { ...old, profile_media } : old);
            const key = ['discovery', 'queue'];
            await cache.cancelQueries({ queryKey: key });
            cache.setQueriesData<Queue>({ queryKey: key }, old => old && ({
              ...old, data: old.data.map(row => row.id === id ? { ...row, profile_media } : row),
            }));
            cache.setQueryData(['profileFailures', id], []);
          }}
          area={areaLabel(selected.area_id)}
          category={categoryLabel(selected.category_id)}
          areaLabel={areaLabel}
          onBack={backToList}
          canReview={edit}
          review={review}
        />
      ) : (
        <>
          <header className={ui.pageHeading}>
            <div className={ui.discoveryTitle}>
              <PageTitle icon="heart" tone="teal" title="Doctors & clinics" />
              <span className={ui.discoveryRegion}><Icon name="map-pin" size={14} /> Puducherry</span>
            </div>
            <nav className={ui.discoveryNavigation} aria-label="Provider discovery views">
              <Link className={ui.secondaryButton} href="/doctors"><Icon name="clipboard" size={16} /> Doctor records</Link>
              {views.map(({ value, label, icon }) => (
                <button
                  key={value}
                  type="button"
                  className={view === value ? ui.primaryButton : ui.secondaryButton}
                  aria-pressed={view === value}
                  onClick={() => setView(value)}
                >
                  <Icon name={icon} size={16} />
                  {label}
                </button>
              ))}
            </nav>
          </header>
          {view !== 'imports' && (
            <>
              <PhotoSettings />
              {hasPermission('audit.read') && <MediaMonitor />}
            </>
          )}
          {view === 'imports' ? (
            <DoctorImports canEdit={edit} />
          ) : view === 'research' ? (
            <ResearchTools />
          ) : (
            <>
              <div className={ui.summaryStrip} aria-label="Directory summary">
                <Stat icon="users" value={total?.total} label="Collected profiles" />
                <Stat icon="clock" value={total?.candidate} label="Pending review" />
                <Stat icon="check" value={total?.shortlisted} label="Shortlisted" />
                <Stat
                  icon="map-pin"
                  value={coverage.data ? wards.length : undefined}
                  label="Wards in scope"
                />
              </div>
              <section className={ui.directory} aria-labelledby="directory-title">
                <div className={ui.directoryHeading}>
                  <div>
                    <h2 id="directory-title">Provider directory</h2>
                    <p>Select a doctor or clinic to view the full profile.</p>
                  </div>
                  <span className={ui.privateLabel}>
                    <Icon name="lock" size={14} /> Private review workspace
                  </span>
                </div>
                <div className={ui.statusTabs} aria-label="Filter by review status">
                  {statuses.map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      aria-pressed={status === s.value}
                      onClick={() => {
                        setStatus(s.value);
                        setOffset(0);
                      }}
                    >
                      {s.label}
                      <span>{total?.[s.value] ?? '—'}</span>
                    </button>
                  ))}
                </div>
                <div className={ui.filters}>
                  <label className={ui.searchBox}>
                    <span className={ui.srOnly}>Search providers</span>
                    <Icon name="search" />
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search name, specialty, address or PIN"
                    />
                  </label>
                  <label>
                    <span className={ui.srOnly}>Ward or locality</span>
                    <select
                      value={areaId}
                      onChange={(e) => {
                        setAreaId(e.target.value);
                        setOffset(0);
                      }}
                    >
                      <option value="">All wards &amp; localities</option>
                      {coverage.data?.areas.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.kind === 'ward' ? 'Ward ' + a.id.slice(-2) + ' · ' : a.kind === 'city' ? 'Citywide · ' : ''}
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    <span className={ui.srOnly}>Data source</span>
                    <select
                      value={source}
                      onChange={(e) => {
                        setSource(e.target.value);
                        setOffset(0);
                      }}
                    >
                      <option value="">All sources</option>
                      <option value="overture maps places">Overture Maps</option>
                      <option value="openstreetmap">OpenStreetMap</option>
                      <option value="official government">Puducherry Government</option>
                      {doctorSources.length > 0 && (
                        <optgroup label="Doctor imports">
                          {doctorSources.map((entry) => (
                            <option key={entry.id} value={'doctor import: ' + entry.label}>{entry.label}</option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </label>
                </div>
                {(queue.error || coverage.error || totals.error) && (
                  <div role="alert" className={ui.errorNotice}>
                    {queue.error?.message || coverage.error?.message || totals.error?.message}
                    <button
                      type="button"
                      className={ui.textButton}
                      onClick={() =>
                        void cache.invalidateQueries({
                          queryKey: ['discovery'],
                        })
                      }
                    >
                      Try again
                    </button>
                  </div>
                )}
                <div className={ui.resultsBar} role="status" aria-live="polite">
                  <span>
                    {queue.isPending ? (
                      'Loading profiles…'
                    ) : filteredCount != null ? (
                      <>
                        <strong>{filteredCount}</strong> {statusName(status).toLowerCase()}{' '}
                        {filteredCount === 1 ? 'profile' : 'profiles'}
                        {activeFilters ? ' matching your filters' : ''}
                      </>
                    ) : (
                      'Profiles unavailable'
                    )}
                  </span>
                  {activeFilters ? (
                    <button type="button" className={ui.textButton} onClick={clearFilters}>
                      Clear filters <Icon name="close" size={13} />
                    </button>
                  ) : (
                    <span>Sorted by name</span>
                  )}
                </div>
                {queue.isPending ? (
                  <div className={ui.loadingState}>
                    <Icon name="refresh" /> Loading the provider directory…
                  </div>
                ) : queue.data?.data.length === 0 ? (
                  <div className={ui.emptyState}>
                    <Icon name="search" size={32} />
                    <h3>No profiles found</h3>
                    <p>Try another name or ward, or change the review status.</p>
                    {activeFilters && (
                      <button type="button" className={ui.secondaryButton} onClick={clearFilters}>
                        Clear filters
                      </button>
                    )}
                  </div>
                ) : (
                  <ul className={ui.providerGrid}>
                    {queue.data?.data.map((row) => (
                      <li key={row.id}>
                        <article className={ui.providerCard}>
                          <button type="button" id={'candidate-' + row.id} className={ui.cardAction}
                            onClick={() => openProfile(row)} aria-label={'View profile for ' + row.name} />
                          <div className={ui.cardTop}>
                            <ProfileMedia row={row} initials={initials(row.name)} />
                            <div className={ui.cardIdentity}>
                              <h3>{row.name}</h3>
                              <p>{row.specialty || categoryLabel(row.category_id)}</p>
                            </div>
                          </div>
                          <div className={ui.cardAddress}>
                            <Icon name="map-pin" size={16} />
                            <span>{row.address}</span>
                          </div>
                          <div className={ui.cardMeta}>
                            <span>
                              {row.area_id.endsWith('-pending')
                                ? 'Ward needs confirmation'
                                : areaLabel(row.area_id)}
                            </span>
                            {row.possible.length > 0 && (
                              <span className={ui.duplicateTag}>
                                <Icon name="copy" size={12} /> Check duplicate
                              </span>
                            )}
                          </div>
                          <div className={ui.cardFooter}>
                            <span>{sourceName(row.source)}</span>
                            <span className={ui.profileLink}>
                              View profile <Icon name="arrow-right" size={16} />
                            </span>
                          </div>
                        </article>
                      </li>
                    ))}
                  </ul>
                )}
                <nav className={ui.pagination} aria-label="Provider directory pages">
                  <p>
                    {filteredCount
                      ? `${offset + 1}–${Math.min(
                          offset + (queue.data?.data.length ?? 0),
                          filteredCount
                        )} of ${filteredCount} profiles`
                      : 'No profiles on this page'}
                  </p>
                  <div>
                    <button
                      type="button"
                      className={ui.secondaryButton}
                      disabled={!offset || queue.isFetching}
                      onClick={() => setOffset(Math.max(0, offset - 25))}
                    >
                      <Icon name="arrow-left" size={16} /> Previous
                    </button>
                    <span>Page {1 + offset / 25}</span>
                    <button
                      type="button"
                      className={ui.secondaryButton}
                      disabled={queue.data?.nextOffset == null || queue.isFetching}
                      onClick={() => setOffset(queue.data?.nextOffset ?? offset)}
                    >
                      Next <Icon name="arrow-right" size={16} />
                    </button>
                  </div>
                </nav>
              </section>
              <p className={ui.directoryNote}>
                <Icon name="shield" size={15} /> Collected profiles require identity and credential
                verification before publication.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Stat({
  icon,
  value,
  label,
}: {
  icon: IconName;
  value: number | undefined;
  label: string;
}) {
  return (
    <div className={ui.stat}>
      <span className={ui.statIcon}>
        <Icon name={icon} size={20} />
      </span>
      <div>
        <strong>{value == null ? '—' : value.toLocaleString('en-IN')}</strong>
        <span>{label}</span>
      </div>
    </div>
  );
}

function Fact({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <div className={ui.fact}>
      <span className={ui.factIcon}>
        <Icon name={icon} size={18} />
      </span>
      <div>
        <dt>{label}</dt>
        <dd>{children}</dd>
      </div>
    </div>
  );
}

type ReviewMutation = ReturnType<
  typeof useMutation<unknown, Error, { id: string; status: ReviewStatus; reason: string }>
>;
function Profile({
  onMediaChange,
  row,
  area,
  category,
  areaLabel,
  onBack,
  canReview,
  review,
}: {
  onMediaChange: (media: Asset[]) => Promise<void>;
  row: Candidate;
  area: string;
  category: string;
  areaLabel: (id: string) => string;
  onBack: () => void;
  canReview: boolean;
  review: ReviewMutation;
}) {
  const { hasPermission } = useAuth();
  const [section, setSection] = useState<'overview' | 'source'>('overview');
  const [decision, setDecision] = useState<'shortlisted' | 'rejected'>('shortlisted');
  const [reason, setReason] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const website = safeWebsite(row.website);
  const sourceUrl =
    row.source === 'openstreetmap' &&
    /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/.test(row.source_ref)
      ? row.source_ref
      : row.detail_source_url;
  const originalRecord = safeWebsite(sourceUrl);
  const wardPending = row.area_id.endsWith('-pending');
  const doctor = row.doctor_data;
  const location = Array.from(new Set([doctor?.area || area, doctor?.city || 'Puducherry', doctor?.state]
    .filter(Boolean))).join(' · ');
  const phone = row.phone?.replace(/[^+\d]/g, '');
  const phoneHref = phone ? 'tel:' + (/^\d{10}$/.test(phone) ? '+91' : '') + phone : null;
  const doctorFacts: [string, string | undefined][] = [
    ['Sub-specialty', doctor?.subSpecialty],
    ['Clinic or hospital', doctor?.clinicName],
    ['Medical registration number', doctor?.registrationNumber],
    ['Registration council', doctor?.registrationCouncil],
    ['Registration state', doctor?.registrationState],
    ['Professional email', doctor?.email],
    ['Languages', doctor?.languages?.join(', ')],
    ['Consultation fee', doctor?.consultationFee == null ? undefined : new Intl.NumberFormat('en-IN', {
      style: 'currency', currency: 'INR', minimumFractionDigits: 0,
    }).format(doctor.consultationFee)],
    ['Coordinates', doctor?.latitude == null || doctor.longitude == null
      ? undefined
      : `${doctor.latitude}, ${doctor.longitude}`],
  ];
  return (
    <div className={ui.profilePage}>
      <div className={ui.profileNav}>
        <button type="button" className={ui.backButton} onClick={onBack}>
          <Icon name="arrow-left" size={17} /> Back to doctors &amp; clinics
        </button>
        <span className={ui.privateLabel}>
          <Icon name="lock" size={14} /> Private profile
        </span>
      </div>
      <div className={ui.profileHero}>
        <ProfileMedia row={row} initials={initials(row.name)} detail />
        <section className={ui.profileSummary} aria-labelledby="profile-name">
          <div className={ui.profileBadges}>
            <span className={ui.categoryTag}>{category}</span>
            <span className={ui.statusBadge} data-status={row.status}>
              {statusName(row.status)}
            </span>
          </div>
          <h1 id="profile-name" ref={heading} tabIndex={-1}>
            {row.name}
          </h1>
          <p className={ui.profileSpecialty}>{row.specialty || 'Specialty to be confirmed'}</p>
          <p className={ui.profileLocation}>
            {wardPending ? 'Puducherry · Ward confirmation pending' : location}
          </p>
          <dl className={ui.profileFacts}>
            <Fact icon="map-pin" label="Practice address">
              {row.address || <span className={ui.missingValue}>Not provided</span>}
              {row.pincode && <span className={ui.postal}>PIN {row.pincode}</span>}
            </Fact>
            <Fact icon="phone" label="Contact number">
              {phoneHref ? (
                <a href={phoneHref}>{row.phone}</a>
              ) : (
                <span className={ui.missingValue}>Not provided</span>
              )}
            </Fact>
            <Fact icon="globe" label="Website">
              {website ? (
                <a href={website.href} target="_blank" rel="noopener noreferrer">
                  {website.hostname.replace(/^www\./, '')}
                  <Icon name="arrow-up-right" size={14} />
                </a>
              ) : (
                <span className={ui.missingValue}>Not provided</span>
              )}
            </Fact>
          </dl>
          <p className={ui.unverifiedNote}>
            <Icon name="shield" size={16} /> Identity, credentials and practice details await
            verification.
          </p>
        </section>
      </div>
      {canReview && hasPermission('media.write') && <MediaEditor row={row} onChange={onMediaChange} />}
      <div className={ui.profileBody}>
        <section className={ui.detailPanel} aria-label="Profile details">
          <div className={ui.detailTabs} aria-label="Profile sections">
            <button
              type="button"
              aria-pressed={section === 'overview'}
              onClick={() => setSection('overview')}
            >
              Overview
            </button>
            <button
              type="button"
              aria-pressed={section === 'source'}
              onClick={() => setSection('source')}
            >
              Source &amp; collection
            </button>
          </div>
          {section === 'overview' ? (
            <div className={ui.detailContent}>
              <p className={ui.eyebrow}>PRACTICE INFORMATION</p>
              <h2>About this provider</h2>
              <p>
                This profile was collected from {sourceName(row.source)} for review. Confirm the
                information with the provider before proceeding with verification.
              </p>
              <dl className={ui.overviewGrid}>
                <div>
                  <dt>Listed specialty</dt>
                  <dd>{row.specialty || 'To be confirmed'}</dd>
                </div>
                <div>
                  <dt>Service category</dt>
                  <dd>{category}</dd>
                </div>
                <div>
                  <dt>Ward / locality</dt>
                  <dd>
                    {area}
                    {!wardPending && <span className={ui.helper}>Provisional assignment</span>}
                  </dd>
                </div>
                <div>
                  <dt>Qualifications</dt>
                  <dd>{row.sourced_qualification || 'Not provided'}{row.sourced_qualification && <span className={ui.helper}>Source-backed · verify credentials</span>}</dd>
                </div>
                <div>
                  <dt>Experience</dt>
                  <dd>{row.sourced_experience || 'Not provided by source'}</dd>
                </div>
                <div>
                  <dt>Published opening hours</dt>
                  <dd>{row.sourced_opening_hours || 'Not provided'}{row.sourced_opening_hours && <span className={ui.helper}>OpenStreetMap · collected {row.detail_observed_at ? dateLabel(row.detail_observed_at) : 'previously'} · confirm with the provider</span>}</dd>
                </div>
                <div>
                  <dt>Consultation timings</dt>
                  <dd>{row.sourced_consultation_hours || 'Not provided'}{row.sourced_consultation_hours && <span className={ui.helper}>Official source · confirm current schedule{row.consultation_source_url && <> · <a href={row.consultation_source_url} target="_blank" rel="noopener noreferrer">timing source</a></>}</span>}</dd>
                </div>
                <div>
                  <dt>Collected on</dt>
                  <dd>{dateLabel(row.observed_at)}</dd>
                </div>
                {doctorFacts.map(([label, value]) => value && (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
              <PlaceGallery id={row.id} />
              <PlaceReviews id={row.id} />
              {row.possible.length > 0 && (
                <div className={ui.duplicateNotice}>
                  <div>
                    <Icon name="copy" size={18} />
                    <h3>Possible duplicate profiles</h3>
                  </div>
                  <p>Check these related records before making a decision.</p>
                  <ul>
                    {row.possible.map((match) => (
                      <li key={match.id}>
                        <strong>{match.name}</strong>
                        <span>
                          {areaLabel(match.area_id)} · Shared {match.reason} ·{' '}
                          {statusName(match.status)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className={ui.detailContent}>
              <p className={ui.eyebrow}>COLLECTION RECORD</p>
              <h2>Source &amp; provenance</h2>
              <dl className={ui.sourceDetails}>
                <div>
                  <dt>Data source</dt>
                  <dd>
                    {sourceName(row.source)}
                    {originalRecord && (
                      <a href={originalRecord.href} target="_blank" rel="noopener noreferrer">
                        Open original record <Icon name="arrow-up-right" size={14} />
                      </a>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Collection date</dt>
                  <dd>{dateLabel(row.observed_at)}</dd>
                </div>
                <div>
                  <dt>Licence &amp; collection notes</dt>
                  <dd>{row.permission_ref}</dd>
                </div>
                <div>
                  <dt>Source identifier</dt>
                  <dd className={ui.sourceId}>{row.source_ref}</dd>
                </div>
                {doctor && (
                  <div>
                    <dt>Permanent doctor ID</dt>
                    <dd className={ui.sourceId}>{row.id}</dd>
                  </div>
                )}
                {row.doctor_source_type != null && (
                  <div>
                    <dt>Source type code</dt>
                    <dd>{row.doctor_source_type}</dd>
                  </div>
                )}
                {row.doctor_last_synced_at && (
                  <div>
                    <dt>Last synced</dt>
                    <dd><time dateTime={row.doctor_last_synced_at}>{dateLabel(row.doctor_last_synced_at)}</time></dd>
                  </div>
                )}
              </dl>
              {doctor && <DoctorProvenance id={row.id} />}
            </div>
          )}
        </section>
        <aside className={ui.reviewPanel} aria-labelledby="review-title">
          <span className={ui.reviewIcon}>
            <Icon name="shield" size={22} />
          </span>
          <h2 id="review-title">Profile review</h2>
          <p>Record your decision for the next verification step.</p>
          {review.isSuccess && (
            <p role="status" className={ui.successNotice}>
              <Icon name="check" size={16} /> Decision saved successfully.
            </p>
          )}
          {review.error && (
            <p role="alert" className={ui.errorNotice}>
              {review.error.message}
            </p>
          )}
          {row.status !== 'candidate' ? (
            <div className={ui.savedDecision}>
              <span className={ui.statusBadge} data-status={row.status}>
                {statusName(row.status)}
              </span>
              <h3>Review note</h3>
              <p>{row.decision_reason || 'No review note recorded.'}</p>
            </div>
          ) : canReview ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                review.mutate({
                  id: row.id,
                  status: decision,
                  reason: reason.trim(),
                });
              }}
            >
              <fieldset disabled={review.isPending}>
                <legend>Decision</legend>
                <label className={ui.radioOption}>
                  <input
                    type="radio"
                    name="decision"
                    value="shortlisted"
                    checked={decision === 'shortlisted'}
                    onChange={() => setDecision('shortlisted')}
                  />
                  <span>
                    <strong>Shortlist</strong>
                    <small>Continue to verification</small>
                  </span>
                </label>
                <label className={ui.radioOption}>
                  <input
                    type="radio"
                    name="decision"
                    value="rejected"
                    checked={decision === 'rejected'}
                    onChange={() => setDecision('rejected')}
                  />
                  <span>
                    <strong>Reject profile</strong>
                    <small>Keep out of the shortlist</small>
                  </span>
                </label>
              </fieldset>
              <label className={ui.reasonField}>
                Review note
                <textarea
                  name="reason"
                  required
                  minLength={3}
                  maxLength={500}
                  rows={4}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Add the reason for your decision…"
                  disabled={review.isPending}
                />
              </label>
              <button
                type="submit"
                className={ui.primaryButton}
                disabled={review.isPending || reason.trim().length < 3}
              >
                <Icon name="check" size={17} />
                {review.isPending ? 'Saving decision…' : 'Save decision'}
              </button>
            </form>
          ) : (
            <p className={ui.readOnlyNote}>
              You have read access. A reviewer can record a decision.
            </p>
          )}
          <p className={ui.reviewFootnote}>
            <Icon name="lock" size={13} /> Shortlisting keeps this profile private until onboarding
            and verification are complete.
          </p>
        </aside>
      </div>
    </div>
  );
}

