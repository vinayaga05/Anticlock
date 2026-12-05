'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { apiFetch } from '@/lib/api';
import { LiveDialog, liveKey, livePath, PageButtons, PageFeedback, useLivePage, type LiveSettings as Settings } from './liveControls';
import styles from './live.module.css';

export const settingsKey = [...liveKey, 'settings'];

export function LiveSettings({ settings }: { settings: Settings }) {
  const [capacity, setCapacity] = useState<string | undefined>();
  const [grace, setGrace] = useState<string | undefined>();
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState('');
  const queryClient = useQueryClient();
  const update = useMutation({
    mutationFn: (patch: Partial<Settings>) => apiFetch<{ data: Settings }>(`${livePath}/settings`, {
      method: 'PATCH', body: JSON.stringify(patch),
    }),
    onSuccess: (result, patch) => {
      queryClient.setQueryData(settingsKey, result);
      void queryClient.invalidateQueries({ queryKey: [...liveKey, 'sessions'] });
      if (patch.enabled !== undefined) {
        setNotice(result.data.enabled ? 'Knock Live enabled.' : 'Knock Live disabled.');
      } else {
        setCapacity(undefined);
        setGrace(undefined);
        setNotice('Rollout limits saved.');
      }
      setConfirm(false);
    },
  });

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice('');
    const patch: Partial<Settings> = {};
    if (capacity !== undefined) patch.viewerCapacity = capacity === '' ? null : Number(capacity);
    if (grace !== undefined) patch.reconnectGraceSeconds = Number(grace);
    if (Object.keys(patch).length) update.mutate(patch);
  }

  return (
    <section className="card" aria-labelledby="live-rollout-heading">
      <div className={styles.sectionHeader}>
        <h2 id="live-rollout-heading">Rollout settings</h2>
        <button type="button" className={`btn secondary ${settings.enabled ? styles.danger : ''}`}
          disabled={update.isPending || (!settings.enabled && settings.viewerCapacity === null)}
          onClick={() => {
            update.reset();
            setNotice('');
            if (settings.enabled) setConfirm(true);
            else update.mutate({ enabled: true });
          }}>
          {settings.enabled ? 'Disable Knock Live' : 'Enable Knock Live'}
        </button>
      </div>
      {settings.viewerCapacity === null ? <p className="muted">Save a tested viewer limit to enable Knock Live.</p> : null}
      {notice ? <p className="notice success" role="status">{notice}</p> : null}
      {update.error && !confirm ? <p className="notice error" role="alert">{update.error.message}</p> : null}
      <form className={styles.filterForm} onSubmit={save}>
        <div className="field">
          <label htmlFor="live-viewer-limit">Viewer limit per broadcast</label>
          <input id="live-viewer-limit" type="number" min={1} max={10000} value={capacity ?? settings.viewerCapacity ?? ''}
            required={settings.enabled} onChange={event => setCapacity(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="live-reconnect-grace">Reconnect window in seconds</label>
          <input id="live-reconnect-grace" type="number" min={30} max={300} required value={grace ?? settings.reconnectGraceSeconds}
            onChange={event => setGrace(event.target.value)} />
        </div>
        <button type="submit" className="btn" disabled={update.isPending || (capacity === undefined && grace === undefined)}>
          {update.isPending && update.variables?.enabled === undefined ? 'Saving…' : 'Save limits'}
        </button>
      </form>
      {confirm ? (
        <LiveDialog title="Disable Knock Live?" pending={update.isPending} onClose={() => { setConfirm(false); update.reset(); }}>
          <p>Knock will stop showing broadcasts and prevent new hosts and viewers from joining. Running broadcasts will close.</p>
          {update.error ? <p className="notice error" role="alert">{update.error.message}</p> : null}
          <div className={styles.actions}>
            <button type="button" className="btn secondary" autoFocus disabled={update.isPending} onClick={() => { setConfirm(false); update.reset(); }}>Keep enabled</button>
            <button type="button" className={`btn secondary ${styles.danger}`} disabled={update.isPending} onClick={() => update.mutate({ enabled: false })}>
              {update.isPending ? 'Disabling…' : 'Disable Knock Live'}
            </button>
          </div>
        </LiveDialog>
      ) : null}
    </section>
  );
}

type ProfileType = 'personal' | 'business';
type Profile = {
  id: string;
  name: string;
  handle: string | null;
  available: boolean;
  approved: boolean;
};

export function LiveEligibility() {
  const [profileType, setType] = useState<ProfileType>('personal');
  const [status, setStatus] = useState('approved');
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState('');
  const [revoking, setRevoking] = useState<Profile | null>(null);
  const profiles = useLivePage<Profile>('eligibility', page, { profileType, status, q: query });
  const queryClient = useQueryClient();
  const approval = useMutation({
    mutationFn: ({ profile, type }: { profile: Profile; type: ProfileType }) => apiFetch(`${livePath}/eligibility/${type}/${profile.id}`, {
      method: 'PUT', body: JSON.stringify({ approved: !profile.approved }),
    }),
    onSuccess: (_, { profile }) => {
      setNotice(profile.approved ? `Live hosting access revoked for ${profile.name}.` : `Live hosting access approved for ${profile.name}.`);
      setRevoking(null);
      void queryClient.invalidateQueries({ queryKey: [...liveKey, 'eligibility'] });
    },
  });

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuery(term.trim());
    if (term.trim()) setStatus('all');
    setPage(1);
  }

  return (
    <section className="card" aria-labelledby="live-eligibility-heading">
      <div className={styles.sectionHeader}><h2 id="live-eligibility-heading">Host eligibility</h2></div>
      <form className={styles.filterForm} onSubmit={search}>
        <div className="field">
          <label htmlFor="live-profile-type">Profile type</label>
          <select id="live-profile-type" value={profileType} onChange={event => { setType(event.target.value as ProfileType); setPage(1); }}>
            <option value="personal">Personal</option>
            <option value="business">Business</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="live-profile-status">Approval</label>
          <select id="live-profile-status" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
            <option value="approved">Approved</option>
            <option value="all">All profiles</option>
          </select>
        </div>
        <div className={`field ${styles.stretchField}`}>
          <label htmlFor="live-profile-search">Find by name, handle or profile ID</label>
          <input id="live-profile-search" type="search" maxLength={100} value={term} onChange={event => setTerm(event.target.value)} />
        </div>
        <button type="submit" className="btn secondary">Search</button>
      </form>
      {notice ? <p className="notice success" role="status">{notice}</p> : null}
      {approval.error && !revoking ? <p className="notice error" role="alert">{approval.error.message}</p> : null}
      <PageFeedback query={profiles} empty={status === 'approved' ? 'No approved profiles found.' : 'No profiles match your search.'} />
      <ul className={styles.list}>
        {profiles.data?.data.map(profile => (
          <li key={profile.id} className={styles.item}>
            <div>
              <h3>{profile.name}</h3>
              <p className="muted">{profile.handle ? `@${profile.handle} · ` : ''}{profile.id}</p>
              <div className={styles.facts}>
                <span className="badge" data-tone={profile.approved ? 'success' : undefined}>{profile.approved ? 'Approved' : 'Awaiting approval'}</span>
                {!profile.available ? <span>Inactive profile</span> : null}
              </div>
            </div>
            <button type="button" className="btn secondary" disabled={approval.isPending || (!profile.approved && !profile.available)}
              aria-label={`${profile.approved ? 'Revoke Live access for' : 'Approve Live access for'} ${profile.name}`}
              onClick={() => {
                setNotice('');
                approval.reset();
                if (profile.approved) setRevoking(profile);
                else approval.mutate({ profile, type: profileType });
              }}>
              {profile.approved ? 'Revoke access' : 'Approve host'}
            </button>
          </li>
        ))}
      </ul>
      <PageButtons page={page} hasMore={profiles.data?.meta.hasMore} setPage={setPage} />
      {revoking ? (
        <LiveDialog title="Revoke hosting access?" pending={approval.isPending} onClose={() => { setRevoking(null); approval.reset(); }}>
          <p>{revoking.name} will lose access to Live hosting. Any broadcast running under this profile will close.</p>
          {approval.error ? <p className="notice error" role="alert">{approval.error.message}</p> : null}
          <div className={styles.actions}>
            <button type="button" className="btn secondary" autoFocus disabled={approval.isPending} onClick={() => { setRevoking(null); approval.reset(); }}>Cancel</button>
            <button type="button" className={`btn secondary ${styles.danger}`} disabled={approval.isPending}
              onClick={() => approval.mutate({ profile: revoking, type: profileType })}>
              {approval.isPending ? 'Revoking…' : 'Revoke access'}
            </button>
          </div>
        </LiveDialog>
      ) : null}
    </section>
  );
}
