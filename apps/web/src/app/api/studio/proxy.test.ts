import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextRequest } from 'next/server';
import { GET, POST, PUT } from './[...path]/route';

const base = 'https://knock.example/api/studio/';
const drafts = 'businesses/00000000-0000-4000-8000-000000000001/drafts';
const ctx = (path: string) => ({ params: Promise.resolve({ path: path.split('/') }) });

test('Studio only proxies explicit routes and same-origin writes', async (t) => {
  const previous = process.env.SOCIAL_STUDIO_API_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.SOCIAL_STUDIO_API_URL;
    else process.env.SOCIAL_STUDIO_API_URL = previous;
  });
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  delete process.env.SOCIAL_STUDIO_API_URL;
  const request = new NextRequest(base + 'businesses');
  assert.equal((await GET(request, ctx('businesses'))).status, 404);
  process.env.SOCIAL_STUDIO_API_URL = 'https://api.example';
  assert.deepEqual(await (await GET(request, ctx('businesses'))).json(), { signedIn: false });
  assert.equal((await GET(request, ctx(drafts))).status, 401);
  assert.equal((await GET(request, ctx('admin/me'))).status, 404);
  assert.equal((await GET(request, ctx('businesses/../payments'))).status, 404);
  assert.equal(
    (await POST(new NextRequest(base + 'otp/send', { method: 'POST' }), ctx('otp/send'))).status,
    403,
  );
  const write = new NextRequest(base + drafts, {
    method: 'PUT',
    headers: {
      'sec-fetch-site': 'cross-site',
      'x-knock-studio': '1',
      cookie: 'knock_studio=test',
    },
  });
  assert.equal((await PUT(write, ctx(drafts + '/00000000-0000-4000-8000-000000000001'))).status, 403);
  assert.equal(upstream.mock.callCount(), 0);
});

test('OTP exchange strips bearer from JSON and uses a scoped cookie for private reads', async (t) => {
  const previous = process.env.SOCIAL_STUDIO_API_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.SOCIAL_STUDIO_API_URL;
    else process.env.SOCIAL_STUDIO_API_URL = previous;
  });
  process.env.SOCIAL_STUDIO_API_URL = 'https://api.example';
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ token: 'test-session' }));
  const result = await POST(
    new NextRequest(base + 'otp/verify', {
      method: 'POST',
      headers: { 'x-knock-studio': '1' },
    }),
    ctx('otp/verify'),
  );
  assert.deepEqual(await result.json(), { signedIn: true });
  const cookie = result.headers.get('set-cookie')!;
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=strict/i);
  assert.match(cookie, /Path=\/api\/studio/);
  const headers = { cookie: 'other=unrelated; knock_studio=test-session', authorization: 'Bearer untrusted' };
  upstream.mock.mockImplementation(async () => Response.json({ drafts: [] }));
  const response = await GET(new NextRequest(base + drafts, { headers }), ctx(drafts));
  const [target, init] = upstream.mock.calls[1].arguments;
  assert.equal(String(target), 'https://api.example/v1/social-studio/' + drafts);
  const forwarded = new Headers(init?.headers);
  assert.equal(forwarded.get('authorization'), 'Bearer test-session');
  assert.equal(forwarded.has('cookie'), false);
  assert.match(response.headers.get('cache-control')!, /no-store/);
  const logout = await POST(
    new NextRequest(base + 'logout', { method: 'POST', headers: { ...headers, 'x-knock-studio': '1' } }),
    ctx('logout'),
  );
  assert.match(logout.headers.get('set-cookie')!, /Max-Age=0/);
});

test('Studio password login exchanges the token for an HttpOnly cookie', async (t) => {
  const previous = process.env.SOCIAL_STUDIO_API_URL;
  process.env.SOCIAL_STUDIO_API_URL = 'https://api.example';
  t.after(() => { if (previous === undefined) delete process.env.SOCIAL_STUDIO_API_URL; else process.env.SOCIAL_STUDIO_API_URL = previous; });
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ token: 'private-token' }));
  const response = await POST(new NextRequest(base + 'studio-password/login', { method: 'POST', headers: { 'x-knock-studio': '1', 'sec-fetch-site': 'same-origin' }, body: '{}' }), ctx('studio-password/login'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { signedIn: true });
  assert.match(response.headers.get('set-cookie')!, /HttpOnly/i);
  assert.equal(String(upstream.mock.calls[0].arguments[0]), 'https://api.example/auth/mobile/studio-password/login');
});

