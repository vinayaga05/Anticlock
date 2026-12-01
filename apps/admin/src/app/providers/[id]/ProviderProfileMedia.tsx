'use client';

import type { BusinessProfile, ProviderApplicationAdminDetail } from '@anticlock/contracts';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { FullscreenMedia } from '@/components/media/FullscreenMedia';
import { API_URL } from '@/lib/api';
import styles from '../providers.module.css';

type Preview = { kind: 'image' | 'video'; url: string; label: string };
type PublicMedia = Pick<BusinessProfile, 'avatarUrl' | 'coverUrl' | 'gallery'>;

function profilePreviews(profile: PublicMedia | undefined): Preview[] {
  if (!profile) return [];
  return [
    ...(profile.avatarUrl ? [{ kind: 'image' as const, url: profile.avatarUrl, label: 'App profile photo' }] : []),
    ...(profile.coverUrl ? [{ kind: 'image' as const, url: profile.coverUrl, label: 'App cover photo' }] : []),
    ...profile.gallery.map((item, index) => ({
      kind: item.kind,
      url: item.url,
      label: `App gallery ${item.kind === 'image' ? 'photo' : 'video'} ${index + 1}`,
    })),
  ];
}

function submittedPreviews(application: ProviderApplicationAdminDetail): Preview[] {
  const { logoMediaId, coverMediaIds } = application.commonPayload.profile ?? {};
  return (application.mediaPreviews ?? []).flatMap((item, index) => {
    if (!item.url || item.kind === 'document') return [];
    const cover = coverMediaIds?.indexOf(item.mediaId) ?? -1;
    const label = item.kind === 'video' ? 'Submitted introduction video'
      : item.mediaId === logoMediaId ? 'Submitted profile photo'
      : cover >= 0 ? `Submitted cover photo ${cover + 1}`
      : `Submitted photo ${index + 1}`;
    return [{ kind: item.kind, url: item.url, label }];
  });
}

export function ProviderProfileMedia({ application }: { application: ProviderApplicationAdminDetail }) {
  const { providerId } = application;
  const [selectedUrl, setSelectedUrl] = useState<string>();
  const [failedUrl, setFailedUrl] = useState<string>();
  const inlineVideo = useRef<HTMLVideoElement>(null);
  const publicProfile = useQuery({
    queryKey: ['admin', 'provider', 'public-profile-media', providerId],
    enabled: application.status === 'approved' && Boolean(providerId),
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(`${API_URL}/v1/business-profiles/${encodeURIComponent(providerId!)}`,
        { credentials: 'omit', signal });
      if (!response.ok) throw new Error('Couldn’t load the current app profile.');
      return (await response.json() as { business: PublicMedia }).business;
    },
  });
  const previews = [...profilePreviews(publicProfile.data), ...submittedPreviews(application)]
    .filter((item, index, items) => items.findIndex(other => other.url === item.url) === index);
  const selected = previews.find(item => item.url === selectedUrl) ?? previews[0];
  const title = selected ? `${application.businessName} · ${selected.label}` : '';

  return (
    <section className="card" aria-labelledby="provider-media">
      <div className={styles.sectionHeading}><h2 id="provider-media">Profile media</h2></div>
      {publicProfile.isError && <p className="muted" role="status">Current app profile media is unavailable.</p>}
      {selected ? (
        <>
          {previews.length > 1 && (
            <div className={styles.mediaChoices} role="group" aria-label="Choose profile media">
              {previews.map(item => (
                <button type="button" key={item.url} className={`tab${item.url === selected.url ? ' active' : ''}`}
                  aria-pressed={item.url === selected.url} onClick={() => setSelectedUrl(item.url)}>
                  <Icon name={item.kind === 'image' ? 'image' : 'film'} size={16} /> {item.label}
                </button>
              ))}
            </div>
          )}
          <div className={styles.mediaStage}>
            {selected.url === failedUrl ? <p role="status">This {selected.kind} could not be loaded.</p>
              : selected.kind === 'image'
                ? <img key={selected.url} src={selected.url} alt={title} onError={() => setFailedUrl(selected.url)} />
                : <video key={selected.url} ref={inlineVideo} src={selected.url} aria-label={title}
                    controls playsInline preload="metadata" onError={() => setFailedUrl(selected.url)} />}
          </div>
          <div className={styles.mediaFooter}>
            <span>{selected.label}</span>
            <FullscreenMedia kind={selected.kind} src={selected.url} title={title} inlineVideo={inlineVideo} />
          </div>
        </>
      ) : publicProfile.isLoading
        ? <p className="muted" role="status">Loading profile media…</p>
        : <p className="muted">No profile photos or videos available.</p>}
    </section>
  );
}
