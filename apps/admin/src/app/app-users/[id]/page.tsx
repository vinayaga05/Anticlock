'use client';

import { FullscreenMedia } from '@/components/media/FullscreenMedia';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon, type IconName } from '@/components/Icon';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { CopyUserId, displayName, formatActivityTime, formatJoinedDate, formatPhone, StatusBadge, UserAvatar, type AppUser } from '../app-user';
import styles from './user-details.module.css';
import { UserContent } from './UserContent';

type PrivacySetting = { label: string; value: string; tone: 'blue' | 'positive' | 'neutral'; icon: IconName };

function UserProfile({ user }: { user: AppUser }) {
  const profileFields = [
    { label: 'Phone', value: formatPhone(user.phone), fallback: 'Not added' },
    { label: 'Location', value: user.location, fallback: 'Not added' },
    { label: 'Website', value: user.website, fallback: 'Not added' },
    { label: 'Bio', value: user.bio, fallback: 'No bio added' },
  ];
  const privacy: PrivacySetting[] = [
    { label: 'Profile visibility', value: user.isPrivate ? 'Private' : 'Public', tone: user.isPrivate ? 'neutral' : 'blue', icon: user.isPrivate ? 'lock' : 'globe' },
    { label: 'Messages', value: user.allowMessages ? 'Allowed' : 'Blocked', tone: user.allowMessages ? 'positive' : 'neutral', icon: user.allowMessages ? 'check' : 'lock' },
    { label: 'Follow requests', value: user.allowFollowRequests ? 'Allowed' : 'Blocked', tone: user.allowFollowRequests ? 'positive' : 'neutral', icon: user.allowFollowRequests ? 'check' : 'lock' },
    { label: 'Follower lists', value: user.showFollowerLists ? 'Visible' : 'Hidden', tone: user.showFollowerLists ? 'positive' : 'neutral', icon: user.showFollowerLists ? 'eye' : 'lock' },
  ];
  const activity = [
    { label: 'Registered', date: user.createdAt },
    { label: 'Interests completed', date: user.interestsCompletedAt },
    { label: 'Profile updated', date: user.updatedAt },
  ];

  return (
    <>
      <section className={`card ${styles.summary}`} aria-label="Account summary">
        <UserAvatar user={user} className={styles.avatar} />
        <div className={styles.identity}>
          <div className={styles.identityHeading}>
            <h2>{displayName(user)}</h2>
            <StatusBadge active={user.isActive} />
          </div>
          <div className={styles.idRow}>
            <span>User ID</span>
            <span>{user.id}</span>
            <CopyUserId user={user} />
          </div>
        </div>
        <div className={styles.summaryFact}>
          <Icon name="phone" size={24} />
          <span className="sr-only">Phone</span>
          <span>{formatPhone(user.phone)}</span>
        </div>
        <div className={styles.summaryFact}>
          <Icon name="calendar" size={24} />
          <time dateTime={user.createdAt}>Joined {formatJoinedDate(new Date(user.createdAt))}</time>
        </div>
      </section>

      <div className={styles.grid}>
        <section className={`card ${styles.panel} ${styles.profile}`} aria-labelledby="profile-heading">
          <h2 id="profile-heading" className={styles.panelHeading}><Icon name="user" size={24} /> Profile information</h2>
          <dl className={styles.profileRows}>
            {profileFields.map(({ label, value, fallback }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className={value ? undefined : 'muted'}>{value || fallback}</dd>
              </div>
            ))}
          </dl>
          {user.avatarUrl && (
            <div style={{ padding: '0 22px 16px' }}>
              <FullscreenMedia kind="image" src={user.avatarUrl} title={`${displayName(user)} profile photo`} />
            </div>
          )}
        </section>

        <div className={styles.side}>
          <section className={`card ${styles.panel}`} aria-labelledby="privacy-heading">
            <h2 id="privacy-heading" className={styles.panelHeading}><Icon name="shield" size={24} /> Privacy &amp; permissions</h2>
            <dl className={styles.privacyRows}>
              {privacy.map(setting => (
                <div key={setting.label}>
                  <dt>{setting.label}</dt>
                  <dd>
                    <span className={styles.privacyBadge} data-tone={setting.tone}>
                      <Icon name={setting.icon} size={16} /> {setting.value}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className={`card ${styles.panel}`} aria-labelledby="activity-heading">
            <h2 id="activity-heading" className={styles.panelHeading}><Icon name="clock" size={24} /> Account activity</h2>
            <ol className={styles.timeline}>
              {activity.map(({ label, date }) => (
                <li key={label}>
                  <strong>{label}</strong>
                  {date ? <time dateTime={date}>{formatActivityTime(date)}</time> : <span>Not completed</span>}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
      <p className={styles.readOnly}><Icon name="lock" size={16} /> Profile information is read-only.</p>
    </>
  );
}

export default function AppUserDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { hasPermission } = useAuth();
  const permitted = hasPermission('users.read');
  const canReadContent = permitted && hasPermission('media.read');
  const user = useQuery({
    queryKey: ['admin', 'app-users', 'detail', id],
    enabled: permitted && Boolean(id),
    queryFn: ({ signal }) => apiFetch<{ data: AppUser }>(`/admin/app-users/${encodeURIComponent(id)}`, { signal }),
    retry: (count, error) => !(error instanceof ApiClientError && error.status < 500) && count < 1,
  });
  const record = user.isError ? undefined : user.data?.data;
  const missing = user.error instanceof ApiClientError && user.error.status === 404;

  return (
    <AdminShell breadcrumbs={[
      { label: 'App users', href: '/app-users' },
      { label: record ? displayName(record) : 'User details' },
    ]}>
      <Link href="/app-users" className={styles.backLink}><Icon name="arrow-left" size={18} /> Back to users</Link>
      <div className={`page-header ${styles.pageHeader}`}>
        <PageTitle icon="user" tone="teal" title="User details" />
        {canReadContent && record && (
          <a href="#user-content-heading" className="btn secondary"><Icon name="image" size={18} /> Media and posts</a>
        )}
        {permitted && (
          <button type="button" className="icon-button" aria-label="Refresh user details" title="Refresh user details"
            onClick={() => void user.refetch()} disabled={user.isFetching}>
            <Icon name="refresh" size={20} />
          </button>
        )}
      </div>

      {!permitted && <p className="notice error" role="alert">You do not have permission to view app users.</p>}
      {permitted && user.isLoading && <p className={`card ${styles.state}`} role="status">Loading user details…</p>}
      {permitted && user.isError && (
        <div className={`notice error ${styles.state}`} role="alert">
          <span>{missing ? 'This user could not be found.' : user.error.message || 'Couldn’t load user details.'}</span>
          {!missing && <button type="button" className="btn secondary" onClick={() => void user.refetch()}>Retry</button>}
        </div>
      )}
      {permitted && record && <UserProfile user={record} />}
      {canReadContent && record && <UserContent key={record.id} userId={record.id} />}
    </AdminShell>
  );
}