test('callback isolates provider input and posts only to an authenticated allowlisted route', async (t) => {
  const { GET: callback } = await import('./oauth/[provider]/callback/route');
  const previous = process.env.SOCIAL_STUDIO_API_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.SOCIAL_STUDIO_API_URL;
    else process.env.SOCIAL_STUDIO_API_URL = previous;
  });
  process.env.SOCIAL_STUDIO_API_URL = 'https://api.example';
  const get = (provider: string) =>
    callback(
      new Request(
        base +
          'oauth/' +
          provider +
          '/callback?state=unique-marker&code=private-code&error_description=untrusted-text',
      ),
      { params: Promise.resolve({ provider }) },
    );
  assert.equal((await get('unknown')).status, 404);
  for (const provider of ['youtube', 'instagram', 'facebook']) {
    const response = await get(provider);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(response.headers.get('cache-control')!, /no-store/);
    const html = await response.text();
    assert.doesNotMatch(html, /unique-marker|private-code|untrusted-text/);
    assert.ok(html.includes('/api/studio/oauth/' + provider + '/complete'));
    assert.ok(html.indexOf('history.replaceState') < html.indexOf('await fetch'));
    const nonce = html.match(/<script nonce="([^"]+)"/)?.[1];
    assert.ok(nonce && response.headers.get('content-security-policy')!.includes("'nonce-" + nonce + "'"));
  }
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ businessId: 'ok' }));
  const path = 'oauth/instagram/complete';
  const submit = (route: string, site = 'same-origin', cookie = 'knock_studio=test') =>
    POST(
      new NextRequest(base + route + '?code=private-code', {
        method: 'POST',
        headers: { cookie, 'sec-fetch-site': site, 'x-knock-studio': '1' },
      }),
      ctx(route),
    );
  assert.equal((await submit(path, 'cross-site')).status, 403);
  assert.equal((await submit(path, 'same-origin', '')).status, 401);
  assert.equal((await submit('oauth/unknown/complete')).status, 404);
  assert.equal((await submit(path)).status, 200);
  assert.equal(upstream.mock.callCount(), 1);
  const [url, init] = upstream.mock.calls[0].arguments;
  assert.equal(String(url), 'https://api.example/v1/social-studio/' + path);
  assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test');
});

test('Studio forwards only scoped Social Inbox routes with the authenticated session', async (t) => {
  const prior = process.env.SOCIAL_STUDIO_API_URL;
  process.env.SOCIAL_STUDIO_API_URL = 'https://api.example';
  t.after(() => {
    if (prior === undefined) delete process.env.SOCIAL_STUDIO_API_URL;
    else process.env.SOCIAL_STUDIO_API_URL = prior;
  });
  const fetcher=t.mock.method(globalThis,'fetch',async()=>Response.json({items:[]}));
  const path='social-inbox/businesses/00000000-0000-4000-8000-000000000001/threads';
  const denied=await GET(new NextRequest(base+path),ctx(path));
  assert.equal(denied.status,401);
  const query='?provider=youtube&unread=true&foreign=private';
  const headers={cookie:'knock_studio=test','x-knock-studio':'1'};
  assert.equal((await GET(new NextRequest(base+path+query,{headers}),ctx(path))).status,200);
  const [url, init]=fetcher.mock.calls[0].arguments;
  assert.equal(String(url),'https://api.example/v1/'+path+'?provider=youtube&unread=true');
  assert.equal(new Headers(init?.headers).get('authorization'),'Bearer test');
  const read=path+'/00000000-0000-4000-8000-000000000002/read';
  assert.equal((await POST(new NextRequest(base+read,{method:'POST',headers:{...headers,'sec-fetch-site':'cross-site'}}),ctx(read))).status,403);
  assert.equal((await POST(new NextRequest(base+read,{method:'POST',headers}),ctx(read))).status,200);
  assert.equal(fetcher.mock.callCount(),2);
});

