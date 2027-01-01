'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ManagedShopOffer, ShopOfferStatus, ShopQuoteAdminEnquiry } from '@anticlock/contracts';
import { AdminShell } from '@/components/AdminShell';
import { Icon } from '@/components/Icon';
import { PageHeader } from '@/components/PageHeader';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const offersKey = ['admin', 'shop', 'offers'];
const quotesKey = ['admin', 'shop', 'quotes'];
const labels: Record<ShopOfferStatus, string> = {
  pending_review: 'Awaiting review',
  active: 'Approved',
  rejected: 'Rejected',
  disabled: 'Disabled',
};

export default function LocalShopAdminPage() {
  const { hasPermission } = useAuth();
  const [section, setSection] = useState<'offers' | 'enquiries'>('offers');
  return (
    <AdminShell>
      <PageHeader icon="store" tone="amber" title="Local Shop" />
      {!hasPermission('catalog.read') ? <p className="notice error" role="alert">You don’t have access to Local Shop.</p> : <>
        <div className="toolbar">
          <nav className="tabs" aria-label="Local Shop views">
            <button className={`tab${section === 'offers' ? ' active' : ''}`} type="button"
              aria-pressed={section === 'offers'} onClick={() => setSection('offers')}><Icon name="gift" size={16} /> Offers</button>
            <button className={`tab${section === 'enquiries' ? ' active' : ''}`} type="button"
              aria-pressed={section === 'enquiries'} onClick={() => setSection('enquiries')}><Icon name="inbox" size={16} /> Enquiries</button>
          </nav>
        </div>
        {section === 'offers' ? <Offers canWrite={hasPermission('catalog.write')} /> : <Enquiries canWrite={hasPermission('moderation.act')} />}
      </>}
    </AdminShell>
  );
}

