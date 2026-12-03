'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { formatLocalDate, formatPaise } from '@/lib/adminFormats';
import type { CampaignTerms } from './CampaignPanel';
import styles from './referrals.module.css';

type Claim = {
  id: string;
  campaignId: string;
  referrerId: string;
  newUserId: string;
  code: string;
  status: string;
  reason: string | null;
  bookingId: string | null;
  createdAt: string;
  qualifiesBy: string;
  availableAt: string | null;
  terms: CampaignTerms;
};

type ClaimDetail = {
  claim: Claim;
  audit: Array<{
    id: string;
    type: string;
    reason: string | null;
    createdAt: string;
    actorId: string | null;
  }>;
  ledger: Array<{
    id: string;
    userId: string;
    kind: string;
    amountPaise: number;
    remainingPaise: number | null;
    createdAt: string;
    expiresAt: string | null;
    bookingId: string | null;
    reason: string | null;
  }>;
};

const claimsPath = '/admin/referrals/claims';
const lookupPattern =
  /^(?:[A-Z0-9]{5,16}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i;

function label(value: string) {
  const words = value.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function Status({ value }: { value: string }) {
  const tone =
    value === 'rewarded'
      ? 'success'
      : ['processing', 'waiting_for_booking'].includes(value)
      ? 'warning'
      : undefined;
  return (
    <span className="badge" data-tone={tone}>
      {label(value)}
    </span>
  );
}

export function ClaimsPanel() {
  const [query, setQuery] = useState('');
  const [claimId, setClaimId] = useState<string | null>(null);
  const [validation, setValidation] = useState('');
  const claims = useQuery({
    queryKey: ['admin', 'referrals', 'claims', query],
    queryFn: () =>
      apiFetch<{ claims: Claim[] }>(
        `${claimsPath}?${new URLSearchParams({ query })}`,
      ),
    enabled: Boolean(query),
  });

  return (
    <>
      <section className="card" aria-labelledby="claims-title">
        <h2 id="claims-title">Find a referral claim</h2>
        <form
          className={styles.inlineForm}
          onSubmit={(event) => {
            event.preventDefault();
            const input = String(
              new FormData(event.currentTarget).get('query'),
            ).trim();
            if (!lookupPattern.test(input)) {
              setValidation('Enter a valid referral code or ID.');
              return;
            }
            setValidation('');
            setClaimId(null);
            if (input === query) void claims.refetch();
            else setQuery(input);
          }}
        >
          <label className="field">
            Referral code or claim, account, or booking ID
            <input
              name="query"
              maxLength={36}
              required
              aria-invalid={Boolean(validation)}
              aria-describedby={validation ? 'claim-input-error' : undefined}
            />
          </label>
          <button type="submit" className="btn" disabled={claims.isFetching}>
            Search claims
          </button>
        </form>
        {validation && (
          <p className="error" role="alert" id="claim-input-error">
            {validation}
          </p>
        )}
        {claims.isFetching && <p role="status">Searching referral claims…</p>}
        {claims.isError && (
          <p className="error" role="alert">
            {claims.error.message}
          </p>
        )}
        {claims.data &&
          (claims.data.claims.length === 0 ? (
            <p className="muted" role="status">
              No claims found.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Referral</th>
                    <th>Created</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {claims.data.claims.map((claim) => (
                    <tr key={claim.id}>
                      <td>
                        <strong>{claim.code}</strong>
                        <div className={`muted ${styles.break}`}>
                          {claim.id}
                        </div>
                      </td>
                      <td>{formatLocalDate(claim.createdAt)}</td>
                      <td>
                        <Status value={claim.status} />
                        {claim.reason && (
                          <div className="muted">{label(claim.reason)}</div>
                        )}
                      </td>
                      <td>
                        <button
                          className="btn secondary"
                          type="button"
                          aria-label={`View claim ${claim.id}`}
                          aria-pressed={claim.id === claimId}
                          onClick={() => setClaimId(claim.id)}
                        >
                          View claim
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </section>
      {claimId && <ClaimInspector key={claimId} id={claimId} />}
    </>
  );
}

function ClaimInspector({ id }: { id: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const query = useQuery({
    queryKey: ['admin', 'referrals', 'claim', id],
    queryFn: () =>
      apiFetch<ClaimDetail>(`${claimsPath}/${encodeURIComponent(id)}`),
  });
  const loaded = query.isSuccess;
  useEffect(() => {
    if (loaded) heading.current?.focus();
  }, [loaded]);
  if (query.isPending) return <p role="status">Loading claim details…</p>;
  if (query.isError)
    return (
      <p className="error" role="alert">
        {query.error.message}
      </p>
    );
  const { claim, audit, ledger } = query.data;
  const { terms } = claim;

  return (
    <>
      <section className="card" aria-labelledby="claim-summary-title">
        <h2 ref={heading} tabIndex={-1} id="claim-summary-title">
          Claim details
        </h2>
        <dl className={styles.details}>
          <div>
            <dt>Status</dt>
            <dd>
              <Status value={claim.status} />
            </dd>
          </div>
          <div>
            <dt>Reason</dt>
            <dd>{claim.reason ? label(claim.reason) : '—'}</dd>
          </div>
          <div>
            <dt>Booking deadline</dt>
            <dd>{formatLocalDate(claim.qualifiesBy)}</dd>
          </div>
          <div>
            <dt>Reward availability</dt>
            <dd>{formatLocalDate(claim.availableAt)}</dd>
          </div>
          <div>
            <dt>Referrer account</dt>
            <dd>{claim.referrerId}</dd>
          </div>
          <div>
            <dt>New account</dt>
            <dd>{claim.newUserId}</dd>
          </div>
          <div>
            <dt>Campaign ID</dt>
            <dd>{claim.campaignId}</dd>
          </div>
          <div>
            <dt>Booking ID</dt>
            <dd>
              {claim.bookingId ? (
                <Link
                  className="text-link"
                  href={`/bookings/${encodeURIComponent(
                    claim.bookingId,
                  )}/settlements`}
                >
                  {claim.bookingId}
                </Link>
              ) : (
                '—'
              )}
            </dd>
          </div>
        </dl>
        <h3>Recorded offer terms</h3>
        <dl className={styles.details}>
          <div>
            <dt>Referrer reward</dt>
            <dd>{formatPaise(terms.referrerRewardPaise)}</dd>
          </div>
          <div>
            <dt>New account reward</dt>
            <dd>{formatPaise(terms.newUserRewardPaise)}</dd>
          </div>
          <div>
            <dt>Minimum cash paid</dt>
            <dd>{formatPaise(terms.minimumPaidPaise)}</dd>
          </div>
          <div>
            <dt>Qualification window</dt>
            <dd>{terms.qualificationDays} days</dd>
          </div>
          <div>
            <dt>Refund hold</dt>
            <dd>{terms.refundHoldHours} hours</dd>
          </div>
          <div>
            <dt>Credit expiry</dt>
            <dd>{terms.creditExpiryDays} days</dd>
          </div>
          <div>
            <dt>Category IDs</dt>
            <dd>
              {terms.eligibleCategoryIds.join(', ') ||
                'All eligible categories'}
            </dd>
          </div>
        </dl>
      </section>
      <section className="card" aria-labelledby="claim-audit-title">
        <h2 id="claim-audit-title">Claim audit trail</h2>
        {audit.length === 0 ? (
          <p className="muted">No events recorded.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Reason</th>
                  <th>Recorded</th>
                  <th>Actor ID</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((entry) => (
                  <tr key={entry.id}>
                    <td>{label(entry.type)}</td>
                    <td>{entry.reason ? label(entry.reason) : '—'}</td>
                    <td>{formatLocalDate(entry.createdAt)}</td>
                    <td>{entry.actorId ?? 'System'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="card" aria-labelledby="claim-ledger-title">
        <h2 id="claim-ledger-title">Credit ledger</h2>
        {ledger.length === 0 ? (
          <p className="muted">No ledger entries yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Account ID</th>
                  <th>Amount</th>
                  <th>Remaining</th>
                  <th>Recorded</th>
                  <th>Expires</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((entry) => (
                  <tr key={entry.id}>
                    <td>{label(entry.kind)}</td>
                    <td>{entry.userId}</td>
                    <td>{formatPaise(entry.amountPaise)}</td>
                    <td>{formatPaise(entry.remainingPaise)}</td>
                    <td>{formatLocalDate(entry.createdAt)}</td>
                    <td>{formatLocalDate(entry.expiresAt)}</td>
                    <td>{entry.reason ? label(entry.reason) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
