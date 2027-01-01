'use client';

import { FullscreenMedia } from '@/components/media/FullscreenMedia';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ServiceCategory, ServiceTree } from '@anticlock/contracts';
import { AdminShell } from './AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon } from './Icon';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from './CatalogEditor.module.css';

type Entry = ServiceCategory | ServiceTree;
type Inspection = { entry: Entry; mode: 'preview' | 'edit' | 'create'; original?: Entry };
type Catalog = { groups: ServiceTree[]; services: ServiceCategory[] };

type Visibility = { label: string; visible: boolean };

const groupKey = ['admin', 'trees'];
const serviceKey = ['admin', 'categories'];
const actionLabels: Record<string, string> = {
  service_request: 'Request service',
  appointment: 'Book appointment',
  class_booking: 'Book class',
  membership: 'View memberships',
  event_booking: 'Book event',
  home_service: 'Request home service',
  course_enrollment: 'Enroll in course',
  product_purchase: 'Purchase product',
  property_enquiry: 'Contact seller',
  transport_booking: 'Book transport',
};

const isService = (entry: Entry): entry is ServiceCategory => 'treeId' in entry;
const byOrder = (a: Entry, b: Entry) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const entryLabel = (entry: Entry) => isService(entry) ? entry.parentId ? 'subcategory' : 'service' : 'group';

function visibility(entry: Entry, catalog: Catalog): Visibility {
  if (entry.status !== 'published') return { label: 'Hidden', visible: false };
  if (isService(entry)) {
    const group = catalog.groups.find(row => row.id === entry.treeId);
    if (group?.status !== 'published') return { label: 'Hidden by group', visible: false };
    const parent = catalog.services.find(row => row.id === entry.parentId);
    if (entry.parentId && parent?.status !== 'published') return { label: 'Hidden by parent', visible: false };
  }
  return { label: 'Published', visible: true };
}

function collection(entry: Entry, catalog: Catalog) {
  return isService(entry)
    ? catalog.services.filter(row => row.treeId === entry.treeId && (row.parentId ?? null) === (entry.parentId ?? null))
    : catalog.groups;
}

function path(entry: Entry, catalog: Catalog) {
  const group = isService(entry) ? catalog.groups.find(row => row.id === entry.treeId) : undefined;
  const parent = isService(entry) ? catalog.services.find(row => row.id === entry.parentId) : undefined;
  return ['Needs', group?.name, parent?.name].filter(Boolean).join(' › ');
}

function withEntry(entry: Entry, catalog: Catalog): Catalog {
  return isService(entry)
    ? { ...catalog, services: [...catalog.services.filter(row => row.id !== entry.id), entry].sort(byOrder) }
    : { ...catalog, groups: [...catalog.groups.filter(row => row.id !== entry.id), entry].sort(byOrder) };
}

function placement(entry: Entry, catalog: Catalog) {
  const visibleEntries = collection(entry, catalog).filter(row => visibility(row, catalog).visible);
  return { entries: visibleEntries, index: visibleEntries.findIndex(row => row.id === entry.id) };
}

function CatalogThumb({ entry }: { entry: Entry }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const url = entry.imageUrl;
  return (
    <span className={styles.thumb}>
      {url && url !== failedUrl ? (
        <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} />
      ) : <Icon name="layers" size={19} />}
    </span>
  );
}

function StatusPill({ status }: { status: Visibility }) {
  return <span className={`${styles.status} ${status.visible ? styles.published : ''}`}>{status.label}</span>;
}

