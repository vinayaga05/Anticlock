'use client';

import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'next/navigation';
import { isValidElement, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type {
  ProviderApplicationAdminDetail,
  ProviderApplicationReviewAction,
  ProviderApplicationReviewRequest,
} from '@anticlock/contracts';
import { BUSINESS_PLANS } from '@anticlock/contracts';
import { isBusinessRegistrationField } from '@anticlock/contracts/provider-registration';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon } from '@/components/Icon';
import { ApiClientError, apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { providerCategory, providerStatusLabels, providerUrl } from '../providerReview';
import styles from '../providers.module.css';
import { ProviderProfileMedia } from './ProviderProfileMedia';

const ACTIONS = {
  approve: {
    label: 'Approve',
    submit: 'Approve application',
    field: 'Review note (optional)',
    status: 'Approved',
    effect: 'The business appears in My businesses and becomes eligible for discovery.',
  },
  request_changes: {
    label: 'Request changes',
    submit: 'Send request',
    field: 'Message to applicant',
    status: 'Changes requested',
    effect: 'The applicant sees this message in the app and can edit and resubmit the application.',
  },
  reject: {
    label: 'Reject',
    submit: 'Reject application',
    field: 'Reason for rejection',
    status: 'Rejected',
    effect: 'The applicant sees this reason in the app and can reopen the application to make changes.',
  },
} satisfies Record<ProviderApplicationReviewAction, Record<string, string>>;

function dateTime(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function fieldLabel(key: string) {
  const label = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function FieldValue({ value }: { value: unknown }): ReactNode {
  if (value == null || (typeof value === 'string' && !value.trim())) return <span className="muted">Not provided</span>;
  if (isValidElement(value)) return value;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    if (!value.length) return <span className="muted">Not provided</span>;
    return <ul className={styles.fieldValues}>{value.map((item, index) => <li key={index}><FieldValue value={item} /></li>)}</ul>;
  }
  if (typeof value === 'object') {
    return <FieldGrid data={value as Record<string, unknown>} />;
  }
  return String(value);
}

function FieldGrid({ data }: { data: Record<string, unknown> }) {
  const entries = Object.entries(data);
  if (!entries.length) return <p className="muted">Not provided</p>;
  return (
    <dl className={styles.detailFields}>
      {entries.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd><FieldValue value={value} /></dd>
        </div>
      ))}
    </dl>
  );
}

function coordinate(value: unknown, limit: number) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= limit ? number : null;
}

function ApplicationLocation({
  location,
}: {
  location: ProviderApplicationAdminDetail['commonPayload']['location'];
}) {
  const lat = coordinate(location?.latitude, 90);
  const lng = coordinate(location?.longitude, 180);
  const validPin = lat !== null && lng !== null;
  const confirmed = location?.pinConfirmed === true && validPin;
  const addressArea = [location?.area, location?.city, location?.pincode].filter(Boolean).join(', ');
  const mapUrl = validPin
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lng}`)}`
    : null;
  return (
    <section className="card" aria-labelledby="provider-location">
      <div className={styles.sectionHeading}>
        <h2 id="provider-location">Map location</h2>
        {validPin ? (
          <span className={`badge ${confirmed ? styles.approved : styles.pending_review}`}>
            {confirmed ? 'Pin confirmed' : 'Pin not confirmed'}
          </span>
        ) : null}
      </div>
      <div className={styles.locationRow}>
        <div className={styles.locationIcon}><Icon name="map-pin" /></div>
        <div className={styles.address}>
          <strong>{location?.address || 'Not provided'}</strong>
          {location?.addressDetails ? <span>{location.addressDetails}</span> : null}
          {addressArea ? <span className="muted">{addressArea}</span> : null}
          {validPin ? <span className="muted">{lat.toFixed(5)}, {lng.toFixed(5)}</span> : null}
          {location?.serviceRadiusKm != null ? <span className="muted">Service radius {String(location.serviceRadiusKm)} km</span> : null}
        </div>
        {mapUrl ? <a className="btn secondary" href={mapUrl} target="_blank" rel="noreferrer">Open map</a> : null}
      </div>
    </section>
  );
}

