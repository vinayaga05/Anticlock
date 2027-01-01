'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageHeader } from '@/components/PageHeader';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { LiveEligibility, LiveSettings, settingsKey } from './LiveEligibility';
import { LiveReports } from './LiveReports';
import { LiveHistory, LiveSessions } from './LiveSessions';
import { livePath, type HistoryTarget, type LiveSettings as Settings } from './liveControls';
import styles from './live.module.css';

const tabs = ['Active broadcasts', 'Reports', 'Moderation history', 'Host access'] as const;

function LiveOperations() {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<(typeof tabs)[number]>('Active broadcasts');
  const [historyTarget, setHistoryTarget] = useState<HistoryTarget | null>(null);
  const settings = useQuery({
    queryKey: settingsKey,
    queryFn: ({ signal }) => apiFetch<{ data: Settings }>(`${livePath}/settings`, { signal }),
  });
  const canConfigure = hasPermission('settings.write');

  function showHistory(target: HistoryTarget) {
    setHistoryTarget(target);
    setTab('Moderation history');
  }

  return (
    <div className={styles.stack}>
      <div className={styles.sectionHeader}>
        <nav className={styles.tabs} aria-label="Knock Live operations">
          {tabs.filter(item => item !== 'Host access' || canConfigure).map(item => (
            <button key={item} type="button" aria-pressed={tab === item} className={`btn${tab === item ? '' : ' secondary'}`}
              onClick={() => { setTab(item); if (item === 'Moderation history') setHistoryTarget(null); }}>
              {item}
            </button>
          ))}
        </nav>
        {settings.data ? <span className="badge" data-tone={settings.data.data.enabled ? 'success' : 'warning'}>
          {settings.data.data.enabled ? 'Knock Live enabled' : 'Knock Live disabled'}
        </span> : null}
      </div>
      {settings.error ? <div className="notice error" role="alert">
        Couldn’t load rollout settings. {settings.error.message}{' '}
        <button type="button" className="btn secondary" onClick={() => void settings.refetch()}>Retry</button>
      </div> : null}
      {tab === 'Active broadcasts' ? <LiveSessions showHistory={showHistory} /> : null}
      {tab === 'Reports' ? <LiveReports showHistory={showHistory} /> : null}
      {tab === 'Moderation history' ? <LiveHistory key={historyTarget?.id ?? 'all'} target={historyTarget} reset={() => setHistoryTarget(null)} /> : null}
      {tab === 'Host access' && canConfigure ? <>
        {settings.data ? <LiveSettings settings={settings.data.data} /> : null}
        <LiveEligibility />
      </> : null}
    </div>
  );
}

export default function LivePage() {
  const { hasPermission } = useAuth();
  return (
    <AdminShell>
      <PageHeader icon="activity" tone="rose" title="Knock Live" />
      {hasPermission('moderation.act') ? <LiveOperations /> : (
        <p className="notice" role="alert">Your role doesn’t have access to Knock Live operations.</p>
      )}
    </AdminShell>
  );
}
