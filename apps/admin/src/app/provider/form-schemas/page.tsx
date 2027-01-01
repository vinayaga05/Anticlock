'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import type { ProviderFormSchema, ServiceCategory } from '@anticlock/contracts';
import { AdminShell } from '@/components/AdminShell';
import { PageHeader } from '@/components/PageHeader';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function ProviderFormSchemasPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('catalog.read');
  const canWrite = hasPermission('catalog.write');
  const schemas = useQuery({
    queryKey: ['admin', 'provider', 'form-schemas'],
    queryFn: () => apiFetch<{ data: ProviderFormSchema[] }>('/admin/provider/form-schemas'),
    enabled: canRead,
  });
  const categories = useQuery({
    queryKey: ['admin', 'categories'],
    queryFn: () => apiFetch<{ data: ServiceCategory[] }>('/admin/catalog/categories'),
    enabled: canRead,
  });

  return (
    <AdminShell>
      <PageHeader icon="layers" tone="violet" title="Listing fields" />
      {!canRead ? <p className="notice" role="status">Your role cannot view listing fields.</p> : (
        <div className="card table-wrap">
          {schemas.isLoading && <p role="status">Loading listing fields…</p>}
          {schemas.error && <div role="alert" className="notice error">{schemas.error.message} <button type="button" className="btn secondary" onClick={() => void schemas.refetch()}>Try again</button></div>}
          {schemas.data && (schemas.data.data.length ? (
            <table className="table">
              <thead><tr><th scope="col">Form</th><th scope="col">Fields</th><th scope="col">Status</th><th scope="col">Action</th></tr></thead>
              <tbody>
                {schemas.data.data.map(schema => {
                  const name = schema.scope === 'global' ? 'All service categories' : categories.data?.data.find(row => row.id === schema.categoryId)?.name ?? schema.categoryId;
                  return (
                    <tr key={schema.id}>
                      <th scope="row">{name}</th>
                      <td>{schema.fields.length}</td>
                      <td><span className="badge">{schema.status === 'published' ? 'Published' : 'Draft'}</span></td>
                      <td><Link href={`/provider/form-schemas/${schema.id}`} className="btn secondary" aria-label={`${canWrite ? 'Edit' : 'View'} fields for ${name}`}>
                        <Icon name={canWrite ? 'edit' : 'eye'} size={16} /> {canWrite ? 'Edit' : 'View'}
                      </Link></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <p className="placeholder">No listing forms are configured.</p>)}
        </div>
      )}
    </AdminShell>
  );
}