function Offers({ canWrite }: { canWrite: boolean }) {
  const client = useQueryClient();
  const [filter, setFilter] = useState<ShopOfferStatus | ''>('pending_review');
  const [offer, setOffer] = useState<ManagedShopOffer | null>(null);
  const [note, setNote] = useState('');
  const query = useQuery({
    queryKey: [...offersKey, filter],
    queryFn: ({ signal }) => apiFetch<{ offers: ManagedShopOffer[] }>(
      `/admin/shop/offers${filter ? `?status=${filter}` : ''}`, { signal },
    ),
  });
  const reports = useQuery({
    queryKey: [...offersKey, 'reports', offer?.id],
    queryFn: ({ signal }) => apiFetch<{ reports: Array<{ details: string; createdAt: string }> }>(
      `/admin/shop/offers/${offer?.id}/reports`, { signal },
    ),
    enabled: Boolean(offer?.reportCount),
  });
  const update = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'active' | 'rejected' | 'disabled' }) =>
      apiFetch(`/admin/shop/offers/${id}`, {
        method: 'PUT', body: JSON.stringify({ status, ...(note.trim() ? { note: note.trim() } : {}) }),
      }),
    onSuccess: () => { setOffer(null); setNote(''); void client.invalidateQueries({ queryKey: offersKey }); },
  });

  return <div className="page-stack">
    <section className="card" aria-label="Local offers">
      <div className="field filter-field">
        <label htmlFor="offer-status">Offer status</label>
        <select id="offer-status" value={filter} onChange={event => {
          setFilter(event.target.value as ShopOfferStatus | '');
          setOffer(null);
        }}>
          <option value="">All offers</option>
          {Object.entries(labels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
        </select>
      </div>
      {query.isPending && <p role="status">Loading offers…</p>}
      {query.error && <p className="notice error" role="alert">{query.error.message}</p>}
      {query.data?.offers.length === 0 && <p>No offers match this status.</p>}
      {query.data?.offers.length ? <div className="table-wrap"><table className="table">
        <thead><tr><th>Offers</th><th>Shop</th><th>Status</th><th>Reports</th><th>Redemptions</th><th>Actions</th></tr></thead>
        <tbody>{query.data.offers.map(row => <tr key={row.id}>
          <td><strong>{row.title}</strong></td><td>{row.shopName} · {row.branch.name}</td>
          <td><span className="badge" data-tone={row.status === 'active' ? 'success' : row.status === 'pending_review' ? 'warning' : undefined}>{labels[row.status]}</span></td>
          <td>{row.reportCount}</td><td>{row.redemptionCount}</td>
          <td><button type="button" className="btn secondary small" onClick={() => {
            setOffer(row); setNote(''); update.reset();
          }}>Inspect</button></td>
        </tr>)}</tbody>
      </table></div> : null}
    </section>
    {offer && <section className="card" aria-label="Offer details">
      <h2>{offer.title}</h2>
      <p>{offer.shopName} · {offer.branch.address}</p>
      <p>{offer.kind === 'online' ? 'Online' : 'In store'} · {new Date(offer.startsAt).toLocaleString()} to {new Date(offer.endsAt).toLocaleString()}</p>
      <p>{offer.terms}</p>
      {offer.reviewNote && <p>Previous review · {offer.reviewNote}</p>}
      {reports.isLoading && <p>Loading reports…</p>}
      {reports.error && <p role="alert">{reports.error.message}</p>}
      {reports.data?.reports.length ? <>
        <h3>Reports</h3>
        <ul>{reports.data.reports.map((report, index) => <li key={`${report.createdAt}-${index}`}>{report.details}</li>)}</ul>
      </> : null}
      {canWrite && (offer.status === 'pending_review' || offer.status === 'active') && <>
        <div className="field">
          <label htmlFor="offer-note">Review note</label>
          <textarea id="offer-note" maxLength={1000} value={note} onChange={event => setNote(event.target.value)} />
        </div>
        {update.error && <p className="notice error" role="alert">{update.error.message}</p>}
        <div className="actions">
          {offer.status === 'pending_review' && <>
            <button type="button" className="btn" disabled={update.isPending}
              onClick={() => update.mutate({ id: offer.id, status: 'active' })}>Approve</button>
            <button type="button" className="btn secondary" disabled={update.isPending || !note.trim()}
              onClick={() => update.mutate({ id: offer.id, status: 'rejected' })}>Reject</button>
          </>}
          {offer.status === 'active' && <button type="button" className="btn secondary" disabled={update.isPending || !note.trim()}
            onClick={() => update.mutate({ id: offer.id, status: 'disabled' })}>Disable offer</button>}
        </div>
      </>}
    </section>}
  </div>;
}

function Enquiries({ canWrite }: { canWrite: boolean }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: quotesKey,
    queryFn: ({ signal }) => apiFetch<{ enquiries: ShopQuoteAdminEnquiry[] }>('/admin/shop/quotes', { signal }),
  });
  const update = useMutation({
    mutationFn: ({ businessId, enabled }: { businessId: string; enabled: boolean }) =>
      apiFetch(`/admin/shop/quotes/merchants/${businessId}`, {
        method: 'PUT', body: JSON.stringify({ enabled }),
      }),
    onSuccess: () => void client.invalidateQueries({ queryKey: quotesKey }),
  });
  return <section className="card" aria-label="Local enquiries">
    {query.isPending && <p role="status">Loading enquiries…</p>}
    {query.error && <p className="notice error" role="alert">{query.error.message}</p>}
    {update.error && <p className="notice error" role="alert">{update.error.message}</p>}
    {query.data?.enquiries.length === 0 && <p>No local enquiries yet.</p>}
    {query.data?.enquiries.length ? <div className="table-wrap"><table className="table">
      <thead><tr><th>Enquiry</th><th>Locality</th><th>Replies</th><th>First reply</th><th>Expires</th><th>Shop enquiry access</th></tr></thead>
      <tbody>{query.data.enquiries.map(row => <tr key={row.id}>
        <td><code>{row.id}</code></td><td>{row.locality}</td><td>{row.replyCount} / {row.recipientCount}</td>
        <td>{row.firstReplyAt ? new Date(row.firstReplyAt).toLocaleString() : 'Awaiting reply'}</td>
        <td>{new Date(row.expiresAt).toLocaleString()}</td>
        <td>{row.merchants.map(merchant => <div key={merchant.businessId} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <span>{merchant.name}{row.selectedBusinessId === merchant.businessId ? ' (selected)' : ''}</span>
          {canWrite ? <button type="button" className="btn secondary small" disabled={update.isPending}
            aria-label={`${merchant.enabled ? 'Disable' : 'Enable'} enquiries for ${merchant.name}`}
            onClick={() => update.mutate({ businessId: merchant.businessId, enabled: !merchant.enabled })}>
            {merchant.enabled ? 'Disable' : 'Enable'}
          </button> : <span>{merchant.enabled ? 'Enabled' : 'Disabled'}</span>}
        </div>)}</td>
      </tr>)}</tbody>
    </table></div> : null}
  </section>;
}
