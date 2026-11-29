import { isPromotionId, promotionApiUrl } from '@/lib/promotions';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!isPromotionId(id))
    return Response.json({ error: 'Invalid promotion' }, { status: 400 });

  try {
    const response = await fetch(promotionApiUrl(id, '/click'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'shared_link' }),
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return new Response(null, { status: response.status });
    const { referralToken }: { referralToken?: string } = await response.json();
    return Response.json(
      { referralToken },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return new Response(null, { status: 503 });
  }
}
