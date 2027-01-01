'use client';

import { useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { useAuth } from '@/lib/auth';
import { CampaignPanel } from './CampaignPanel';
import { ClaimsPanel } from './ClaimsPanel';
import { MetricsPanel } from './MetricsPanel';
import styles from './referrals.module.css';

const tabs = ['Campaigns', 'Claim lookup', 'Campaign metrics'] as const;

export default function ReferralsPage() {
  const { hasPermission } = useAuth();
  const [active, setActive] = useState<(typeof tabs)[number]>('Campaigns');
  return (
    <AdminShell>
      <div className="page-header">
        <PageTitle icon="gift" tone="violet" title="Referrals & rewards" />
      </div>
      {hasPermission('orders.manage') ? (
        <>
          <nav
            className={`${styles.actions} ${styles.navigation}`}
            aria-label="Referral operations"
          >
            {tabs.map((tab) => (
              <button
                key={tab}
                type="button"
                className={`btn${active === tab ? '' : ' secondary'}`}
                aria-pressed={active === tab}
                onClick={() => setActive(tab)}
              >
                {tab}
              </button>
            ))}
          </nav>
          <div className={styles.content}>
            {active === 'Campaigns' && <CampaignPanel />}
            {active === 'Claim lookup' && <ClaimsPanel />}
            {active === 'Campaign metrics' && <MetricsPanel />}
          </div>
        </>
      ) : (
        <p className="notice">
          Your role doesn’t have access to referral operations.
        </p>
      )}
    </AdminShell>
  );
}