function CatalogPreview({ entry, catalog, draft }: { entry: Entry; catalog: Catalog; draft?: boolean }) {
  const headingId = useId();
  const updated = draft ? withEntry(entry, catalog) : catalog;
  const status = visibility(entry, updated);
  const { entries, index } = placement(entry, updated);
  const gridRow = Math.floor(index / 3);
  const firstTile = Math.max(0, gridRow - 1) * 3;
  const lastTile = (gridRow + 2) * 3;
  const screenTitle = path(entry, updated);

  return (
    <section className={`card ${styles.preview}`} aria-labelledby={headingId}>
      <div className={styles.previewHeading}>
        <Icon name="eye" size={18} />
        <h2 id={headingId}>{draft ? 'After saving' : 'App preview'}</h2>
      </div>
      <p className={styles.previewPath}>{screenTitle}</p>
      {entry.imageUrl && (
        <FullscreenMedia kind="image" src={entry.imageUrl} title={entry.name || 'Service category image'}
          referrerPolicy="no-referrer" />
      )}
      <div className={styles.previewScreen}>
        <strong className={styles.screenTitle}>{screenTitle.split(' › ').at(-1)}</strong>
        {index < 0 ? (
          <div className={styles.hiddenPreview}>
            <CatalogThumb entry={entry} />
            <strong>{entry.name || 'Untitled'}</strong>
            <StatusPill status={status} />
          </div>
        ) : (
          <ol className={styles.previewGrid} start={firstTile + 1} aria-label={`Items in ${screenTitle}`}>
            {entries.slice(firstTile, lastTile).map(row => (
              <li key={row.id} className={`${styles.previewTile} ${row.id === entry.id ? styles.highlighted : ''}`}>
                {isService(row) ? (
                  <><CatalogThumb entry={row} /><span>{row.name || 'Untitled'}</span></>
                ) : (
                  <>
                    <strong>{row.name || 'Untitled'}</strong>
                    <div className={styles.groupTileItems}>
                      {updated.services.filter(item => item.treeId === row.id && !item.parentId && visibility(item, updated).visible)
                        .slice(0, 2).map(item => (
                          <div key={item.id}><CatalogThumb entry={item} /><span>{item.name}</span></div>
                        ))}
                    </div>
                  </>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
      <p className={styles.previewPosition}>
        {index < 0 ? 'Hidden from app browse' : `Position ${index + 1} of ${entries.length}`}
      </p>
      {!isService(entry) && index >= 0 && entry.imageUrl && <div className={styles.homePreview}>
        <CatalogThumb entry={entry} />
        <div><small>Home card</small><strong>{entry.name}</strong></div>
      </div>}
      <p className="muted">The app checks for catalog changes when opened and every 30 seconds while active.</p>
    </section>
  );
}

function CatalogDialog({ children, onClose, pending }: { children: ReactNode; onClose(): void; pending: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const focused = document.activeElement;
    const origin = focused instanceof HTMLElement ? focused.closest('details')?.querySelector('summary') ?? focused : null;
    element?.showModal();
    return () => {
      element?.close();
      if (origin?.isConnected) origin.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="catalog-dialog-title" onCancel={event => {
      event.preventDefault();
      if (!pending) onClose();
    }}>
      {children}
    </dialog>
  );
}

export function CatalogEditor() {
  const client = useQueryClient();
  const { hasPermission } = useAuth();
  const canRead = hasPermission('catalog.read');
  const canWrite = hasPermission('catalog.write');
  const params = useSearchParams();
  const groups = params.get('view') === 'groups';
  const groupFilter = params.get('group') ?? '';
  const search = params.get('q') ?? '';
  const visibilityFilter = params.get('visibility') ?? '';
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [selected, setSelected] = useState<string>();
  const [notice, setNotice] = useState('');

  const groupQuery = useQuery({
    queryKey: groupKey,
    queryFn: () => apiFetch<{ data: ServiceTree[] }>('/admin/catalog/trees'),
    enabled: canRead,
  });
  const serviceQuery = useQuery({
    queryKey: serviceKey,
    queryFn: () => apiFetch<{ data: ServiceCategory[] }>('/admin/catalog/categories'),
    enabled: canRead,
  });
  const bannerQuery = useQuery({
    queryKey: ['admin', 'catalog', 'banners'],
    queryFn: () => apiFetch<{ data: { id: string; title: string; status: string }[] }>('/admin/catalog/banners'),
    enabled: canRead && canWrite && Boolean(inspection && isService(inspection.entry) && inspection.mode !== 'preview'),
  });
  const banners = bannerQuery.data?.data ?? [];
  const catalog = {
    groups: groupQuery.data?.data ?? [],
    services: serviceQuery.data?.data ?? [],
  };
  const save = useMutation({
    mutationFn: ({ entry, mode }: Inspection) => {
      const resource = isService(entry) ? 'categories' : 'trees';
      const create = mode === 'create';
      const body = !isService(entry) && create ? { ...entry, slug: entry.id } : entry;
      return apiFetch(`/admin/catalog/${resource}${create ? '' : `/${encodeURIComponent(entry.id)}`}`, {
        method: create ? 'POST' : 'PUT', body: JSON.stringify(body),
      });
    },
    onSuccess: (_, { entry, original }) => {
      const updated = withEntry(entry, catalog);
      const { index } = placement(entry, updated);
      const outcome = index >= 0
        ? `Position ${index + 1} in ${path(entry, updated)}.`
        : `${visibility(entry, updated).label} in ${path(entry, updated)}.`;
      const verb = original?.status !== 'published' && entry.status === 'published' ? 'Published'
        : original?.status === 'published' && entry.status !== 'published' ? 'Saved as hidden'
        : original && original.sortOrder !== entry.sortOrder ? 'Updated order for' : 'Saved';
      const affected = (isService(entry)
        ? updated.services.some(row => row.parentId === entry.id)
        : updated.services.some(row => row.treeId === entry.id)) && index < 0;
      setNotice(`${verb} ${entry.name}. ${outcome}${affected ? ' Its services are hidden from browse.' : ''} The app updates on its next catalog refresh.`);
      setInspection(null);
      setSelected(entry.id);
      if (isService(entry)) {
        client.setQueryData(serviceKey, { ...serviceQuery.data, data: updated.services });
      } else {
        client.setQueryData(groupKey, { ...groupQuery.data, data: updated.groups });
      }
      void client.invalidateQueries({ queryKey: isService(entry) ? serviceKey : groupKey });
    },
  });
  const changeFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    window.history.replaceState(null, '', `/catalog/categories${next.size ? `?${next}` : ''}`);
    setSelected(undefined);
  };
  const error = groupQuery.error ?? serviceQuery.error;
  const loading = groupQuery.isLoading || serviceQuery.isLoading;
  const matches = (entry: Entry) => {
    const status = visibility(entry, catalog);
    const parent = isService(entry) ? catalog.services.find(row => row.id === entry.parentId) : undefined;
    return (!visibilityFilter || (visibilityFilter === 'published') === status.visible)
      && `${entry.name} ${entry.id} ${parent?.name ?? ''}`.toLowerCase().includes(search.trim().toLowerCase());
  };
  const groupedServices = catalog.groups.filter(group => !groupFilter || group.id === groupFilter).map(group => {
    const services = catalog.services.filter(row => row.treeId === group.id);
    const ordered = services.filter(row => !row.parentId).flatMap(row => [row, ...services.filter(child => child.parentId === row.id)]);
    // Keep legacy rows with missing parents discoverable for repair.
    return { group, rows: [...ordered, ...services.filter(row => !ordered.includes(row))].filter(matches) };
  }).filter(section => section.rows.length > 0);
  const rows = groups ? catalog.groups.filter(matches) : groupedServices.flatMap(section => section.rows);
  const preview = rows.find(row => row.id === selected) ?? rows.find(row => visibility(row, catalog).visible) ?? rows[0];

  function open(entry: Entry, mode: Inspection['mode'], status?: Entry['status']) {
    save.reset();
    setSelected(entry.id);
    setInspection({ entry: { ...entry, status: status ?? entry.status }, mode, original: mode === 'edit' ? entry : undefined });
  }

  function add() {
    const entry = groups ? {
      id: '', slug: '', name: '', status: 'draft' as const, sortOrder: 0, accentColor: '#0054ad',
    } : {
      id: '', treeId: groupFilter || catalog.groups[0]?.id || '', name: '', status: 'draft' as const,
      actionType: 'service_request', sortOrder: 0,
    };
    entry.sortOrder = Math.min(2147483647, Math.max(-1, ...collection(entry, catalog).map(row => row.sortOrder)) + 1);
    open(entry, 'create');
  }

  function renderRow(row: Entry) {
    const status = visibility(row, catalog);
    const parent = isService(row) && row.parentId ? catalog.services.find(item => item.id === row.parentId) : undefined;
    const isChild = isService(row) && Boolean(row.parentId);
    const { index } = placement(row, catalog);
    return (
      <tr key={row.id} className={row.id === preview?.id ? styles.selectedRow : undefined}>
        <td>
          <button type="button" className={`${styles.record} ${isChild ? styles.childRecord : ''}`} onClick={() => open(row, 'preview')}>
            {isChild && <Icon name="chevron-right" size={14} />}
            <CatalogThumb entry={row} />
            <span><strong>{row.name}</strong><small>{isChild ? parent?.name ?? 'Missing parent' : row.id}</small><small className={styles.mobileOrder}>Order {row.sortOrder}</small></span>
          </button>
        </td>
        <td className={styles.orderCell}>{row.sortOrder}</td>
        <td className={styles.positionCell}>{index < 0 ? '—' : index + 1}</td>
        <td><StatusPill status={status} /></td>
        <td className={styles.actionsCell}>
          <details className={styles.menu} name="catalog-actions" onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }} onKeyDown={event => {
            if (event.key !== 'Escape') return;
            event.currentTarget.open = false;
            event.currentTarget.querySelector('summary')?.focus();
          }}>
            <summary aria-label={`Actions for ${row.name}`}><Icon name="more" size={20} /></summary>
            <div className={styles.menuItems}>
              <button type="button" onClick={() => open(row, 'preview')}><Icon name="eye" size={16} /> App preview</button>
              {canWrite && <>
                <button type="button" onClick={() => open(row, 'edit')}><Icon name="edit" size={16} /> Edit {entryLabel(row)}</button>
                <button type="button" onClick={() => open(row, 'edit', row.status === 'published' ? 'draft' : 'published')}>
                  <Icon name="layers" size={16} /> {row.status === 'published' ? 'Hide' : 'Publish'}
                </button>
              </>}
            </div>
          </details>
        </td>
      </tr>
    );
  }

  const entry = inspection?.entry;
  const updateEntry = (updated: Entry) => setInspection(current => current ? { ...current, entry: updated } : null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canWrite && inspection) save.mutate(inspection);
  };
  const editHeading = entry && inspection?.mode === 'create' ? `Add ${entryLabel(entry)}` : entry?.name;
  const saveLabel = entry?.status === 'published' && inspection?.original?.status !== 'published' ? 'Publish'
    : entry?.status !== 'published' && inspection?.original?.status === 'published' ? 'Hide'
    : inspection?.mode === 'create' ? 'Create draft' : 'Save changes';

  return <AdminShell>
    <header className={styles.pageHeader}>
      <PageTitle icon="layers" tone="violet" title="Service categories" />
      {canWrite && <button type="button" className="btn primary" onClick={add} disabled={loading || Boolean(error) || (!groups && !catalog.groups.length)}>
        <Icon name="plus" size={17} /> Add {groups ? 'group' : 'service'}
      </button>}
    </header>
    {!canRead ? <p className="card" role="status">Your role cannot view service categories.</p> : <>
      <nav className={styles.tabs} aria-label="Catalog views">
        <Link href="/catalog/categories" aria-current={!groups ? 'page' : undefined}>Hierarchy</Link>
        <Link href="/catalog/categories?view=groups" aria-current={groups ? 'page' : undefined}>Groups</Link>
      </nav>
      {notice && <p className={styles.notice} role="status">{notice}</p>}
      {error && <div className={`card ${styles.error}`} role="alert">
        <span>{error.message}</span>
        <button type="button" className="btn secondary" onClick={() => { void groupQuery.refetch(); void serviceQuery.refetch(); }}>Try again</button>
      </div>}
      {loading ? <div className="card" role="status">Loading service categories…</div> : !error && <div className={styles.workspace}>
        <section className={`card ${styles.records}`} aria-label={groups ? 'Service groups' : 'Service hierarchy'}>
          <div className={styles.filters}>
            <label className={`field ${styles.search}`}>
              <span>Search</span>
              <span className={styles.searchInput}>
                <Icon name="search" size={16} />
                <input value={search} placeholder={groups ? 'Search groups' : 'Search services'} onChange={event => changeFilter('q', event.target.value)} />
              </span>
            </label>
            {!groups && <label className="field">Group
              <select value={groupFilter} onChange={event => changeFilter('group', event.target.value)}>
                <option value="">All groups</option>
                {catalog.groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </label>}
            <label className="field">Visibility
              <select value={visibilityFilter} onChange={event => changeFilter('visibility', event.target.value)}>
                <option value="">All statuses</option><option value="published">Published</option><option value="hidden">Hidden</option>
              </select>
            </label>
          </div>
          {rows.length ? <table className={`table ${styles.table}`}>
            <thead><tr>
              <th scope="col">{groups ? 'Group' : 'Service'}</th>
              <th scope="col" className={styles.orderCell}>Order</th>
              <th scope="col" className={styles.positionCell}>App position</th>
              <th scope="col">Visibility</th>
              <th scope="col" className={styles.actionsCell}><span className={styles.srOnly}>Actions</span></th>
            </tr></thead>
            {groups ? <tbody>{rows.map(renderRow)}</tbody> : groupedServices.map(({ group, rows: services }) => (
              <tbody key={group.id}>
                <tr className={styles.groupRow}><th colSpan={5} scope="rowgroup">
                  <Icon name="layers" size={16} /> {group.name} <span>{services.length}</span>
                </th></tr>
                {services.map(renderRow)}
              </tbody>
            ))}
          </table> : <p className="placeholder">{search || groupFilter || visibilityFilter ? 'No matching records.' : 'No categories yet.'}</p>}
        </section>
        {preview && <aside className={styles.desktopPreview}><CatalogPreview entry={preview} catalog={catalog} /></aside>}
      </div>}
      {inspection && entry && <CatalogDialog onClose={() => setInspection(null)} pending={save.isPending}>
        <header className={styles.dialogHeader}>
          <h2 id="catalog-dialog-title">{editHeading}</h2>
          <button type="button" className="btn secondary" aria-label="Close" disabled={save.isPending} onClick={() => setInspection(null)}><Icon name="close" size={18} /></button>
        </header>
        {inspection.mode === 'preview' ? (
          <div className={styles.dialogPreview}>
            <CatalogPreview entry={entry} catalog={catalog} />
            {canWrite && <button type="button" className="btn primary" onClick={() => open(entry, 'edit')}><Icon name="edit" size={16} /> Edit {entryLabel(entry)}</button>}
          </div>
        ) : <form onSubmit={submit}>
          <div className={styles.formBody}>
            <fieldset className={styles.fields} disabled={save.isPending || !canWrite}>
              <label className="field">Name<input required maxLength={180} value={entry.name} onChange={event => updateEntry({ ...entry, name: event.target.value })} /></label>
              <label className="field">ID<input required maxLength={isService(entry) ? 120 : 100} pattern={'[a-z0-9_.\\-]+'} disabled={inspection.mode !== 'create'} value={entry.id} onChange={event => {
                const id = event.target.value;
                updateEntry(isService(entry) ? { ...entry, id } : { ...entry, id, slug: id });
              }} />
                {inspection.mode === 'create' && <small>Use lowercase letters, numbers, periods, hyphens or underscores.</small>}
              </label>
              {isService(entry) && <div className={styles.formPair}>
                <label className="field">Group<select required value={entry.treeId} onChange={event => updateEntry({ ...entry, treeId: event.target.value, parentId: null })}>{catalog.groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
                <label className="field">Parent service<select value={entry.parentId ?? ''} onChange={event => updateEntry({ ...entry, parentId: event.target.value || null })}>
                  <option value="">Top level</option>
                  {catalog.services.filter(row => row.treeId === entry.treeId && !row.parentId && row.id !== entry.id).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
                </select></label>
              </div>}
              <div className={styles.formPair}>
                <label className="field">Display order<input required type="number" min={-2147483648} max={2147483647} step="1" value={Number.isNaN(entry.sortOrder) ? '' : entry.sortOrder} onChange={event => updateEntry({ ...entry, sortOrder: event.target.valueAsNumber })} /><small>Lower numbers appear earlier.</small></label>
                <label className="field">Visibility<select value={entry.status} onChange={event => updateEntry({ ...entry, status: event.target.value as Entry['status'] })}>
                  <option value="published">Published</option>
                  <option value="draft">Hidden</option>
                  {entry.status !== 'published' && entry.status !== 'draft' && <option value={entry.status}>{entry.status.replace('_', ' ')}</option>}
                </select></label>
              </div>
              {isService(entry) && <>
                <label className={styles.adSwitch}>
                  <input type="checkbox" role="switch" checked={entry.adsEnabled ?? false}
                    onChange={event => updateEntry({ ...entry, adsEnabled: event.target.checked })} />
                  Ads enabled
                </label>
                <label className="field">Service banner
                  <select value={entry.adBannerId ?? ''} disabled={bannerQuery.isLoading || bannerQuery.isError}
                    onChange={event => updateEntry({ ...entry, adBannerId: event.target.value || null })}>
                    <option value="">No banner</option>
                    {entry.adBannerId && !banners.some(banner => banner.id === entry.adBannerId) && (
                      <option value={entry.adBannerId}>{entry.adBannerId}</option>
                    )}
                    {banners.map(banner => (
                      <option key={banner.id} value={banner.id}>
                        {banner.title}{banner.status !== 'published' ? ' (unpublished)' : ''}
                      </option>
                    ))}
                  </select>
                  <small>{bannerQuery.isError
                    ? 'Could not load CMS banners. Reopen the editor to retry.'
                    : 'A published banner with a ready image can appear on this service.'}</small>
                </label>
              </>}
              <label className="field">Description<textarea rows={2} value={entry.description ?? ''} onChange={event => updateEntry({ ...entry, description: event.target.value })} /></label>
              <label className="field">{isService(entry) ? 'Service image URL' : 'Home card image URL'}<input type="url" maxLength={2048} pattern="https://.*" placeholder="https://" value={entry.imageUrl ?? ''} onChange={event => updateEntry({ ...entry, imageUrl: event.target.value || null })} />
                {!isService(entry) && <small>Needs uses images from the first two services in the group.</small>}
              </label>
              <div className={styles.formPair}>
                <label className="field">Fallback icon<input value={entry.icon ?? ''} onChange={event => updateEntry({ ...entry, icon: event.target.value })} /></label>
                {isService(entry) ? <label className="field">Service action<select value={entry.actionType ?? ''} onChange={event => updateEntry({ ...entry, actionType: event.target.value || undefined })}>
                  <option value="">Default</option>
                  {Object.entries(actionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  {entry.actionType && !(entry.actionType in actionLabels) && <option value={entry.actionType}>{entry.actionType}</option>}
                </select></label> : <label className="field">Accent colour<input type="color" value={entry.accentColor ?? '#0054ad'} onChange={event => updateEntry({ ...entry, accentColor: event.target.value })} /></label>}
              </div>
            </fieldset>
            <CatalogPreview entry={entry} catalog={catalog} draft />
          </div>
          {save.error && <p className={`error ${styles.formError}`} role="alert">{save.error.message}</p>}
          <footer className={styles.dialogFooter}>
            <button type="button" className="btn secondary" disabled={save.isPending} onClick={() => setInspection(null)}>Cancel</button>
            <button type="submit" className="btn primary" disabled={save.isPending || !canWrite}>{save.isPending ? 'Saving…' : saveLabel}</button>
          </footer>
        </form>}
      </CatalogDialog>}
    </>}
  </AdminShell>;
}
