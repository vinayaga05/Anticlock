/** Public link that opens one clip in the app (see navigation/linking.ts). */
export const CLIP_SHARE_ORIGIN = 'https://anticlock.online';

export function clipShareUrl(id: string, sourceFormat?: 'clip' | 'flash') {
  const path = sourceFormat === 'flash' ? 'flash' : 'reels';
  return `${CLIP_SHARE_ORIGIN}/${path}/${encodeURIComponent(id)}`;
}
