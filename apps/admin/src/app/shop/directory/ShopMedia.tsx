import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ShopGoogleDetails } from '@anticlock/contracts';
import { apiFetch } from '@/lib/api';
import styles from './media.module.css';

function secureLink(value?: string | null) {
  if (!value?.startsWith('https://')) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return value;
  } catch {
    return;
  }
}

export function MerchantImage({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed || !secureLink(src)) return null;
  return (
    <img
      alt=""
      className={styles.merchant}
      src={src}
      width={64}
      height={64}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

export function ShopGoogle({ id, name, directory = 'shop' }: {
  id: string;
  name: string;
  directory?: 'shop' | 'service';
}) {
  const base = directory === 'shop' ? '/admin/shop/directory' : '/admin/service-directory';
  const anchor = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!anchor.current || typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout>;
    const observer = new IntersectionObserver(([entry]) => {
      clearTimeout(timer);
      if (entry?.isIntersecting)
        timer = setTimeout(() => setVisible(true), 350);
    });
    observer.observe(anchor.current);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);
  const { data } = useQuery({
    queryKey: ['admin', directory + '-directory-google', id],
    queryFn: ({ signal }) =>
      apiFetch<ShopGoogleDetails | null>(`${base}/${encodeURIComponent(id)}/google`, {
        signal,
        cache: 'no-store',
      }),
    enabled: visible,
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { persist: false },
  });
  const photo = !failed && secureLink(data?.photo?.src);
  const count = data?.userRatingCount;
  const maps = secureLink(data?.googleMapsUri ?? data?.photo?.googleMapsUri);
  return (
    <div ref={anchor}>
      {data && (photo || data.rating != null || count != null) && (
        <div className={styles.live}>
          {photo && (
            <img
              src={photo}
              alt={name + ' on Google Maps'}
              referrerPolicy="no-referrer"
              width={112}
              height={76}
              onError={() => setFailed(true)}
            />
          )}
          {(data.rating != null || count != null) && (
            <b>
              {[
                data.rating != null && data.rating.toFixed(1) + ' ★',
                count != null &&
                  count.toLocaleString('en-IN') +
                    (count === 1 ? ' review' : ' reviews'),
              ]
                .filter(Boolean)
                .join(' · ')}
            </b>
          )}
          <a href={maps} target="_blank" rel="noreferrer">
            Google Maps
          </a>
          {photo &&
            data.photo?.authorAttributions.map((author, i) => (
              <span key={i}>
                {i ? ', ' : ' · Photo by '}
                <a
                  href={secureLink(author.uri) ?? maps}
                  target="_blank"
                  rel="noreferrer"
                >
                  {author.displayName || 'Google Maps contributor'}
                </a>
              </span>
            ))}
        </div>
      )}
    </div>
  );
}
