const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pathPattern = /^(?:anticlock:\/\/|https:\/\/(?:www\.|site\.)?anticlock\.online\/)promotions\/([^/?#]+)\/?(?:\?([^#]*))?(?:#.*)?$/i;

export const promotionUrl = (id: string) =>
  `https://site.anticlock.online/promotions/${encodeURIComponent(id)}`;

export function parsePromotionLink(link: string) {
  // React Native's URL polyfill only extracts hosts and paths for HTTP URLs.
  const match = pathPattern.exec(link);
  if (!match || !uuid.test(match[1]!)) return null;
  const promotionId = match[1]!;
  let referralToken: string | undefined;
  try {
    referralToken = new URLSearchParams(match[2] ?? '').get('referralToken') ?? undefined;
  } catch {
    // A malformed query still opens the public promotion.
  }
  return { promotionId, referralToken };
}

export function promotionAppUrl(promotionId: string, referralToken: string) {
  return `anticlock://promotions/${encodeURIComponent(promotionId)}?referralToken=${encodeURIComponent(referralToken)}`;
}
