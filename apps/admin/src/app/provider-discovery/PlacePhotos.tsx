import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import ui from './discovery.module.css';

type Config = { enabled: boolean; automatic: boolean; refreshHours: number; retryHours: number };
type Photo = {
  src: string;
  googleMapsUri: string | null;
  authorAttributions: { displayName?: string; uri?: string }[];
};
type Result = {
  manual?: boolean;
  enabled: boolean;
  deferred?: boolean;
  photos: Photo[];
  place: {
    name: string;
    phone: string | null;
    websiteUri: string | null;
    openingHours: string[];
    googleMapsUri: string | null;
  } | null;
};
export type ReviewsResult = {
  enabled: boolean;
  rating: number | null;
  userRatingCount: number;
  googleMapsUri: string | null;
  reviews: Array<{
    rating: number | null;
    text: string;
    published: string | null;
    googleMapsUri: string | null;
    author: { name: string; uri: string | null; photoUri: string | null };
  }>;
};
const base = '/admin/provider-discovery';
const settingsKey = ['discovery', 'photo-settings'];
const photoKey = (id: string) => ['live-place', id];
const endpoint = (id: string) => base + '/candidates/' + id + '/google-photos';
function useSettings() {
  return useQuery({
    queryKey: settingsKey,
    queryFn: () => apiFetch<Config>(base + '/photo-settings'),
    staleTime: 60_000,
    retry: false,
  });
}
export function PhotoSettings() {
  const { data, error } = useSettings();
  const cache = useQueryClient();
  const { hasPermission } = useAuth();
  const save = useMutation({
    mutationFn: (input: Omit<Config, 'enabled'>) =>
      apiFetch<Config>(base + '/photo-settings', { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (result) => {
      cache.setQueryData(settingsKey, result);
      if (!result.automatic) void cache.cancelQueries({ queryKey: ['live-place'] });
    },
  });
  if (!hasPermission('settings.write')) return null;
  if (error) return <p role="alert">Photo settings unavailable.</p>;
  if (!data) return null;
  return (
    <details className={ui.photoSettings}>
      <summary>
        Photo settings ·{' '}
        {!data.enabled ? 'Google Places disabled' : data.automatic ? 'Automatic' : 'Manual'}
      </summary>
      {!data.enabled && (
        <p>Live Google photos require directory permission and a server API key.</p>
      )}
      <form
        key={JSON.stringify(data)}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          save.mutate({
            automatic: form.has('automatic'),
            refreshHours: Number(form.get('refreshHours')),
            retryHours: Number(form.get('retryHours')),
          });
        }}
      >
        <label>
          <input type="checkbox" defaultChecked={data.automatic} name="automatic" /> Automatically
          load missing photos
        </label>
        <label>
          Recheck place match after (hours){' '}
          <input
            type="number"
            min="0"
            max="8760"
            required
            name="refreshHours"
            list="refresh-options"
            defaultValue={data.refreshHours}
          />
        </label>
        <datalist id="refresh-options">
          {[0, 24, 168, 720].map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <label>
          Retry unsuccessful lookups after (hours){' '}
          <input
            type="number"
            min="1"
            max="720"
            name="retryHours"
            required
            defaultValue={data.retryHours}
          />
        </label>
        <button className={ui.secondaryButton} disabled={save.isPending}>
          Save settings
        </button>
        {save.isSuccess && <span role="status">Saved</span>}
        {save.error && <span role="alert">{save.error.message}</span>}
      </form>
      <p>
        Use 0 for every request, 24 for daily, 168 for weekly or 720 for 30 days. Only Place IDs and
        lookup timing are saved. Photos load live.
      </p>
    </details>
  );
}

// Only keep Google's response for the active display. Don't prefetch or retry in the background.
const live = {
  gcTime: 0,
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  refetchOnMount: false,
} as const;
const request = { cache: 'no-store' } as const;
// Let fast scrolling settle. Skip requests that leave the viewport while queued.
let activeLookups = 0;
const waiting: Array<() => void> = [];
async function automaticPhoto(id: string, signal: AbortSignal) {
  await new Promise((resolve) => setTimeout(resolve, 180));
  signal.throwIfAborted();
  if (activeLookups >= 3) await new Promise<void>((resolve) => waiting.push(resolve));
  else activeLookups++;
  try {
    signal.throwIfAborted();
    return await apiFetch<Result>(endpoint(id) + '?mode=auto', { ...request, signal });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else activeLookups--;
  }
}
export function useLivePhoto(id: string, visible: boolean) {
  const { data: settings } = useSettings();
  const active = !!settings?.enabled && !!settings.automatic && visible;
  const result = useQuery({
    ...live,
    queryKey: photoKey(id),
    enabled: active,
    subscribed: visible,
    queryFn: ({ signal }) => automaticPhoto(id, signal),
  });
  return {
    photo:
      visible && settings?.enabled && (settings.automatic || result.data?.manual)
        ? result.data?.photos[0]
        : undefined,
    label: !active
      ? ''
      : result.isFetching
      ? 'Finding place photo…'
      : result.isError
      ? 'Lookup unavailable'
      : result.data?.deferred
      ? 'Retry scheduled'
      : 'No matching place photo',
  };
}
function link(value?: string | null) {
  if (value?.startsWith('//')) return 'https:' + value;
  return value?.startsWith('https://') ? value : undefined;
}
export function Credit({ photo }: { photo: Photo }) {
  return (
    <span className={ui.credit}>
      <a href={link(photo.googleMapsUri)} target="_blank" rel="noopener noreferrer">
        Google Maps
      </a>
      {photo.authorAttributions.map((author, i) => (
        <span key={i}>
          {' '}
          ·{' '}
          <a href={link(author.uri)} target="_blank" rel="noopener noreferrer">
            {author.displayName || 'Contributor'}
          </a>
        </span>
      ))}
    </span>
  );
}
export function PlaceGallery({ id }: { id: string }) {
  const { data: settings } = useSettings();
  const { hasPermission } = useAuth();
  const cache = useQueryClient();
  const gallery = useQuery({
    ...live,
    enabled: false,
    queryKey: ['live-gallery', id],
    queryFn: () => apiFetch<Result>(endpoint(id) + '?mode=gallery', request),
  });
  const refresh = useMutation({
    gcTime: 0,
    mutationFn: () => apiFetch<Result>(endpoint(id) + '/refresh', { ...request, method: 'POST' }),
    onSuccess: (result) => {
      cache.setQueryData(photoKey(id), { ...result, manual: true });
    },
  });
  if (!settings?.enabled) return null;
  const place = gallery.data?.place;
  const pending = gallery.isFetching || refresh.isPending;
  return (
    <section className={ui.googlePhotosPanel} aria-label="Google place photos">
      <div className={ui.googlePhotosHeading}>
        <h3>Google place photos</h3>
        <button
          type="button"
          className={ui.secondaryButton}
          disabled={pending}
          onClick={() => void gallery.refetch()}
        >
          View gallery
        </button>
        {hasPermission('provider.verify') && (
          <button
            type="button"
            className={ui.secondaryButton}
            disabled={pending}
            onClick={() => refresh.mutate()}
          >
            Refresh fallback
          </button>
        )}
      </div>
      <p className={ui.helper}>
        Live place images may show the facility. They do not verify the doctor’s identity.
      </p>
      {pending && <p role="status">Checking Google Maps…</p>}
      {(gallery.error || refresh.error) && <p role="alert">Google photos unavailable.</p>}
      {refresh.isSuccess && (
        <p role="status">
          {refresh.data.photos.length
            ? 'Place photo refreshed. Uploaded media stays first.'
            : 'No matching place photo.'}
        </p>
      )}
      {gallery.data && !gallery.data.photos.length && <p>No matching photos available.</p>}
      {place && (
        <div className={ui.googlePlaceDetails}>
          <p>
            <a href={link(place.googleMapsUri)} target="_blank" rel="noopener noreferrer">
              {place.name} · Google Maps
            </a>
          </p>
          <dl className={ui.googlePlaceFacts}>
            {place.phone && (
              <div>
                <dt>Phone</dt>
                <dd>{place.phone}</dd>
              </div>
            )}
            {link(place.websiteUri) && (
              <div>
                <dt>Website</dt>
                <dd>
                  <a href={link(place.websiteUri)} target="_blank" rel="noopener noreferrer">
                    Open website
                  </a>
                </dd>
              </div>
            )}
            {!!place.openingHours.length && (
              <div>
                <dt>Opening hours</dt>
                <dd>
                  {place.openingHours.map((day) => (
                    <span key={day}>{day}</span>
                  ))}
                </dd>
              </div>
            )}
          </dl>
        </div>
      )}
      <div className={ui.googlePhotoGrid}>
        {gallery.data?.photos.map((photo) => (
          <figure key={photo.src} className={ui.googlePhoto}>
            <img
              src={photo.src}
              alt="Place photo"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
            <figcaption>
              <Credit photo={photo} />
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

export function PlaceReviews({ id }: { id: string }) {
  const { data: settings } = useSettings();
  const result = useQuery({
    ...live,
    queryKey: ['live-reviews', id],
    enabled: !!settings?.enabled,
    queryFn: ({ signal }) => apiFetch<ReviewsResult>(endpoint(id).replace('/google-photos', '/google-reviews'), { ...request, signal }),
  });
  if (!settings?.enabled) return null;
  return (
    <section className={ui.googleReviewsPanel} aria-label="Google Maps ratings and reviews">
      <h3>Google Maps ratings &amp; reviews</h3>
      {result.isPending && <p role="status">Loading current Google reviews…</p>}
      {result.isError && <p role="alert">Google reviews unavailable right now.</p>}
      {result.data?.rating != null ? (
        <p className={ui.googleRating}>
          <strong>{result.data.rating.toFixed(1)} ★</strong> · {result.data.userRatingCount} Google ratings ·{' '}
          <a href={link(result.data.googleMapsUri)} target="_blank" rel="noopener noreferrer">View on Google Maps</a>
        </p>
      ) : result.data ? <p>No matching Google ratings available.</p> : null}
      {!!result.data?.reviews.length && (
        <ul className={ui.googleReviewList}>
          {result.data.reviews.map((review, index) => (
            <li key={review.googleMapsUri || index}>
              <div className={ui.googleReviewAuthor}>
                {link(review.author.photoUri) && <img src={link(review.author.photoUri)} alt="" referrerPolicy="no-referrer" />}
                <a href={link(review.author.uri)} target="_blank" rel="noopener noreferrer">{review.author.name}</a>
                {review.rating != null && <span>{review.rating} ★</span>}
                {review.published && <span>{review.published}</span>}
              </div>
              {review.text && <p>{review.text}</p>}
              <a href={link(review.googleMapsUri)} target="_blank" rel="noopener noreferrer">Read this review on Google Maps</a>
            </li>
          ))}
        </ul>
      )}
      <p className={ui.helper}>Google reviews are not verified. Google checks for and removes fake content when identified. Ratings and reviews load live and are not saved here.</p>
    </section>
  );
}
