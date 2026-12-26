import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { NextRequest } from 'next/server';
import { GET, POST } from './[action]/route';
import { GET as callback } from './callback/route';

const base = 'https://studio.example/api/studio/social-contact/';
const context = (action: string) => ({ params: Promise.resolve({ action }) });

test('the contact bridge only forwards allowed routes and attaches a Knock session for protected actions', async (t) => {
  const before = process.env.SOCIAL_STUDIO_API_URL;
  process.env.SOCIAL_STUDIO_API_URL = 'https://api.example';
  t.after(() => {
    if (before === undefined) delete process.env.SOCIAL_STUDIO_API_URL;
    else process.env.SOCIAL_STUDIO_API_URL = before;
  });
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ fixture: true }));
  const request = (action: string, cookie?: string, fetchSite = 'same-origin') =>
    new NextRequest(base + action, {
      method: 'POST',
      headers: {
        'X-Knock-Studio': '1',
        'Sec-Fetch-Site': fetchSite,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify({ token: 'fixture' }),
    });
  assert.equal((await POST(request('preview'), context('preview'))).status, 200);
  assert.equal((await POST(request('authorize'), context('authorize'))).status, 401);
  assert.equal(
    (await POST(request('consent', 'knock_studio=fixture', 'cross-site'), context('consent'))).status,
    403,
  );
  assert.equal(
    (await POST(request('unrecognized', 'knock_studio=fixture'), context('unrecognized'))).status,
    404,
  );
  assert.equal((await GET(new NextRequest(base + 'consents'), context('consents'))).status, 401);
  assert.equal((await POST(request('authorize', 'knock_studio=fixture'), context('authorize'))).status, 200);
  assert.equal(upstream.mock.calls.length, 2);
  const [previewUrl, previewInit] = upstream.mock.calls[0].arguments as unknown as [URL, RequestInit];
  const [authUrl, authInit] = upstream.mock.calls[1].arguments as unknown as [URL, RequestInit];
  assert.equal(String(previewUrl), 'https://api.example/v1/social-contact/preview');
  assert.equal(new Headers(previewInit.headers).has('authorization'), false);
  assert.equal(String(authUrl), 'https://api.example/v1/social-contact/authorize');
  assert.equal(new Headers(authInit.headers).get('authorization'), 'Bearer fixture');

  const bridge = await callback();
  assert.equal(bridge.status, 200);
  assert.equal(bridge.headers.get('referrer-policy'), 'no-referrer');
  assert.match(bridge.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
  const html = await bridge.text();
  const strip = html.indexOf('history.replaceState');
  assert.ok(strip > 0 && strip < html.indexOf("fetch('/api/studio/social-contact/complete'"));
  assert.match(html, /location\.replace\('\/social-contact'\)/);
  const script = html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)?.[1];
  assert.ok(script);
  const steps: string[] = [];
  const values = new Map<string, string>();
  function handoff(search: string) {
    return runInNewContext(script!, {
      URLSearchParams,
      location: {
        search,
        pathname: '/api/studio/social-contact/callback',
        replace(destination: string) {
          steps.push(destination);
        },
      },
      history: {
        replaceState() {
          steps.push('clear-query');
        },
      },
      sessionStorage: {
        setItem(key: string, value: string) {
          values.set(key, value);
        },
      },
      async fetch(path: string, options: RequestInit) {
        assert.equal(path, '/api/studio/social-contact/complete');
        assert.deepEqual(JSON.parse(String(options.body)), { state: 'fixture-state', code: 'fixture-code' });
        steps.push('verify');
        return Response.json({ verified: true, rawProviderValue: 'ignored' });
      },
    });
  }
  await handoff('?state=fixture-state&code=fixture-code&customer=unused');
  assert.deepEqual(steps, ['clear-query', 'verify', '/social-contact']);
  assert.deepEqual([...values], [['knock-contact-result', 'verified']]);
  steps.length = 0;
  await handoff('?error=access_denied&state=fixture-state');
  assert.deepEqual(steps, ['clear-query', '/social-contact']);
  assert.deepEqual([...values], [['knock-contact-result', 'verification_canceled']]);
});
