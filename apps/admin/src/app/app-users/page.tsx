'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from './app-users.module.css';
import {
  CopyUserId, displayName, formatJoinedDate, formatJoinedTime, formatPhone, StatusBadge, UserAvatar, type AppUser,
} from './app-user';

type Result = {
  data: AppUser[];
  meta: { total: number; page: number; limit: number; totalPages: number };
};

type AccountStatus = 'all' | 'active' | 'inactive';

const PAGE_SIZES = [24, 48, 96];
const number = new Intl.NumberFormat();
const userCount = (total: number) => `${number.format(total)} ${total === 1 ? 'user' : 'users'}`;

type DirectoryState = {
  search: string;
  q: string;
  status: AccountStatus;
  page: number;
  limit: number;
};

const defaultDirectory: DirectoryState = { search: '', q: '', status: 'all', page: 1, limit: PAGE_SIZES[0] };

function UserRow({ user }: { user: AppUser }) {
  const name = displayName(user);
  const joined = new Date(user.createdAt);

  return (
    <tr>
      <td>
        <div className={styles.identity}>
          <UserAvatar user={user} />
          <div className={styles.userText}>
            <strong className={styles.name}>{name}</strong>
            <div className={styles.idRow}>
              <span>{user.id.slice(0, 8)}…{user.id.slice(-6)}</span>
              <CopyUserId user={user} />
            </div>
            <div className={styles.compactPhone}>{formatPhone(user.phone)}</div>
            <div className={styles.compactStatus}><StatusBadge active={user.isActive} /></div>
          </div>
        </div>
      </td>
      <td className={styles.phoneColumn}>{formatPhone(user.phone)}</td>
      <td className={styles.locationColumn}>{user.location || 'Not added'}</td>
      <td className={styles.joinedColumn}>
        <time dateTime={user.createdAt} className={styles.joined}>
          {formatJoinedDate(joined)}
          <span>{formatJoinedTime(joined)}</span>
        </time>
      </td>
      <td className={styles.statusColumn}><StatusBadge active={user.isActive} /></td>
      <td className={styles.actionColumn}>
        <Link className={styles.detailButton} href={`/app-users/${user.id}`} aria-label={`View details for ${name}`}>
          View <Icon name="arrow-right" size={16} />
        </Link>
      </td>
    </tr>
  );
}

