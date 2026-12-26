import { NextRequest, NextResponse } from 'next/server';

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
const postActions = new Set(['preview', 'authorize', 'complete', 'proof', 'consent', 'revoke']);

function failure(status: number, message: string) {
  return NextResponse.json({ error: { message } }, { status, headers });
}

async function contact(request: NextRequest, context: { params: Promise<{ action: string }> }) {
  const origin = process.env.SOCIAL_STUDIO_API_URL;
  const { action } = await context.params;
  const read = request.method === 'GET';
  if (!origin || (read ? action !== 'consents' : !postActions.has(action)))
    return failure(404, 'Contact is unavailable.');
  if (
    !read &&
    (request.headers.get('x-knock-studio') !== '1' ||
      (request.headers.has('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin'))
  )
    return failure(403, 'Open the Knock contact page to make changes.');

  const token = request.cookies.get('knock_studio')?.value;
  if (!token && action !== 'preview') return failure(401, 'Sign in to Knock.');
  const upstreamHeaders = new Headers();
  if (token && action !== 'preview') upstreamHeaders.set('Authorization', 'Bearer ' + token);
  if (!read) upstreamHeaders.set('Content-Type', 'application/json');
  try {
    const response = await fetch(new URL('/v1/social-contact/' + action, origin), {
      method: request.method,
      headers: upstreamHeaders,
      body: read ? undefined : request.body,
      duplex: 'half',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    } as RequestInit & { duplex: 'half' });
    return new NextResponse(response.body, {
      status: response.status,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  } catch {
    return failure(503, 'Unable to reach Knock. Please try again.');
  }
}

export { contact as GET, contact as POST };
