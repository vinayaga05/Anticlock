const promotionIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PublicPromotion = {
  id: string;
  productId: string;
  productTitle: string;
  productImageUrl: string | null;
  productAvailable: boolean;
  caption: string;
  displayName: string;
  username: string;
  videoUrl: string | null;
  posterUrl?: string | null;
  playbackType?: 'hls' | 'mp4';
  active: boolean;
  clipId: string | null;
};

export function isPromotionId(id: string) {
  return promotionIdPattern.test(id);
}

export function appPromotionUrl(id: string, referralToken?: string) {
  const uri = `anticlock://promotions/${encodeURIComponent(id)}`;
  return referralToken
    ? `${uri}?referralToken=${encodeURIComponent(referralToken)}`
    : uri;
}

export function promotionApiUrl(id: string, path = '') {
  const origin =
    process.env.PROMOTIONS_API_URL ?? 'https://api.anticlock.online';
  return new URL(
    `/v1/influencers/promotions/${encodeURIComponent(id)}${path}`,
    origin
  );
}
