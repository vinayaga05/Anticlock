import { normalizeReferralCode, referralApiUrl } from '@/lib/referrals';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const normalized = normalizeReferralCode(code);
  if (!normalized) return new Response(null, { status: 400 });

  try {
    const upstream = await fetch(referralApiUrl(normalized, '/open'), {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    return new Response(null, {
      status: upstream.ok ? 204 : upstream.status,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
