'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { AdminShell } from '@/components/AdminShell';
import { Icon, type IconName } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { canSeeNav, type NavItem } from '@/lib/navigation';
import styles from './dashboard.module.css';

type Queue = 'providers' | 'reports' | 'products';
type Dashboard = {
  queues: Record<Queue, number | null>;
  activity: { id: string; label: string; createdAt: string }[] | null;
};

const queues: (NavItem & { key: Queue; description: string; icon: IconName })[] = [
  {
    key: 'providers', href: '/providers?status=pending_review',
    label: 'Provider applications', description: 'Pending review',
    icon: 'users', permission: 'provider.read',
  },
  {
    key: 'reports', href: '/moderation?status=open',
    label: 'Content reports', description: 'Open',
    icon: 'flag', permission: 'moderation.act',
  },
  {
    key: 'products', href: '/shop/products?status=pending_review',
    label: 'Shop products', description: 'Pending review',
    icon: 'shopping-bag', permission: 'catalog.read',
  },
];

const shortcuts: (NavItem & { icon: IconName })[] = [
  { href: '/catalog/categories', label: 'Service categories', icon: 'layers', permission: 'catalog.read' },
  { href: '/bookings', label: 'Service bookings', icon: 'calendar', permission: 'catalog.read' },
  { href: '/reels', label: 'Manage Clips', icon: 'film', permission: 'cms.read' },
  { href: '/shop/directory', label: 'Shop directory', icon: 'map-pin', permission: 'catalog.read' },
  { href: '/shop/orders', label: 'Shop orders', icon: 'shopping-bag', permission: 'orders.manage' },
  { href: '/payments', label: 'Payments', icon: 'credit-card', permission: 'orders.manage' },
];

const activityDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const refreshTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

export default function DashboardPage() {
  const { user } = useAuth();
  const dashboard = useQuery({
    queryKey: ['dashboard', user?.id],
    queryFn: ({ signal }) => apiFetch<Dashboard>('/admin/dashboard', { signal }),
    enabled: Boolean(user),
  });

  const permissions = user?.permissions ?? [];
  const allowedQueues = queues.filter(queue => canSeeNav(queue, permissions));
  const allowedShortcuts = shortcuts.filter(shortcut => canSeeNav(shortcut, permissions));
  const canReadActivity = permissions.includes('audit.read');

  return (
    <AdminShell>
      <div className={`page-header ${styles.heading}`}>
        <h1 className="page-title">Dashboard</h1>
        <button className="btn secondary" type="button" onClick={() => void dashboard.refetch()} disabled={dashboard.isFetching}>
          <Icon name="refresh" size={16} /> {dashboard.isFetching ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      <section className={styles.section} aria-labelledby="attention">
        <div className={styles.sectionHeader}>
          <h2 id="attention">Needs attention</h2>
          {dashboard.isError ? (
            <span className={styles.updateStatus} role="status">
              {dashboard.data ? 'Unable to refresh. Showing the last update.' : 'Dashboard data is unavailable.'}
            </span>
          ) : allowedQueues.length > 0 && dashboard.dataUpdatedAt > 0 && (
            <span className={styles.updateStatus}>
              <Icon name="clock" size={14} />
              <time dateTime={new Date(dashboard.dataUpdatedAt).toISOString()}>
                Updated {refreshTime.format(dashboard.dataUpdatedAt)}
              </time>
            </span>
          )}
        </div>
        {allowedQueues.length > 0 ? (
          <div className={styles.queueGrid}>
            {allowedQueues.map(queue => {
              const total = dashboard.data?.queues[queue.key];
              return (
                <Link className={styles.queue} data-queue={queue.key} key={queue.key} href={queue.href}>
                  <span className={styles.queueTop}>
                    <span className={styles.queueIcon}><Icon name={queue.icon} size={19} /></span>
                    <span className={styles.queueArrow}><Icon name="arrow-up-right" size={18} /></span>
                  </span>
                  <span className={styles.queueLabel}>{queue.label}</span>
                  {total == null
                    ? <span className={styles.pendingCount}>{dashboard.isPending ? 'Loading…' : 'Unavailable'}</span>
                    : <strong className={styles.queueCount}>{total.toLocaleString()}</strong>}
                  <span className={styles.queueDescription} data-active={Boolean(total)}>{queue.description}</span>
                </Link>
              );
            })}
          </div>
        ) : (
          <div className={styles.empty}>There are no review queues for your role.</div>
        )}
      </section>
      <div className={styles.dashboardGrid}>
        {canReadActivity && (
          <section className={styles.panel} aria-labelledby="recent-activity">
            <div className={styles.panelHeader}>
              <h2 id="recent-activity"><Icon name="activity" size={18} /> Recent activity</h2>
              <Link className={styles.textLink} href="/audit">View audit log <Icon name="arrow-up-right" size={14} /></Link>
            </div>
            {dashboard.data?.activity?.length ? (
              <ul className={styles.activity}>
                {dashboard.data.activity.map(item => (
                  <li key={item.id}>
                    <span className={styles.activityMarker} aria-hidden="true" />
                    <span className={styles.rowLabel}>{item.label}</span>
                    <time dateTime={item.createdAt}>{activityDate.format(new Date(item.createdAt))}</time>
                  </li>
                ))}
              </ul>
            ) : (
              <div className={styles.empty} role="status">
                <span className={styles.activityIcon}><Icon name="clock" size={18} /></span>
                {dashboard.isPending ? 'Loading activity…' : dashboard.isError ? 'Recent activity is unavailable.' : 'No recent review or publishing activity.'}
              </div>
            )}
          </section>
        )}
        {allowedShortcuts.length > 0 && (
          <section className={styles.panel} aria-labelledby="quick-actions">
            <div className={styles.panelHeader}><h2 id="quick-actions"><Icon name="dashboard" size={18} /> Quick actions</h2></div>
            <ul className={styles.shortcuts}>
              {allowedShortcuts.map(shortcut => (
                <li key={shortcut.href}>
                  <Link href={shortcut.href}>
                    <span className={styles.activityIcon} data-icon={shortcut.icon}><Icon name={shortcut.icon} size={18} /></span>
                    <span className={styles.rowLabel}>{shortcut.label}</span><Icon name="chevron-right" size={16} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </AdminShell>
  );
}