test('Studio proxies browser job reconciliation only as an authenticated same-origin write', async (t) => {
  const previous = process.env.SOCIAL_STUDIO_API_URL;
  process.env.SOCIAL_STUDIO_API_URL = 'https://api.example';
  t.after(() => {
    if (previous === undefined) delete process.env.SOCIAL_STUDIO_API_URL;
    else process.env.SOCIAL_STUDIO_API_URL = previous;
  });

  const job = 'businesses/00000000-0000-4000-8000-000000000001/browser-jobs/00000000-0000-4000-8000-000000000002';
  const path = job + '/reconcile';
  const url = 'https://www.facebook.com/photo/?fbid=123';
  const result = { state: 'published', publishedUrl: url };
  const evidence = { url, reviewed: true };
  const attempts: { url: string; authorization: string | null; body: unknown }[] = [];
  t.mock.method(globalThis, 'fetch', async (target: URL, init: RequestInit) => {
    attempts.push({
      url: String(target),
      authorization: new Headers(init.headers).get('authorization'),
      body: await new Response(init.body).json(),
    });
    return Response.json(result);
  });
  function submit(endpoint: string, headers: Record<string, string>) {
    return POST(new NextRequest(base + endpoint, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(evidence),
    }), ctx(endpoint));
  }

  const headers = { cookie: 'knock_studio=test', 'x-knock-studio': '1', 'sec-fetch-site': 'same-origin' };
  assert.equal((await GET(new NextRequest(base + path, { headers }), ctx(path))).status, 404);
  assert.equal((await submit(path, { ...headers, 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await submit(path, { ...headers, cookie: '' })).status, 401);
  assert.equal((await submit(job + '/retry', headers)).status, 404);
  const response = await submit(path, headers);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), result);
  assert.deepEqual(attempts, [{ url: 'https://api.example/v1/social-studio/' + path, authorization: 'Bearer test', body: evidence }]);
});

test('Studio scopes the post catalog, thread filter, and business assignment proxy routes', async (t) => {
  const prior = process.env.SOCIAL_STUDIO_API_URL;
  process.env.SOCIAL_STUDIO_API_URL = 'https://api.example';
  t.after(() => {
    if (prior === undefined) delete process.env.SOCIAL_STUDIO_API_URL;
    else process.env.SOCIAL_STUDIO_API_URL = prior;
  });

  const sourceBusiness = '00000000-0000-4000-8000-000000000001';
  const post = '00000000-0000-4000-8000-000000000002';
  const businessId = '00000000-0000-4000-8000-000000000003';
  const path = 'social-inbox/businesses/' + sourceBusiness;
  const headers = { cookie: 'knock_studio=test', 'x-knock-studio': '1' };
  const attempted: { url: string; method?: string; body?: unknown }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    const body = init.body ? await new Response(init.body).json() : undefined;
    attempted.push({ url: String(url), method: init.method, body });
    return Response.json({ businessId });
  });

  async function get(endpoint: string, filters: string) {
    return GET(new NextRequest(base + endpoint + filters, { headers }), ctx(endpoint));
  }

  const assignment = path + '/posts/' + post + '/assignment';
  const write = (inputHeaders: Record<string, string>) => new NextRequest(base + assignment, {
    method: 'PUT',
    body: JSON.stringify({ businessId }),
    headers: { ...inputHeaders, 'content-type': 'application/json' },
  });

  assert.equal((await get(path + '/posts', '?provider=instagram&discard=1')).status, 200);
  assert.equal((await get(path + '/threads', '?postId=' + post)).status, 200);
  assert.equal((await get(path + '/assignment-businesses', '?q=Shiva')).status, 200);
  const media = path + '/posts/' + post + '/media';
  assert.equal((await GET(new NextRequest(base + media), ctx(media))).status, 401);
  assert.equal((await get(media, '')).status, 200);
  assert.equal((await PUT(write({ cookie: headers.cookie }), ctx(assignment))).status, 403);
  assert.equal((await PUT(write({ ...headers, 'sec-fetch-site': 'cross-site' }), ctx(assignment))).status, 403);
  assert.equal((await PUT(write(headers), ctx(assignment))).status, 200);
  assert.deepEqual(attempted, [
    { url: 'https://api.example/v1/' + path + '/posts?provider=instagram', method: 'GET', body: undefined },
    { url: 'https://api.example/v1/' + path + '/threads?postId=' + post, method: 'GET', body: undefined },
    { url: 'https://api.example/v1/' + path + '/assignment-businesses?q=Shiva', method: 'GET', body: undefined },
    { url: 'https://api.example/v1/' + media, method: 'GET', body: undefined },
    { url: 'https://api.example/v1/' + assignment, method: 'PUT', body: { businessId } },
  ]);
});
