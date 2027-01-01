'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { Icon } from '@/components/Icon';
import { PageHeader } from '@/components/PageHeader';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from './notifications.module.css';

type Notification = {
  id: string;
  mobileUserId: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
  pushDelivery?: { status: string; accepted?: number; failed?: number; errors?: string[] } | null;
};

type MobileUser = {
  id: string;
  phone: string;
  displayName: string;
};

const NOTIFICATION_TYPES = [
  'booking_confirmed',
  'booking_cancelled',
  'booking_reminder',
  'provider_assigned',
  'status_update',
  'new_message',
  'community_post_comment',
  'community_post_like',
  'order_confirmed',
  'order_shipped',
  'order_delivered',
  'system',
];

export default function NotificationsPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [selectedUserId, setSelectedUserId] = useState('');
  const [notificationTitle, setNotificationTitle] = useState('');
  const [notificationBody, setNotificationBody] = useState('');
  const [notificationType, setNotificationType] = useState('system');
  const [userQuery, setUserQuery] = useState('');

  const users = useQuery({
    queryKey: ['admin', 'mobile-users', userQuery],
    queryFn: () =>
      apiFetch<{ data: MobileUser[] }>(
        `/admin/users/mobile?q=${encodeURIComponent(userQuery)}&limit=10`
      ),
    enabled: hasPermission('catalog.read') && userQuery.length > 0,
  });

  const recentNotifications = useQuery({
    queryKey: ['admin', 'notifications', selectedUserId],
    queryFn: () =>
      apiFetch<{ notifications: Notification[]; nextCursor: string | null; unreadCount: number }>(
        `/admin/notifications/recent?userId=${selectedUserId}`
      ),
    enabled: hasPermission('catalog.read') && selectedUserId.length > 0,
  });

  const sendTestNotification = useMutation({
    mutationFn: (input: {
      userId: string;
      title: string;
      body: string;
      type: string;
    }) =>
      apiFetch<{ pushSent: boolean }>('/admin/notifications/send-test', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'notifications'] });
      setNotificationTitle('');
      setNotificationBody('');
    },
  });

  const canSend = hasPermission('catalog.write') && selectedUserId && notificationTitle && notificationBody;
  const handleSendTest = () => {
    if (!canSend || sendTestNotification.isPending) return;

    sendTestNotification.mutate({
      userId: selectedUserId,
      title: notificationTitle,
      body: notificationBody,
      type: notificationType,
    });
  };

  return (
    <AdminShell>
      <PageHeader icon="bell" tone="amber" title="Test notifications" />

      <div className={`grid-2 ${styles.workspace}`}>
        <form className="card" aria-labelledby="test-compose" onSubmit={event => { event.preventDefault(); handleSendTest(); }}>
          <h2 className="card-title" id="test-compose">Compose</h2>
          <label className="field">
            Find user
            <input type="search" value={userQuery} disabled={sendTestNotification.isPending} onChange={event => {
              setUserQuery(event.target.value);
              setSelectedUserId('');
              sendTestNotification.reset();
            }} placeholder="Name or phone" />
          </label>
          {users.data?.data.length ? (
            <label className="field">
              Recipient
              <select
                required
                disabled={sendTestNotification.isPending}
                value={selectedUserId}
                onChange={event => { setSelectedUserId(event.target.value); sendTestNotification.reset(); }}
              >
                <option value="">Select a user</option>
                {users.data.data.map((user) => (
                  <option key={user.id} value={user.id}>{user.displayName} ({user.phone})</option>
                ))}
              </select>
            </label>
          ) : null}
          {users.isLoading && <p className="muted" role="status">Searching…</p>}
          {users.isError && <p role="alert" className="notice error">{users.error.message}</p>}
          {users.data?.data.length === 0 && <p className="muted">No matching users.</p>}
          <label className="field">
            Type
            <select value={notificationType} onChange={event => setNotificationType(event.target.value)}>
              {NOTIFICATION_TYPES.map(type => <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>)}
            </select>
          </label>
          <label className="field">
            Title
            <input required value={notificationTitle} onChange={event => setNotificationTitle(event.target.value)} maxLength={100} />
          </label>
          <label className="field">
            Message
            <textarea required rows={4} value={notificationBody} onChange={event => setNotificationBody(event.target.value)} maxLength={500} />
          </label>
          <button type="submit" className="btn" disabled={!canSend || sendTestNotification.isPending}>
            <Icon name="bell" size={16} /> {sendTestNotification.isPending ? 'Sending…' : 'Send test'}
          </button>
          {sendTestNotification.isError && (
            <p className="notice error" role="alert">{sendTestNotification.error.message}</p>
          )}
          {sendTestNotification.isSuccess && (
            <p className={`notice${sendTestNotification.data.pushSent ? ' success' : ''}`} role="status">
              {sendTestNotification.data.pushSent ? 'Saved to Knock. Firebase accepted the push.' : 'Saved to Knock. Firebase accepted no pushes.'}
            </p>
          )}
        </form>

        <section className="card" aria-labelledby="test-history">
          <h2 className="card-title" id="test-history">Recent notifications</h2>
          {!selectedUserId && <div className={styles.empty}><Icon name="inbox" size={22} /> Select a recipient.</div>}
          {selectedUserId && recentNotifications.isLoading && (
            <p className="muted" role="status">Loading…</p>
          )}
          {selectedUserId && recentNotifications.error && (
            <p className="notice error" role="alert">{recentNotifications.error.message}</p>
          )}
          {selectedUserId && recentNotifications.data && (
            <>
              <p className="muted">{recentNotifications.data.unreadCount} unread · {recentNotifications.data.notifications.length} recent</p>
              {recentNotifications.data.notifications.length === 0 && <div className={styles.empty}><Icon name="inbox" size={22} /> No notifications yet.</div>}
              <ul className={styles.history}>
                {recentNotifications.data.notifications.map((notif) => (
                  <li key={notif.id} className={styles.item} data-unread={!notif.readAt || undefined}>
                    <div className={styles.itemHeading}>
                      <strong>{notif.title}</strong>
                      <span className="badge">{notif.type.replaceAll('_', ' ')}</span>
                    </div>
                    <p>{notif.body}</p>
                    <div className={styles.meta}>
                      <time dateTime={notif.createdAt}>{new Date(notif.createdAt).toLocaleString()}</time>
                      {notif.readAt ? ' · Read' : ' · Unread'}
                      {notif.pushDelivery ? ` · Push ${notif.pushDelivery.status.replaceAll('_', ' ')} (${notif.pushDelivery.accepted ?? 0} accepted, ${notif.pushDelivery.failed ?? 0} failed)` : ''}
                      {notif.pushDelivery?.errors?.length ? ` · ${notif.pushDelivery.errors.join(', ')}` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