function DecisionHistory({ application }: { application: ProviderApplicationAdminDetail }) {
  const decisions = application.decisions ?? [];
  return (
    <section className="card" aria-labelledby="provider-history">
      <div className={styles.sectionHeading}><h2 id="provider-history">Decision history</h2></div>
      {decisions.length ? (
        <ol className={styles.history}>
          {decisions.map(decision => (
            <li key={decision.id}>
              <div className={styles.historyIcon}><Icon name={decision.action === 'approve' ? 'check' : 'clock'} /></div>
              <div>
                <strong>{ACTIONS[decision.action].status}</strong>
                <div className="muted">
                  <time dateTime={decision.decidedAt}>{dateTime(decision.decidedAt)}</time>
                  {decision.reviewer ? ` · ${decision.reviewer}` : ''}
                </div>
                {decision.message ? <p>{decision.message}</p> : null}
              </div>
            </li>
          ))}
        </ol>
      ) : application.reviewedAt ? (
        <>
          <p className="muted">Last reviewed {dateTime(application.reviewedAt)}</p>
          {application.infoRequestMessage || application.reviewNotes ? (
            <p>{application.infoRequestMessage || application.reviewNotes}</p>
          ) : null}
        </>
      ) : <p className="muted">No decisions yet.</p>}
    </section>
  );
}

