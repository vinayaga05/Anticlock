'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import type { FormFieldDefinition, ProviderFormSchema, ServiceCategory } from '@anticlock/contracts';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from './ListingFields.module.css';

const FIELD_TYPES = [
  'text', 'textarea', 'number', 'phone', 'email', 'dropdown', 'multiselect', 'date', 'time',
  'image', 'video', 'document', 'location', 'boolean', 'currency', 'aadhaar',
] as const;

export default function ProviderFormSchemaEditorPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canRead = hasPermission('catalog.read');
  const canWrite = hasPermission('catalog.write');
  const [draft, setDraft] = useState<ProviderFormSchema | null>(null);
  const queryKey = ['admin', 'provider', 'form-schemas', id];
  const source = useQuery({
    queryKey,
    queryFn: () => apiFetch<{ schema: ProviderFormSchema }>(`/admin/provider/form-schemas/${id}`),
    enabled: canRead,
  });
  const categories = useQuery({
    queryKey: ['admin', 'categories'],
    queryFn: () => apiFetch<{ data: ServiceCategory[] }>('/admin/catalog/categories'),
    enabled: canRead && Boolean(source.data?.schema.categoryId),
  });
  const save = useMutation({
    mutationFn: (schema: ProviderFormSchema) => apiFetch<{ schema: ProviderFormSchema }>(`/admin/provider/form-schemas/${id}`, {
      method: 'PUT',
      body: JSON.stringify({
        scope: schema.scope,
        categoryId: schema.categoryId,
        providerKinds: schema.providerKinds,
        version: schema.version,
        status: schema.status,
        sections: schema.sections,
        fields: schema.fields,
      }),
    }),
    onSuccess: result => {
      qc.setQueryData(queryKey, result);
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ['admin', 'provider', 'form-schemas'], exact: true });
    },
  });

  const schema = draft?.id === id ? draft : source.data?.schema;
  const title = schema?.scope === 'global' ? 'All service categories' : categories.data?.data.find(row => row.id === schema?.categoryId)?.name ?? schema?.categoryId;

  function updateField(index: number, patch: Partial<FormFieldDefinition>) {
    if (!schema) return;
    save.reset();
    setDraft({ ...schema, fields: schema.fields.map((field, i) => i === index ? { ...field, ...patch } : field) });
  }

  function addField() {
    if (!schema) return;
    save.reset();
    const sections = schema.sections.length ? schema.sections : [{ id: 'custom', title: 'Additional details', sortOrder: 0 }];
    setDraft({
      ...schema,
      sections,
      fields: [
        ...schema.fields,
        { key: `custom.field_${schema.fields.length + 1}`, type: 'text', label: 'New field', sectionId: sections[0].id, required: false },
      ],
    });
  }

  return (
    <AdminShell>
      <Link href="/provider/form-schemas" className={`muted ${styles.back}`}><Icon name="arrow-left" size={16} /> Listing fields</Link>
      <form onSubmit={event => {
        event.preventDefault();
        if (schema && canWrite && draft && !save.isPending) save.mutate(schema);
      }}>
        <header className="page-header">
          <PageTitle icon="layers" tone="violet" title={title ?? 'Listing fields'} />
          {schema && canWrite && <button className="btn primary" type="submit" disabled={!draft || save.isPending}>{save.isPending ? 'Saving…' : 'Save changes'}</button>}
        </header>
        {!canRead && <p className="notice" role="status">Your role cannot view listing fields.</p>}
        {canRead && source.isLoading && <p className="card" role="status">Loading listing fields…</p>}
        {source.error && <div className="notice error" role="alert">{source.error.message} <button type="button" className="btn secondary" onClick={() => void source.refetch()}>Try again</button></div>}
        {save.isError && <p className="notice error" role="alert">{save.error.message}</p>}
        {save.isSuccess && <p className="notice success" role="status">{schema?.status === 'published' ? 'Changes saved. Updated fields are picked up when provider registration reloads.' : 'Draft saved.'}</p>}
        {schema && <section className="card" aria-label="Listing fields">
          <div className="toolbar">
            <div><span className="badge">{schema.status === 'published' ? 'Published' : 'Draft'}</span> <span className="muted">Version {schema.version} · {schema.fields.length} fields</span></div>
            {canWrite && <button type="button" className="btn secondary" onClick={addField} disabled={save.isPending}><Icon name="plus" size={16} /> Add field</button>}
          </div>
          {schema.fields.length === 0 && <p className="placeholder">No fields in this form.</p>}
          <fieldset className={styles.fields} disabled={!canWrite || save.isPending}>
            {schema.fields.map((field, index) => (
              <div key={index} className={styles.fieldRow}>
                <label className="field">Label<input required value={field.label} onChange={event => updateField(index, { label: event.target.value })} /></label>
                <label className="field">Field key<input required value={field.key} onChange={event => updateField(index, { key: event.target.value })} /></label>
                <label className="field">Type<select value={field.type} onChange={event => updateField(index, { type: event.target.value as FormFieldDefinition['type'] })}>
                  {FIELD_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                </select></label>
                <label className={styles.required}><input type="checkbox" checked={Boolean(field.required)} onChange={event => updateField(index, { required: event.target.checked })} /> Required in schema</label>
              </div>
            ))}
          </fieldset>
        </section>}
      </form>
    </AdminShell>
  );
}
