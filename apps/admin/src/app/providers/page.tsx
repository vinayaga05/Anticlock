'use client';

import { Suspense, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { ProviderApplicationSummary } from '@anticlock/contracts';
import { AdminShell } from '@/components/AdminShell';
import { PageHeader } from '@/components/PageHeader';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { providerCategory, providerFilters, providerStatusLabels, providerUrl, readProviderFilter } from './providerReview';
import styles from './providers.module.css';

export default function ProvidersPage() {
  return (
    <AdminShell>
      <Suspense fallback={<p role="status">Loading providers…</p>}>
        <ProvidersWorkspace />
      </Suspense>
    </AdminShell>
  );
}

function ProvidersWorkspace() {
  const { hasPermission } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const status = readProviderFilter(params.get('status'));
  const search = params.get('q')?.trim() ?? '';
  const canRead = hasPermission('provider.read');
  const canReview = hasPermission('provider.verify');
  const applications = useQuery({
    queryKey: ['admin', 'provider', 'applications', 'list', status],
    queryFn: () =>
      apiFetch<{ data: ProviderApplicationSummary[] }>(
        `/admin/provider/applications${status === 'all' ? '' : `?status=${status}`}`,
      ),
    enabled: canRead,
  });

  const rows = applications.data?.data.filter(application => {
    if (!search) return true;
    return [application.businessName, providerCategory(application)]
      .some(value => value.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  });

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    router.replace(providerUrl({ status, query: String(data.get('q') ?? '') }));
  }

  return (
    <>
      <PageHeader icon="users" tone="teal" title="Providers" />
      {!canRead ? (
        <p className="notice error" role="alert">You don’t have permission to view providers.</p>
      ) : (
        <>
          <nav aria-label="Provider status" className={styles.filterBar}>
            {providerFilters.map(filter => (
              <Link
                key={filter}
                className={`tab ${status === filter ? 'active' : ''}`}
                aria-current={status === filter ? 'page' : undefined}
                href={providerUrl({ status: filter, query: search })}
              >
                {filter === 'all' ? 'All providers' : providerStatusLabels[filter]}
              </Link>
            ))}
          </nav>

          <section className={`card ${styles.queue}`} aria-label="Provider records">
            <div className={styles.queueToolbar}>
              <form key={search} className={styles.search} role="search" onSubmit={submitSearch}>
                <div className={styles.searchField}>
                  <Icon name="search" />
                  <input
                    aria-label="Search providers by business or service"
                    name="q"
                    type="search"
                    defaultValue={search}
                    placeholder="Search business or service"
                  />
                </div>
                <button className="btn secondary" type="submit">Search</button>
                {search ? (
                  <Link className="btn secondary" href={providerUrl({ status })}>Clear</Link>
                ) : null}
              </form>
              {rows ? <span className="muted" role="status">{rows.length} {rows.length === 1 ? 'provider' : 'providers'}</span> : null}
            </div>

            {applications.isPending ? <p className={styles.queueMessage} role="status">Loading providers…</p> : null}
            {applications.isError ? (
              <div className={styles.queueMessage} role="alert">
                <p className="error">{applications.error.message}</p>
                <button className="btn secondary" type="button" onClick={() => applications.refetch()}>Try again</button>
              </div>
            ) : null}

            {rows?.length === 0 && !applications.isError ? (
              <div className={styles.queueMessage}>
                <strong>{search ? 'No matching providers' : 'No providers in this view'}</strong>
                <p className="muted">
                  {search
                    ? 'Try another business or service name.'
                    : status === 'pending_review'
                      ? 'New mobile applications will appear here after submission.'
                      : 'Provider applications will appear here when they reach this status.'}
                </p>
              </div>
            ) : null}

            {rows?.length ? (
              <div className="table-wrap">
                <table className={`table ${styles.providerTable}`} aria-label="Providers">
                  <thead>
                    <tr>
                      <th scope="col">Business</th>
                      <th scope="col" className={styles.serviceColumn}>Service category</th>
                      <th scope="col">Status</th>
                      <th scope="col" className={styles.dateColumn}>Submitted</th>
                      <th scope="col" className={styles.actionColumn}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(application => {
                      const category = providerCategory(application);
                      const action =
                        canReview && application.status === 'pending_review' ? 'Review' : 'View';
                      return (
                        <tr key={application.id}>
                          <td>
                            <strong>{application.businessName}</strong>
                            <span className={`muted ${styles.mobileCategory}`}>{category}</span>
                          </td>
                          <td className={styles.serviceColumn}>{category}</td>
                          <td><span className={`badge ${styles[application.status]}`}>{providerStatusLabels[application.status]}</span></td>
                          <td className={styles.dateColumn}>
                            {application.submittedAt ? (
                              <time dateTime={application.submittedAt}>
                                {new Date(application.submittedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
                              </time>
                            ) : 'Not provided'}
                          </td>
                          <td className={styles.actionColumn}>
                            <Link
                              className="btn secondary"
                              href={providerUrl({ id: application.id, status, query: search })}
                              aria-label={`${action} ${application.businessName}`}
                            >
                              {action}
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        </>
      )}
    </>
  );
}
