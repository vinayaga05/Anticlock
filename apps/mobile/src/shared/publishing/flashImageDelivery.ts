// Keep a still-valid signed URL for an immutable image so refreshes can reuse
// the native image cache. Never remove authorization parameters from delivery.
const deliveries = new Map<string, { url: string; expiresAt: number }>();
const signingFields = ['X-Amz-Date', 'X-Amz-Signature', 'X-Amz-Expires'];
const MAX_DELIVERIES = 256;

export function flashImageDeliveryUrl(url: string, now = Date.now()): string {
  try {
    const parsed = new URL(url);
    const date = parsed.searchParams.get('X-Amz-Date');
    const seconds = Number(parsed.searchParams.get('X-Amz-Expires'));
    if (!date || !/^\d{8}T\d{6}Z$/.test(date) || !Number.isFinite(seconds) || seconds <= 0) return url;
    const signedAt = Date.UTC(
      Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)),
      Number(date.slice(9, 11)), Number(date.slice(11, 13)), Number(date.slice(13, 15)),
    );
    const expiresAt = signedAt + seconds * 1000;
    // Keep credential scope, token, version, and transforms in the identity.
    signingFields.forEach(field => parsed.searchParams.delete(field));
    parsed.searchParams.sort();
    const key = parsed.toString();
    const cached = deliveries.get(key);
    if (cached && cached.expiresAt > now + 60_000) {
      deliveries.delete(key);
      deliveries.set(key, cached);
      return cached.url;
    }
    deliveries.delete(key);
    if (expiresAt > now + 60_000) deliveries.set(key, { url, expiresAt });
    if (deliveries.size > MAX_DELIVERIES) deliveries.delete(deliveries.keys().next().value!);
  } catch {
    // Bundled and local media keep their existing loading path.
  }
  return url;
}
