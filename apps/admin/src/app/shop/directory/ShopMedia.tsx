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

type GoogleListing = {
  googleDetails?: ShopGoogleDetails;
  googleLookupNeeded?: boolean;
  googleChecked?: boolean;
  googleEligible?: boolean;
  googleMatched?: boolean;
};

export function ShopGoogle({
  id,
  name,
  directory = 'shop',
  listing,
  lookupAvailable = true,
  showStatus = false,
}: {
  id: string;
  name: string;
  directory?: 'shop' | 'service';
  listing?: GoogleListing;
  lookupAvailable?: boolean;
  showStatus?: boolean;
}) {
  const base = directory === 'shop' ? '/admin/shop/directory' : '/admin/service-directory';
  const anchor = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [failure, setFailure] = useState<{ id: string; revision: string }>();
  const failedPhoto = failure?.id === id ? failure.revision : undefined;
  const saved = listing?.googleDetails;
  const lookup = lookupAvailable &&
    (!!failedPhoto || listing?.googleLookupNeeded !== false);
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
  const { data: fetched, isError, isFetching } = useQuery({
    queryKey: ['admin', directory + '-directory-google', id, failedPhoto],
    queryFn: ({ signal }) =>
      apiFetch<ShopGoogleDetails | null>(`${base}/${encodeURIComponent(id)}/google` +
        (failedPhoto ? '?failedPhoto=' + encodeURIComponent(failedPhoto) : ''), {
        signal,
        cache: 'no-store',
      }),
    placeholderData: (previous, query) =>
      failedPhoto && query?.queryKey[2] === id ? previous : undefined,
    enabled: visible && lookup,
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { persist: false },
  });
  const data = lookup && fetched !== undefined ? fetched : saved;
  const photo = data?.photo?.src !== failed && secureLink(data?.photo?.src);
  const count = data?.userRatingCount;
  const maps = secureLink(data?.googleMapsUri ?? data?.photo?.googleMapsUri);
  let status: string | undefined;
  if (showStatus) {
    if (data) {
      status = [
        !photo && 'No photo',
        data.rating == null && 'No rating',
        count == null && 'No review count',
      ].filter(Boolean).join(' · ') || 'Complete';
    } else if (listing?.googleEligible === false) {
      status = 'Location evidence unavailable';
    } else if (listing?.googleMatched) {
      status = 'Confirmed branch · No details available';
    } else if (listing?.googleChecked || fetched !== undefined) {
      status = 'No confirmed branch';
    } else if (!lookupAvailable || isError) {
      status = 'Lookup unavailable';
    } else {
      status = isFetching ? 'Checking Google Maps…' : 'Awaiting lookup';
    }
  }
  return (
    <div ref={anchor} className={styles.entry}>
      {data && (photo || data.rating != null || count != null) && (
        <div className={styles.live}>
          {photo && (
            <img
              src={photo}
              alt={name + ' on Google Maps'}
              loading="lazy"
              referrerPolicy="no-referrer"
              width={112}
              height={76}
              onError={() => {
                setFailed(photo);
                const revision = data.photo?.revision;
                if (revision && !failedPhoto) setFailure({ id, revision });
              }}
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
          <a className={styles.maps} href={maps} target="_blank" rel="noreferrer">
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
      {status && (
        <span className={styles.status} data-tone={status === 'Complete' ? 'success' : undefined}>
          {status}
        </span>
      )}
    </div>
  );
}
