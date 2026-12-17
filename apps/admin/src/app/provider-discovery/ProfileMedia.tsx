import { Credit, useLivePhoto } from './PlacePhotos';
import { useEffect, useRef, useState } from 'react';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiFetchBlob } from '@/lib/api';
import { uploadMediaFile } from '@/lib/mediaUpload';
import ui from './discovery.module.css';

export type Asset = { id: string; kind: 'image' | 'video'; name: string | null };
type Profile = {
  id: string;
  name: string;
  profile_media?: Asset[];
  sourced_photo_url: string | null;
};
const path = (id: string, asset: string) =>
  '/admin/provider-discovery/candidates/' + id + '/media/' + asset;

// Keep failed choices out of both views during navigation. Retry on a fresh visit.
export function ProfileMedia({
  row,
  initials,
  detail = false,
}: {
  row: Profile;
  initials: string;
  detail?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(detail);
  const cache = useQueryClient();
  const failureKey = ['profileFailures', row.id];
  const { data: failed = [] } = useQuery<string[]>({
    queryKey: failureKey,
    queryFn: skipToken,
    gcTime: 60_000,
  });
  const asset = row.profile_media?.find(
    (item, index, gallery) => gallery[index - 1]?.kind !== item.kind && !failed.includes(item.id)
  );
  const source = row.sourced_photo_url?.trim();
  const portrait =
    source &&
    (source.startsWith('/provider-discovery/source-images/') || /^https?:\/\//i.test(source)) &&
    !failed.includes(source)
      ? source
      : undefined;
  const key = asset?.id ?? portrait;
  const fail = () => {
    if (key)
      cache.setQueryData<string[]>(failureKey, (old = []) =>
        old.includes(key) ? old : [...old, key]
      );
  };
  useEffect(() => {
    if (detail || !host.current || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [detail]);
  const file = useQuery({
    queryKey: ['profileFile', row.id, asset?.id],
    enabled: visible && !!asset,
    queryFn: ({ signal }) => apiFetchBlob(path(row.id, asset!.id), { signal }),
    retry: false,
    staleTime: 60_000,
    gcTime: 60_000,
  });
  const [object, setObject] = useState<{ data: Blob; url: string }>();
  useEffect(() => {
    if (!file.data) return;
    const url = URL.createObjectURL(file.data);
    setObject({ data: file.data, url });
    return () => URL.revokeObjectURL(url);
  }, [file.data]);
  useEffect(() => {
    if (file.isError) fail();
  }, [file.isError, key]);
  const live = useLivePhoto(row.id, visible && !key);
  const [broken, setBroken] = useState<string>();
  const photo = live.photo?.src !== broken ? live.photo : undefined;
  const src = asset
    ? object?.data === file.data
      ? object?.url
      : undefined
    : portrait ?? photo?.src;
  const style = detail ? ui.portraitImage : ui.cardMedia;
  return (
    <div className={detail ? ui.portraitPanel : ui.avatarWrap} ref={host}>
      <div className={detail ? ui.heroMedia : ui.avatar} aria-hidden={!detail}>
        {visible && src ? (
          asset?.kind === 'video' ? (
            <video
              key={src}
              className={style}
              src={src}
              aria-label={row.name + ' profile video'}
              autoPlay
              muted
              playsInline
              loop
              controls={detail}
              onError={fail}
            />
          ) : (
            <img
              key={src}
              className={style}
              src={src}
              alt={photo ? 'Google place photo' : row.name + ' profile'}
              referrerPolicy="no-referrer"
              onError={photo ? () => setBroken(photo.src) : fail}
            />
          )
        ) : (
          <span className={detail ? ui.portraitMonogram : undefined}>{initials}</span>
        )}
      </div>
      {photo ? (
        <div className={detail ? ui.portraitCaption : ui.cardCredit}>
          Place photo · <Credit photo={photo} />
        </div>
      ) : (
        detail && (
          <span className={ui.portraitCaption}>
            {asset
              ? 'Profile ' + asset.kind
              : portrait
              ? 'Source portrait · verify before publication'
              : live.label || 'No profile media available'}
          </span>
        )
      )}
    </div>
  );
}

export function MediaEditor({
  row,
  onChange,
}: {
  row: Profile;
  onChange: (media: Asset[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number>();
  const media = row.profile_media ?? [];
  const save = useMutation({
    mutationFn: async (action: { file: File } | { asset: Asset; remove: boolean }) => {
      let id: string;
      if ('file' in action) {
        const file = action.file;
        if (!['video/mp4', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type))
          throw new Error('Choose MP4, JPEG, PNG or WebP.');
        const result = await uploadMediaFile({
          file,
          kind: file.type === 'video/mp4' ? 'video' : 'image',
          accessLevel: 'private',
          entityHint: 'discovery-' + row.id,
          onProgress: setProgress,
        });
        id = result.asset.id;
      } else id = action.asset.id;
      return apiFetch<{ media: Asset[] }>(path(row.id, id), {
        method: 'remove' in action && action.remove ? 'DELETE' : 'PUT',
      });
    },
    onSuccess: (result) => onChange(result.media),
    onSettled: () => setProgress(undefined),
  });
  return (
    <section className={ui.mediaEditor} aria-label="Profile media">
      <div className={ui.mediaLine}>
        <div>
          <h2>Profile media</h2>
          <p>Video plays first. The preferred image appears if video is unavailable.</p>
        </div>
        <input
          hidden
          type="file"
          ref={input}
          accept="image/jpeg,image/png,image/webp,video/mp4"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) save.mutate({ file });
          }}
        />
        <button
          className={ui.secondaryButton}
          disabled={save.isPending}
          type="button"
          onClick={() => input.current?.click()}
        >
          {save.isPending
            ? progress && progress < 100
              ? 'Uploading ' + progress + '%'
              : 'Saving…'
            : 'Upload video or image'}
        </button>
      </div>
      {media.map((asset, index) => (
        <div key={asset.id} className={ui.mediaLine}>
          <strong>{asset.name || asset.kind}</strong>
          {media[index - 1]?.kind !== asset.kind ? (
            <span>Preferred {asset.kind}</span>
          ) : (
            <button
              className={ui.secondaryButton}
              disabled={save.isPending}
              type="button"
              onClick={() => save.mutate({ asset, remove: false })}
            >
              Prefer this {asset.kind}
            </button>
          )}
          <button
            className={ui.secondaryButton}
            disabled={save.isPending}
            type="button"
            onClick={() => save.mutate({ asset, remove: true })}
          >
            Remove from profile
          </button>
        </div>
      ))}
      {save.error && <p role="alert">{save.error.message}</p>}
    </section>
  );
}
