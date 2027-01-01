'use client';

import { FullscreenMedia } from '@/components/media/FullscreenMedia';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MediaAsset, StubBanner } from '@anticlock/contracts';
import { useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageHeader } from '@/components/PageHeader';
import { MediaPicker } from '@/components/media/MediaPicker';
import { apiFetch } from '@/lib/api';
import { Icon } from '@/components/Icon';
import { useAuth } from '@/lib/auth';

export default function CmsPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const [pickerFor, setPickerFor] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'stubs', 'banners'],
    queryFn: () => apiFetch<{ data: StubBanner[] }>('/admin/stubs/banners'),
  });

  const setHero = useMutation({
    mutationFn: (input: { bannerId: string; mediaId: string }) =>
      apiFetch(`/admin/stubs/banners/${input.bannerId}/hero-media`, {
        method: 'PUT',
        body: JSON.stringify({ mediaId: input.mediaId }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'stubs', 'banners'] });
      qc.invalidateQueries({ queryKey: ['admin', 'media'] });
    },
  });

  function onSelect(asset: MediaAsset) {
    if (!pickerFor) return;
    setHero.mutate({ bannerId: pickerFor, mediaId: asset.id });
    setPickerFor(null);
  }

  return (
    <AdminShell>
      <PageHeader icon="image" tone="violet" title="Service banners" />
      <p className="page-sub">Assign a published banner to a service in the catalog editor and turn on Ads enabled.</p>
      {setHero.isSuccess && <p className="notice success" role="status">Banner image updated. Services using this banner pick it up when reopened or refreshed.</p>}
      <div className="card">
        {isLoading ? <p className="muted" role="status">Loading banners…</p> : null}
        {data?.data.length === 0 && <p className="muted">No service banners.</p>}
        {error ? <p className="error">{(error as Error).message}</p> : null}
        {data?.data.map(b => (
          <div
            key={b.id}
            style={{
              padding: '14px 0',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <div className="toolbar">
              <div>
                <strong>{b.title}</strong>
                <div className="muted">
                  <span className="badge">{b.status === 'published' ? 'Published' : b.status}</span>
                </div>
              </div>
              {hasPermission('cms.write') && hasPermission('media.write') && hasPermission('media.read') ? (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => { setHero.reset(); setPickerFor(b.id); }}
                  disabled={setHero.isPending}
                >
                  <Icon name="image" size={16} /> {b.heroDeliveryUrl ? 'Replace image' : 'Set image'}
                </button>
              ) : null}
            </div>
            {b.heroDeliveryUrl ? (
              <>
                <img className="hero-preview" src={b.heroDeliveryUrl} alt={b.title} />
                <FullscreenMedia kind="image" src={b.heroDeliveryUrl} title={b.title} />
              </>
            ) : (
              <p className="muted">No hero image</p>
            )}
          </div>
        ))}
      </div>
      <MediaPicker
        open={Boolean(pickerFor)}
        onClose={() => setPickerFor(null)}
        onSelect={onSelect}
        kind="image"
      />
      {setHero.isError ? (
        <p className="notice error" role="alert">{setHero.error.message}</p>
      ) : null}
    </AdminShell>
  );
}