function ReviewDecision({
  application,
  canReview,
}: {
  application: ProviderApplicationAdminDetail;
  canReview: boolean;
}) {
  const qc = useQueryClient();
  const [selection, setSelection] = useState<{ action: ProviderApplicationReviewAction; version: number } | null>(null);
  const decision = selection?.action;
  const [message, setMessage] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [confirmation, setConfirmation] = useState<ProviderApplicationReviewAction | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const review = useMutation({
    mutationFn: (body: ProviderApplicationReviewRequest) =>
      apiFetch<{ application: ProviderApplicationAdminDetail }>(
        `/admin/provider/applications/${application.id}/review`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    onSuccess: (result, input) => {
      qc.setQueryData(['admin', 'provider', 'applications', 'detail', application.id], result);
      void qc.invalidateQueries({ queryKey: ['admin', 'provider', 'applications', 'list'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      setConfirmation(input.action);
      setSelection(null);
      reviewHeading.current?.focus();
    },
    onError: error => {
      if (error instanceof ApiClientError && error.status === 409) {
        void qc.invalidateQueries({ queryKey: ['admin', 'provider', 'applications'] });
      }
    },
  });

  useEffect(() => {
    if (decision) field.current?.focus();
  }, [decision]);

  function choose(action: ProviderApplicationReviewAction | null) {
    setSelection(action ? { action, version: Date.parse(application.updatedAt) } : null);
    setMessage('');
    setFieldError('');
    review.reset();
    if (!action) reviewHeading.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection) return;
    const { action, version } = selection;
    const trimmed = message.trim();
    if (decision !== 'approve' && !trimmed) {
      setFieldError(decision === 'reject' ? 'Enter a reason for the applicant.' : 'Enter the changes the applicant needs to make.');
      field.current?.focus();
      return;
    }
    review.mutate(
      decision === 'request_changes'
        ? { action, version, infoRequestMessage: trimmed }
        : { action, version, notes: trimmed || undefined },
    );
  }

  const allowed = canReview ? application.allowedActions.filter(action =>
    action !== 'approve' || application.paymentStatus !== 'required') : [];
  const canApprove = allowed.includes('approve');
  const incomplete = application.readiness?.complete === false;
  if (allowed.length === 0 && !confirmation && !review.isError) return null;

  return (
    <section className={`card ${styles.decisions}`} aria-labelledby="provider-review">
      <div className={styles.sectionHeading}>
        <h2 id="provider-review" ref={reviewHeading} tabIndex={-1}>Review decision</h2>
      </div>

      {confirmation ? (
        <div className="notice success" role="status">
          <strong>{providerStatusLabels[application.status]}</strong>
          <p>{ACTIONS[confirmation].effect}</p>
        </div>
      ) : null}

      {application.readiness && allowed.length > 0 ? (
        <div className={styles.readiness}>
          <p>
            {incomplete
              ? `${application.readiness.completedCount} of ${application.readiness.requiredCount} required checks complete`
              : 'Required checks complete'}
          </p>
          {incomplete ? (
            <ul>
              {application.readiness.missing.map(item => <li key={item.key}>{item.message}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}

      {decision && allowed.includes(decision) ? (
        <form onSubmit={submit}>
          <h3>{ACTIONS[decision].label}</h3>
          <p id="provider-action-effect" className="muted">{ACTIONS[decision].effect}</p>
          <div className="field">
            <label htmlFor="provider-review-message">{ACTIONS[decision].field}</label>
            <textarea
              id="provider-review-message"
              ref={field}
              rows={4}
              maxLength={2000}
              value={message}
              required={decision !== 'approve'}
              aria-invalid={Boolean(fieldError)}
              aria-describedby={fieldError ? 'provider-action-effect provider-review-validation' : 'provider-action-effect'}
              onChange={event => {
                setMessage(event.target.value);
                if (fieldError) setFieldError('');
              }}
            />
            {fieldError ? <span id="provider-review-validation" className="error">{fieldError}</span> : null}
          </div>
          <div className={styles.decisionActions}>
            <button type="submit" className="btn" disabled={review.isPending}>
              {review.isPending ? 'Saving…' : ACTIONS[decision].submit}
            </button>
            <button type="button" className="btn secondary" disabled={review.isPending} onClick={() => choose(null)}>Cancel</button>
          </div>
        </form>
      ) : allowed.length ? (
        <div className={styles.decisionActions}>
          {canApprove ? (
            <button type="button" className="btn" disabled={incomplete} onClick={() => choose('approve')}>Approve</button>
          ) : null}
          {allowed.includes('request_changes') ? (
            <button type="button" className="btn secondary" onClick={() => choose('request_changes')}>Request changes</button>
          ) : null}
          {allowed.includes('reject') ? (
            <button type="button" className={`btn secondary ${styles.reject}`} onClick={() => choose('reject')}>Reject</button>
          ) : null}
        </div>
      ) : null}

      {review.isError ? <p className="notice error" role="alert">{review.error.message}</p> : null}
    </section>
  );
}

export default function ProviderApplicationDetailPage() {
  return (
    <AdminShell>
      <Suspense fallback={<p role="status">Loading application…</p>}>
        <ProviderApplicationDetail />
      </Suspense>
    </AdminShell>
  );
}

function ProviderApplicationDetail() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const { hasPermission } = useAuth();
  const canRead = hasPermission('provider.read');
  const detail = useQuery({
    queryKey: ['admin', 'provider', 'applications', 'detail', id],
    queryFn: () => apiFetch<{ application: ProviderApplicationAdminDetail }>(`/admin/provider/applications/${encodeURIComponent(id)}`),
    enabled: canRead,
  });
  const app = detail.data?.application;
  const payload = app?.commonPayload;
  const basic = payload?.basic;
  const profile = payload?.profile;
  const availability = payload?.availability;
  const services = payload?.services;
  const registration = payload?.registration;
  const dynamic = Object.fromEntries(
    Object.entries(app?.dynamicPayload ?? {}).map(([field, value]) => [fieldLabel(field), value]),
  );
  const registrationDocument = app?.documents.find(doc => isBusinessRegistrationField(doc.fieldKey));

  return (
    <>
      <Link className={styles.backLink} href={providerUrl({ status: search.get('status'), query: search.get('q') })}>
        <Icon name="arrow-left" /> Back to providers
      </Link>
      <header className="page-header">
        <div>
          <PageTitle icon="user" tone="teal" title={app?.businessName ?? 'Provider application'} />
          {app ? (
            <div className={styles.subtitle}>
              <span className={`badge ${styles[app.status]}`}>{providerStatusLabels[app.status]}</span>
              <span>{providerCategory(app)}</span>
            </div>
          ) : null}
        </div>
        {app?.allowedActions.length && hasPermission('provider.verify') ? (
          <a className={`btn secondary ${styles.reviewJump}`} href="#provider-review">Go to decision</a>
        ) : null}
      </header>

      {!canRead ? <p className="notice error" role="alert">You don’t have permission to view providers.</p> : null}
      {canRead && detail.isPending ? <p role="status">Loading application…</p> : null}
      {detail.isError ? (
        <div className="notice error" role="alert">
          <p>{detail.error.message}</p>
          <button className="btn secondary" type="button" onClick={() => detail.refetch()}>Try again</button>
        </div>
      ) : null}
      {app ? (
        <div className={styles.reviewLayout}>
          <div className={styles.submission}>
            <ProviderProfileMedia key={app.id} application={app} />

            <section className="card" aria-labelledby="provider-submission">
              <div className={styles.sectionHeading}>
                <h2 id="provider-submission">Submission</h2>
              </div>
              <FieldGrid data={{
                Applicant: app.applicantName,
                'Business plan': app.businessPlanId ? BUSINESS_PLANS[app.businessPlanId].name : 'Legacy registration',
                Payment: app.paymentStatus === 'verified' ? 'Verified' : app.paymentStatus === 'required' ? 'Awaiting payment' : 'No payment due',
                'Account phone': app.applicantPhone,
                'Contact person': basic?.contactPerson,
                'Business phone': basic?.mobile,
                Email: basic?.email,
                Submitted: app.submittedAt ? <time dateTime={app.submittedAt}>{dateTime(app.submittedAt)}</time> : null,
              }} />
            </section>

            <ApplicationLocation location={payload?.location} />

            <section className="card" aria-labelledby="provider-services">
              <div className={styles.sectionHeading}><h2 id="provider-services">{app.shopDraft ? 'Shop & availability' : 'Services & availability'}</h2></div>
              <FieldGrid data={{
                Description: profile?.description,
                ...(app.shopDraft ? {
                  Fulfilment: app.shopDraft.location.fulfilment.map(fieldLabel),
                  'Contact methods': app.shopDraft.identity.contactMethods.map(fieldLabel),
                  'Return policy': app.shopDraft.location.returnPolicy,
                } : {
                  'Years in operation': profile?.yearsInOperation,
                  'At location': services?.atLocation,
                  'Home visit': services?.homeVisit,
                  Online: services?.online,
                  'Service area': services?.serviceArea,
                  'Pricing starts at': services?.pricingStartsAt,
                  'Appointments available': availability?.appointmentAvailable,
                  'Delivery available': availability?.deliveryAvailable,
                }),
                'Working days': availability?.workingDays,
                Hours: availability?.openingTime && availability?.closingTime
                  ? `${availability.openingTime}–${availability.closingTime}`
                  : undefined,
              }} />
              {Object.keys(dynamic).length ? (
                <>
                  <h3 className={styles.subheading}>Service-specific answers</h3>
                  <FieldGrid data={dynamic} />
                </>
              ) : null}
            </section>

            <section className="card" aria-labelledby="provider-registration">
              <div className={styles.sectionHeading}>
                <h2 id="provider-registration">Business registration</h2>
                <span className="muted">Optional</span>
              </div>
              <FieldGrid data={{
                'Legal business name': registration?.legalBusinessName,
                'Registration number': registration?.registrationNumber,
                GSTIN: registration?.gstin,
                'Registration document': registrationDocument?.downloadUrl
                  ? <a href={registrationDocument.downloadUrl} target="_blank" rel="noreferrer">View registration document</a>
                  : registrationDocument ? 'Provided' : null,
              }} />
            </section>

            <section className="card" aria-labelledby="provider-identity">
              <div className={styles.sectionHeading}><h2 id="provider-identity">Identity & documents</h2></div>
              <FieldGrid data={{
                'Aadhaar (masked)': app.aadhaarMasked,
                ...Object.fromEntries(app.documents.filter(doc => !isBusinessRegistrationField(doc.fieldKey)).map(doc => [
                  doc.label || fieldLabel(doc.fieldKey),
                  doc.downloadUrl
                    ? (
                      <a
                        href={doc.downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`View ${doc.label || fieldLabel(doc.fieldKey)}`}
                      >
                        View document
                      </a>
                    )
                    : 'Provided',
                ])),
              }} />
            </section>
          </div>
          <aside className={styles.reviewSidebar} aria-label="Review activity">
            <ReviewDecision key={app.id} application={app} canReview={hasPermission('provider.verify')} />
            <DecisionHistory application={app} />
          </aside>
        </div>
      ) : null}
    </>
  );
}
