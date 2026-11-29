'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ServiceCategory, ServiceTree } from '@anticlock/contracts';
import { AdminShell } from './AdminShell';
import { apiFetch } from '@/lib/api';

type Entry = ServiceCategory & Partial<ServiceTree>;
export function CatalogEditor({ groups = false }: { groups?: boolean }) {
  const client = useQueryClient();
  const resource = groups ? 'trees' : 'categories';
  const [editing, setEditing] = useState<Entry | null>(null);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const trees = useQuery({ queryKey: ['admin','trees'], queryFn: () => apiFetch<{data: ServiceTree[]}>('/admin/catalog/trees') });
  const categories = useQuery({ queryKey: ['admin','categories'], queryFn: () => apiFetch<{data: ServiceCategory[]}>('/admin/catalog/categories'), enabled: !groups });
  const rows = (groups ? trees.data?.data : categories.data?.data) ?? [];
  const save = useMutation({
    mutationFn: ({ value, create }: { value: Entry; create: boolean }) => apiFetch(
      `/admin/catalog/${resource}${create ? '' : `/${encodeURIComponent(value.id)}`}`,
      { method: create ? 'POST' : 'PUT', body: JSON.stringify(value) }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['admin',resource] });
      setEditing(null);
      setNotice('Saved. The app refreshes the catalog automatically.');
    },
  });
  const begin = (value?: ServiceCategory | ServiceTree) => {
    save.reset(); setNotice(''); setCreating(!value);
    setEditing(value ? { ...value } as Entry : {
      id: '', name: '', treeId: trees.data?.data[0]?.id ?? 'health', slug: '',
      description: '', icon: '', imageUrl: null, sortOrder: rows.length, status: 'draft', actionType: 'service_request',
    });
  };
  const update = (field: string, value: string | number | null) => setEditing(current => current ? { ...current, [field]: value } : null);
  const error = trees.error ?? categories.error;
  const visible = rows.filter(row => (groups || !filter || ('treeId' in row && row.treeId === filter))
    && `${row.name} ${row.id}`.toLowerCase().includes(query.toLowerCase()));
  return <AdminShell>
    <h1 className="page-title">{groups ? 'Needs groups' : 'Needs services'}</h1>
    <p className="page-sub">Manage names, descriptions, order and visibility in Needs. Disabling a group hides its services. Existing provider records are retained.</p>
    <p><a href={groups ? '/catalog/categories' : '/catalog/trees'}>{groups ? 'Manage services' : 'Manage groups'}</a></p>
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="form-grid">
        <label className="field">Search<input value={query} onChange={e => setQuery(e.target.value)} /></label>
        {!groups && <label className="field">Group<select value={filter} onChange={e => setFilter(e.target.value)}><option value="">All groups</option>{trees.data?.data.map(t => <option key={t.id} value={t.id}>{t.name}{t.status !== 'published' ? ' (disabled)' : ''}</option>)}</select></label>}
        <button className="btn primary" onClick={() => begin()}>Add {groups ? 'group' : 'service'}</button>
      </div>
      <p>{rows.filter(r => r.status === 'published').length} enabled / {rows.length} total</p>
    </div>
    {editing && <form className="card" style={{ marginBottom: 16 }} onSubmit={e => {
      e.preventDefault(); save.mutate({ value: groups ? { ...editing, slug: editing.slug || editing.id } : editing, create: creating });
    }}>
      <h2 className="section-title">{creating ? 'Add' : 'Edit'} {groups ? 'group' : 'service'}</h2>
      <div className="form-grid">
        <label className="field">ID<input required pattern="[a-z0-9_.-]+" disabled={!creating} value={editing.id} onChange={e => update('id', e.target.value)} /></label>
        <label className="field">Name<input required maxLength={180} value={editing.name} onChange={e => update('name',e.target.value)} /></label>
        {!groups && <label className="field">Group<select value={editing.treeId} onChange={e => { update('treeId',e.target.value); update('parentId',null); }}>{trees.data?.data.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
        <label className="field">Description<textarea value={editing.description ?? ''} onChange={e => update('description',e.target.value)} /></label>
        <label className="field">Order<input required type="number" step="1" value={editing.sortOrder} onChange={e => update('sortOrder',Number(e.target.value))} /></label>
        <label className="field">Visibility<select value={editing.status === 'published' ? 'published' : 'draft'} onChange={e => update('status',e.target.value)}><option value="published">Enabled</option><option value="draft">Disabled</option></select></label>
        <label className="field">Image URL<input type="url" placeholder="https://…" value={editing.imageUrl ?? ''} onChange={e => update('imageUrl',e.target.value || null)} />{editing.imageUrl && <img src={editing.imageUrl} alt="Service image preview" width={80} height={80} style={{objectFit:'cover',borderRadius:8}} />}</label>
        <label className="field">Icon<input value={editing.icon ?? ''} onChange={e => update('icon',e.target.value)} /></label>
        {groups ? <label className="field">Accent colour<input type="color" value={editing.accentColor ?? '#0054ad'} onChange={e => update('accentColor',e.target.value)} /></label> : <>
          <label className="field">Parent service<select value={editing.parentId ?? ''} onChange={e => update('parentId',e.target.value || null)}><option value="">Top level</option>{categories.data?.data.filter(c => c.treeId === editing.treeId && !c.parentId && c.id !== editing.id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="field">Service action<select value={editing.actionType ?? 'service_request'} onChange={e => update('actionType',e.target.value)}>{['service_request','appointment','class_booking','membership','event_booking','home_service','course_enrollment','product_purchase','property_enquiry','transport_booking'].map(action => <option key={action}>{action}</option>)}</select></label>
        </>}
      </div>
      {save.error && <p className="error" role="alert">{(save.error as Error).message}</p>}
      <div style={{ display: 'flex', gap: 12, marginTop: 16 }}><button className="btn primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button><button type="button" className="btn secondary" disabled={save.isPending} onClick={() => setEditing(null)}>Cancel</button></div>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="error" role="alert">{(error as Error).message}</p>}
    {save.error && !editing && <p className="error" role="alert">{(save.error as Error).message}</p>}
    <div className="card" style={{ overflowX: 'auto' }}>
      {(trees.isLoading || (!groups && categories.isLoading)) && <p>Loading…</p>}
      <table className="table"><thead><tr><th>Name</th>{!groups && <th>Group</th>}<th>Order</th><th>Visibility</th><th>Actions</th></tr></thead><tbody>
        {visible.map(row => <tr key={row.id}><td><strong>{row.name}</strong><div className="muted">{row.id}</div>{'parentId' in row && row.parentId && <small>Under {row.parentId}</small>}</td>
          {!groups && <td>{trees.data?.data.find(t => t.id === (row as ServiceCategory).treeId)?.name ?? (row as ServiceCategory).treeId}</td>}
          <td>{row.sortOrder}</td><td>{row.status === 'published' ? 'Enabled' : 'Disabled'}</td><td><div style={{ display: 'flex', gap: 8 }}><button className="btn secondary" onClick={() => begin(row)}>Edit</button><button className="btn secondary" disabled={save.isPending || Boolean(editing)} aria-label={`${row.status === 'published' ? 'Disable' : 'Enable'} ${row.name}`} onClick={() => save.mutate({ value: { ...row, status: row.status === 'published' ? 'draft' : 'published' } as Entry, create: false })}>{row.status === 'published' ? 'Disable' : 'Enable'}</button></div></td></tr>)}
      </tbody></table>
      {!visible.length && !trees.isLoading && !categories.isLoading && <p>No matching entries.</p>}
    </div>
  </AdminShell>;
}
