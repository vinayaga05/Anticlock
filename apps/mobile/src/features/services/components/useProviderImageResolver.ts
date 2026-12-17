import { useCallback, useState, useMemo } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useProviderGooglePhoto } from '@/shared/api/marketplaceHooks';

export function mediaUri(url?: string | null) {
  const value = url?.trim();
  return value && /^https?:\/\/[^\s/?#]+(?:[/?#][^\s]*)?$/i.test(value)
    ? value
    : undefined;
}

// Share failures while moving from a card to its detail. Never save Google's URL here.
export function useProviderImageResolver(
  providerId: string | undefined,
  primaryUrl?: string | null,
  secondaryUrl?: string | null,
  videoUrl?: string,
  visible = true,
) {
  const client = useQueryClient();
  const key = useMemo(
    () => [
      'provider-media-failures',
      providerId,
      primaryUrl,
      secondaryUrl,
      videoUrl,
    ],
    [providerId, primaryUrl, secondaryUrl, videoUrl],
  );
  const { data: failed = [] } = useQuery<string[]>({
    queryKey: key,
    queryFn: skipToken,
    gcTime: 0,
  });

  const fail = useCallback(
    (url: string) => {
      client.setQueryData<string[]>(key, (old = []) =>
        old.includes(url) ? old : [...old, url],
      );
    },
    [client, key],
  );
  const video = mediaUri(videoUrl);
  const playable = video && !failed.includes(video) ? video : undefined;
  const local = [mediaUri(primaryUrl), mediaUri(secondaryUrl)].find(
    url => url && !failed.includes(url),
  );
  const google = useProviderGooglePhoto(providerId, visible && !local && !playable);
  const [broken, setBroken] = useState<string>();
  const remote = google.data?.enabled ? mediaUri(google.data.photoUri) : undefined;
  const place =
    !local && !playable && remote && remote !== broken ? google.data : undefined;
  return {
    video: playable,
    resolvedUrl: local ?? (place ? remote : undefined),
    place,
    onVideoError: useCallback(() => {
      if (playable) fail(playable);
    }, [fail, playable]),
    onImageError: () => {
      if (local) fail(local);
      else if (remote) setBroken(remote);
    },
  };
}