export default function AppUsersPage() {
  const { user, hasPermission } = useAuth();
  const permitted = hasPermission('users.read');
  const cacheKey = user ? `anticlock.admin.app-users.${user.id}` : null;
  const [directory, setDirectory] = useState<DirectoryState>(defaultDirectory);
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  const { search, q, status, page, limit } = directory;
  const ready = permitted && cacheKey !== null && restoredFor === cacheKey;

  useEffect(() => {
    if (!permitted || !cacheKey) return;
    try {
      const saved = sessionStorage.getItem(cacheKey);
      setDirectory(saved ? { ...defaultDirectory, ...JSON.parse(saved) } : defaultDirectory);
    } catch {
      setDirectory(defaultDirectory);
    }
    setRestoredFor(cacheKey);
  }, [cacheKey, permitted]);

  useEffect(() => {
    if (!ready || !cacheKey) return;
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify(directory));
    } catch {
      // Storage may be disabled by the browser.
    }
  }, [cacheKey, directory, ready]);

  const query = useQuery({
    queryKey: ['admin', 'app-users', q, status, page, limit],
    enabled: ready,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => apiFetch<Result>(
      `/admin/app-users?${new URLSearchParams({ q, status, page: String(page), limit: String(limit) })}`,
      { signal },
    ),
  });

  const result = ready && !query.isError ? query.data : undefined;
  const hasFilters = Boolean(q || status !== 'all');
  const lastPage = Math.max(1, result?.meta.totalPages ?? 1);
  const displayedPage = result?.meta.page ?? page;
  const firstShown = result?.data.length ? (displayedPage - 1) * result.meta.limit + 1 : 0;
  const lastShown = firstShown + (result?.data.length ?? 0) - 1;
  const range = firstShown === lastShown ? number.format(firstShown) : `${number.format(firstShown)}–${number.format(lastShown)}`;

  useEffect(() => {
    if (result && !query.isPlaceholderData && displayedPage > lastPage) {
      setDirectory(previous => ({ ...previous, page: lastPage }));
    }
  }, [displayedPage, lastPage, query.isPlaceholderData, result]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDirectory(previous => ({ ...previous, q: search.trim(), page: 1 }));
  }

  function clear() {
    setDirectory(previous => ({ ...defaultDirectory, limit: previous.limit }));
  }

  return (
    <AdminShell>
      <div className={styles.heading}>
        <PageTitle icon="user" tone="teal" title="App users" />
        {result && <span className={styles.count} role="status">{userCount(result.meta.total)}</span>}
      </div>
      {!permitted ? (
        <p className="notice error" role="alert">You do not have permission to view app users.</p>
      ) : (
        <>
          <form className={styles.filters} onSubmit={submit}>
            <label className={styles.search}>
              <span className="sr-only">Search by name, phone or user ID</span>
              <Icon name="search" size={21} />
              <input type="search" value={search} maxLength={100} placeholder="Search name, phone or user ID"
                onChange={event => setDirectory({ ...directory, search: event.target.value })} />
              <kbd aria-hidden="true">Enter</kbd>
            </label>
            <button className="btn" type="submit">Search</button>
            <label className={styles.statusFilter}>
              <span className="sr-only">Account status</span>
              <select value={status} onChange={event => setDirectory({ ...directory, status: event.target.value as AccountStatus, page: 1 })}>
                <option value="all">Status: All</option>
                <option value="active">Status: Active</option>
                <option value="inactive">Status: Inactive</option>
              </select>
              <Icon name="chevron-down" size={16} />
            </label>
            <button className={styles.clearButton} type="button" onClick={clear} disabled={!hasFilters && !search}>
              Clear
            </button>
            <button className={`icon-button ${styles.refreshButton}`} type="button" aria-label="Refresh app users" title="Refresh app users"
              disabled={!ready || query.isFetching} onClick={() => void query.refetch()}>
              <Icon name="refresh" size={20} />
            </button>
          </form>

          {(!ready || query.isLoading) && <p className={styles.state} role="status">Loading app users…</p>}
          {query.isError && (
            <div className={`notice error ${styles.state}`} role="alert">
              <span>{query.error.message || 'Couldn’t load app users.'}</span>
              <button type="button" className="btn secondary" onClick={() => void query.refetch()}>Retry</button>
            </div>
          )}
          {result && (
            <section aria-label="App user records" aria-busy={query.isFetching}>
              {result.data.length ? (
                <div className={styles.directory}>
                  <table className={`table ${styles.userTable}`} aria-label="App users">
                    <thead>
                      <tr>
                        <th scope="col">User</th>
                        <th scope="col" className={styles.phoneColumn}>Phone</th>
                        <th scope="col" className={styles.locationColumn}>Location</th>
                        <th scope="col" className={styles.joinedColumn}>Joined</th>
                        <th scope="col" className={styles.statusColumn}>Status</th>
                        <th scope="col" className={styles.actionColumn}>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.data.map(user => <UserRow key={user.id} user={user} />)}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className={styles.empty}>
                  <Icon name="users" size={26} />
                  <h2>{hasFilters ? 'No matching users' : 'No app users yet'}</h2>
                  {hasFilters && <button type="button" className="btn secondary" onClick={clear}>Clear filters</button>}
                </div>
              )}

              <div className={styles.pagination}>
                <span>{firstShown ? `Showing ${range} of ${userCount(result.meta.total)}` : 'Showing 0 users'}</span>
                <div className={styles.pageControls} aria-label="App users pagination" role="group">
                  <label className={styles.pageSize}>
                    <span className="sr-only">Users per page</span>
                    <select value={limit} onChange={event => setDirectory({ ...directory, limit: Number(event.target.value), page: 1 })}>
                      {PAGE_SIZES.map(size => <option key={size} value={size}>{size} per page</option>)}
                    </select>
                    <Icon name="chevron-down" size={16} />
                  </label>
                  <button type="button" className="btn secondary" disabled={page <= 1 || query.isFetching}
                    onClick={() => setDirectory({ ...directory, page: page - 1 })}>Previous</button>
                  <span className={styles.currentPage} aria-current="page" aria-label={`Page ${displayedPage} of ${lastPage}`}>{displayedPage}</span>
                  <button type="button" className="btn secondary" disabled={page >= lastPage || query.isFetching}
                    onClick={() => setDirectory({ ...directory, page: page + 1 })}>Next</button>
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </AdminShell>
  );
}
