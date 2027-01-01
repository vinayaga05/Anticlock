'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AdminShell } from '@/components/AdminShell';
import { Icon, type IconName } from '@/components/Icon';
import { PageHeader } from '@/components/PageHeader';
import { useAuth } from '@/lib/auth';
import { ApplicationsPanel } from './ApplicationsPanel';
import { CampaignsPanel } from './CampaignsPanel';
import { OrdersPanel, PayoutsPanel } from './CommercePanels';

export default function InfluencersPage() {
  return (
    <AdminShell>
      <PageHeader icon="sparkles" tone="amber" title="Influencers" />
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
  const tabs: { id: string; label: string; icon: IconName }[] = [
    ...(hasPermission('influencers.identity_review')
      ? [{ id: 'applications', label: 'Applications', icon: 'user' as const }]
      : []),
    ...(hasPermission('catalog.read')
      ? [{ id: 'campaigns', label: 'Campaigns', icon: 'flag' as const }]
      : []),
    ...(canManageOrders ? [{ id: 'orders', label: 'Order attribution', icon: 'shopping-bag' as const }] : []),
    ...(canReconcile ? [{ id: 'payouts', label: 'Payouts', icon: 'credit-card' as const }] : []),
  ];
  const preferred = selected ?? (initialOrderNumber
    ? 'orders'
    : hasPermission('influencers.identity_review')
      ? 'applications'
      : 'campaigns');
  const active = tabs.find((tab) => tab.id === preferred)?.id ?? tabs[0]?.id;

  return (
    <>
      <div className="toolbar">
        <nav className="tabs" aria-label="Influencer views">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={`tab${active === tab.id ? ' active' : ''}`}
              type="button"
              aria-pressed={active === tab.id}
              onClick={() => setSelected(tab.id)}
            >
              <Icon name={tab.icon} size={16} /> {tab.label}
            </button>
          ))}
        </nav>
      </div>
      <div className="page-stack">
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
