'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { apiFetch } from '@/lib/api';
import { formatPaise } from '@/lib/adminFormats';
import { campaignQueryKey, getCampaigns } from './CampaignPanel';
import styles from './referrals.module.css';

type Metrics = {
  shares: number;
  opens: number;
  verifiedSignups: number;
  qualifyingBookings: number;
  refundedBookings: number;
  rewardedClaims: number;
  issuedPaise: number;
  redeemedPaise: number;
  costPerQualifyingBookingPaise: number | null;
  refundRate: number | null;
  redemptionRate: number | null;
};

const integer = new Intl.NumberFormat('en-IN');
const percent = new Intl.NumberFormat('en-IN', {
  style: 'percent',
  maximumFractionDigits: 1,
});

function formatRate(value: number | null) {
  return value == null ? '—' : percent.format(value);
}

export function MetricsPanel() {
  const [campaignId, setCampaignId] = useState('');
  const campaignQuery = useQuery({
    queryKey: campaignQueryKey,
    queryFn: getCampaigns,
  });
  const metrics = useQuery({
    queryKey: ['admin', 'referrals', 'metrics', campaignId],
    queryFn: () =>
      apiFetch<Metrics>(
        `/admin/referrals/metrics${
          campaignId ? `?${new URLSearchParams({ campaignId })}` : ''
        }`,
      ),
  });
  const values = metrics.data;
  const results = values
    ? [
        ['Share actions', integer.format(values.shares)],
        ['Link opens', integer.format(values.opens)],
        ['Verified signups', integer.format(values.verifiedSignups)],
        ['Qualifying bookings', integer.format(values.qualifyingBookings)],
        ['Claims rewarded', integer.format(values.rewardedClaims)],
        ['Credits issued', formatPaise(values.issuedPaise)],
        ['Credits redeemed', formatPaise(values.redeemedPaise)],
        [
          'Cost per qualifying booking',
          formatPaise(values.costPerQualifyingBookingPaise),
        ],
        ['Bookings refunded', integer.format(values.refundedBookings)],
        ['Refund rate', formatRate(values.refundRate)],
        ['Credit redemption rate', formatRate(values.redemptionRate)],
      ]
    : [];

  return (
    <section className="card" aria-labelledby="referral-metrics-title">
      <h2 id="referral-metrics-title">Campaign metrics</h2>
      <p className="muted">
        Share actions count when someone chooses a share option. A verified
        signup means a new account claimed the referral.
      </p>
      <div className={styles.inlineForm}>
        <div className="field">
          <label htmlFor="referral-metrics-campaign">Campaign</label>
          <select
            id="referral-metrics-campaign"
            value={campaignId}
            onChange={(event) => setCampaignId(event.target.value)}
          >
            <option value="">All campaigns</option>
            {campaignQuery.data?.campaigns.map((campaign) => (
              <option key={campaign.id} value={campaign.id}>
                {campaign.name}
              </option>
            ))}
          </select>
        </div>
        <button
          className="btn secondary"
          type="button"
          disabled={metrics.isFetching}
          onClick={() => void metrics.refetch()}
        >
          Refresh metrics
        </button>
      </div>
      {metrics.isError && (
        <p className="error" role="alert">
          {metrics.error.message}
        </p>
      )}
      {metrics.isPending && <p role="status">Loading referral metrics…</p>}
      {values && (
        <dl className={styles.stats}>
          {results.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
