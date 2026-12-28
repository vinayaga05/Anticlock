import { NextRequest, NextResponse } from 'next/server';

const cookie = 'knock_studio';
const options = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/api/studio',
};
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const id = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const routes = [
  ['GET', 'businesses'],
  ['GET', 'social-inbox'],
  ['GET', 'social-inbox/businesses/' + id + '/(posts|assignment-businesses)'],
  ['PUT', 'social-inbox/businesses/' + id + '/posts/' + id + '/assignment'],
  ['GET', 'social-inbox/businesses/' + id + '/posts/' + id + '/media'],
  ['GET', 'social-inbox/businesses/' + id + '/threads(/' + id + ')?'],
  ['POST', 'social-inbox/businesses/' + id + '/threads/' + id + '/read'],
  ['GET', 'social-inbox/businesses/' + id + '/threads/' + id + '/(reply-options|reply-jobs)'],
  ['GET', 'social-inbox/businesses/' + id + '/threads/' + id + '/recipients'],
  ['POST', 'social-inbox/businesses/' + id + '/threads/' + id + '/(replies|contact-link|reply-suggestion)'],
  ['POST', 'social-inbox/businesses/' + id + '/threads/' + id + '/replies/' + id + '/(public|private)/retry'],
  ['GET', 'businesses/' + id + '/accounts'],
  ['GET', 'businesses/' + id + '/browser-devices'],
  ['POST', 'businesses/' + id + '/browser-pairing'],
  ['POST', 'businesses/' + id + '/browser-devices/' + id + '/unpair'],
  ['GET', 'businesses/' + id + '/browser-jobs'],
  ['POST', 'businesses/' + id + '/browser-jobs'],
  ['POST', 'businesses/' + id + '/browser-jobs/' + id + '/cancel'],
  ['POST', 'businesses/' + id + '/browser-jobs/' + id + '/reconcile'],
  ['GET', 'businesses/' + id + '/suggestions'],
  ['POST', 'businesses/' + id + '/suggestions'],
  ['GET', 'businesses/' + id + '/publications'],
  ['POST', 'businesses/' + id + '/publications'],
  ['POST', 'businesses/' + id + '/publications/' + id + '/(retry|cancel)'],
  ['POST', 'businesses/' + id + '/assets/' + id + '/square'],
  ['POST', 'businesses/' + id + '/accounts/(authorize|select)'],
  ['POST', 'businesses/' + id + '/accounts/' + id + '/(check|disconnect)'],
  ['POST', 'oauth/(facebook|instagram|youtube)/complete'],
  ['GET', 'businesses/' + id + '/drafts'],
  ['GET', 'businesses/' + id + '/drafts/' + id],
  ['PUT', 'businesses/' + id + '/drafts/' + id],
  ['POST', 'businesses/' + id + '/assets'],
  ['GET', 'businesses/' + id + '/assets/' + id],
].map(([method, path]) => ({ method, match: new RegExp('^' + path + '$') }));

function problem(status: number, message: string) {
  return NextResponse.json({ error: { message } }, { status, headers: privateHeaders });
}

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const origin = process.env.SOCIAL_STUDIO_API_URL;
  if (!origin) return problem(404, 'Social Studio is unavailable.');
  const path = (await context.params).path.join('/');
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  const auth = method === 'POST' && ['otp/send', 'otp/verify', 'studio-password/login', 'logout'].includes(path);
  if (!auth && !routes.some((route) => method === route.method && route.match.test(path))) {
    return problem(404, 'Unknown Studio route.');
  }
  // A custom header requires a same-origin script or a successful CORS preflight.
  if (
    method !== 'GET' &&
    (request.headers.get('x-knock-studio') !== '1' ||
      (request.headers.has('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin'))
  ) {
    return problem(403, 'Open Social Studio to make changes.');
  }
  const token = request.cookies.get(cookie)?.value;
  if (!token && path === 'businesses') {
    return NextResponse.json({ signedIn: false }, { headers: privateHeaders });
  }
  if (!token && !path.startsWith('otp/') && path !== 'studio-password/login') return problem(401, 'Sign in to Social Studio.');
  const inbox = path === 'social-inbox' || path.startsWith('social-inbox/');
  const url = new URL((auth ? '/auth/mobile/' : inbox ? '/v1/' : '/v1/social-studio/') + path, origin);
  if (inbox) {
    for (const field of ['accountId', 'provider', 'postId', 'unread', 'before', 'repliesAfter', 'commentId', 'recipientId', 'q']) {
      const value = request.nextUrl.searchParams.get(field);
      if (value) url.searchParams.set(field, value);
    }
  }
  const before = request.nextUrl.searchParams.get('before');
  if ((path.endsWith('/drafts') || path.endsWith('/publications')) && before)
    url.searchParams.set('before', before);
  const headers = new Headers();
  if (token && !path.startsWith('otp/')) headers.set('authorization', 'Bearer ' + token);
  for (const name of ['content-type', 'range', 'if-range']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  let response: NextResponse;
  try {
    const init: RequestInit & { duplex: 'half' } = {
      method: request.method,
      headers,
      body: request.body,
      duplex: 'half',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(90000),
    };
    const upstream = await fetch(url, init);
    if ((path === 'otp/verify' || path === 'studio-password/login') && upstream.ok) {
      const result = await upstream.json();
      if (typeof result.token !== 'string' || !result.token) throw new Error();
      response = NextResponse.json({ signedIn: true }, { headers: privateHeaders });
      response.cookies.set(cookie, result.token, options);
    } else {
      const pass = new Headers(privateHeaders);
      for (const name of [
        'content-type',
        'content-range',
        'accept-ranges',
        'retry-after',
        'x-request-id',
        'cross-origin-resource-policy',
      ]) {
        const value = upstream.headers.get(name);
        if (value) pass.set(name, value);
      }
      if (upstream.headers.has('accept-ranges') && upstream.headers.has('content-length')) {
        pass.set('content-length', upstream.headers.get('content-length')!);
      }
      response = new NextResponse(upstream.body, { status: upstream.status, headers: pass });
    }
  } catch {
    response = problem(503, 'Unable to reach Knock. Please try again.');
  }
  if (path === 'logout' || (!auth && response.status === 401)) {
    response.cookies.set(cookie, '', { ...options, maxAge: 0 });
  }
  return response;
}

export { proxy as GET, proxy as HEAD, proxy as PUT, proxy as POST };
