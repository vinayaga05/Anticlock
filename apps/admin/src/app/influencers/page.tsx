'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AdminShell } from '@/components/AdminShell';
import { useAuth } from '@/lib/auth';
import { ApplicationsPanel } from './ApplicationsPanel';
import { CampaignsPanel } from './CampaignsPanel';
import { OrdersPanel, PayoutsPanel } from './CommercePanels';

export default function InfluencersPage() {
  return (
    <AdminShell>
      <div className="page-header"><h1 className="page-title">Influencers</h1></div>
      <Suspense
        fallback={<p className="muted">Loading influencer operations…</p>}
      >
        <InfluencerOperations />
      </Suspense>
    </AdminShell>
  );
}

function InfluencerOperations() {
  const { user, hasPermission } = useAuth();
  const initialOrderNumber = useSearchParams().get('orderNumber') ?? undefined;
  const [selected, setSelected] = useState<string>();
  const canManageOrders = hasPermission('orders.manage');
  const canReconcile =
    canManageOrders &&
    Boolean(
      user?.roles.some((role) => role === 'finance' || role === 'super_admin')
    );
  const tabs = [
    ...(hasPermission('influencers.identity_review')
      ? [{ id: 'applications', label: 'Influencer Applications' }]
      : []),
    ...(hasPermission('catalog.read')
      ? [{ id: 'campaigns', label: 'Campaigns and moderation' }]
      : []),
    ...(canManageOrders ? [{ id: 'orders', label: 'Order attribution' }] : []),
    ...(canReconcile ? [{ id: 'payouts', label: 'Payouts' }] : []),
  ];
  const preferred = selected ?? (initialOrderNumber
    ? 'orders'
    : hasPermission('influencers.identity_review')
      ? 'applications'
      : 'campaigns');
  const active = tabs.find((tab) => tab.id === preferred)?.id ?? tabs[0]?.id;

  return (
    <>
      <nav
        aria-label="Influencer operations"
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            className={`btn${active === tab.id ? '' : ' secondary'}`}
            type="button"
            aria-pressed={active === tab.id}
            onClick={() => setSelected(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>
      <div style={{ display: 'grid', gap: 16, minWidth: 0 }}>
        {active === 'applications' && <ApplicationsPanel />}
        {active === 'campaigns' && (
          <CampaignsPanel
            canPause={hasPermission('catalog.write')}
            canModerate={hasPermission('moderation.act')}
          />
        )}
        {active === 'orders' && (
          <OrdersPanel
            key={initialOrderNumber ?? ''}
            canReconcile={canReconcile}
            initialOrderNumber={initialOrderNumber}
          />
        )}
        {active === 'payouts' && <PayoutsPanel />}
      </div>
    </>
  );
}
