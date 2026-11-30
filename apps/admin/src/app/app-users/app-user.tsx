'use client';

import { useState } from 'react';
import { Icon } from '@/components/Icon';
import styles from './app-users.module.css';

export type AppUser = {
  id: string;
  displayName: string;
  phone: string;
  avatarUrl: string | null;
  bio: string | null;
  location: string | null;
  website: string | null;
  isActive: boolean;
  isPrivate: boolean;
  allowMessages: boolean;
  allowFollowRequests: boolean;
  showFollowerLists: boolean;
  createdAt: string;
  updatedAt: string;
  interestsCompletedAt: string | null;
};

const AVATAR_TONES = ['blue', 'purple', 'orange', 'green'];
const joinedDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const joinedTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const activityTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

export const displayName = (user: AppUser) => user.displayName.trim() || 'Unnamed user';
export const formatPhone = (phone: string) => phone.replace(/^(\+91)(\d{5})(\d{5})$/, '$1 $2 $3');
export const formatJoinedDate = (date: Date) => joinedDate.format(date);
export const formatJoinedTime = (date: Date) => joinedTime.format(date);
export const formatActivityTime = (isoDate: string) => activityTime.format(new Date(isoDate));

export function UserAvatar({ user, className = '' }: { user: AppUser; className?: string }) {
  const initials = displayName(user).split(/\s+/).slice(0, 2)
    .map(word => Array.from(word)[0]).join('').toLocaleUpperCase();
  const tone = AVATAR_TONES[Number.parseInt(user.id.slice(-2), 16) % AVATAR_TONES.length] ?? AVATAR_TONES[0];

  return (
    <span className={`${styles.avatar} ${className}`} data-tone={tone} aria-hidden="true">
      {initials}
      {user.avatarUrl && (
        <img src={user.avatarUrl} alt="" loading="lazy"
          onError={event => { event.currentTarget.hidden = true; }} />
      )}
    </span>
  );
}

export function StatusBadge({ active }: { active: boolean }) {
  return <span className={styles.statusBadge} data-active={active}>{active ? 'Active' : 'Inactive'}</span>;
}

export function CopyUserId({ user }: { user: AppUser }) {
  const [feedback, setFeedback] = useState<'copied' | 'error' | null>(null);

  async function copyId() {
    try {
      await navigator.clipboard.writeText(user.id);
      setFeedback('copied');
    } catch {
      setFeedback('error');
    }
  }

  return (
    <>
      <button className={styles.copyButton} type="button" onClick={() => void copyId()}
        aria-label={`Copy user ID for ${displayName(user)}`} title={feedback === 'copied' ? 'ID copied' : 'Copy user ID'}>
        <Icon name={feedback === 'copied' ? 'check' : 'copy'} size={16} />
      </button>
      <span className="sr-only" role="status">{feedback === 'copied' ? 'User ID copied to clipboard.' : ''}</span>
      {feedback === 'error' && <span className={styles.copyError} role="alert">Couldn’t copy ID</span>}
    </>
  );
}
