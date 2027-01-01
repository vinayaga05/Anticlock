import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { Hono } from 'hono';

it('distinguishes a session store outage from invalid credentials on public search and protected routes', async () => {
  // The test runs in its own process. A closed local port simulates unavailable Postgres.
  process.env.DATABASE_URL = 'postgres://127.0.0.1:1/unavailable';
  process.env.NODE_ENV = 'test';
  const { signToken } = await import('../lib/auth.js');
  const { optionalAuth, requireAuth } = await import('./auth.js');
  const { sql } = await import('../db/client.js');
  const app = new Hono()
    .post('/search', optionalAuth, c => c.json({ data: [] }))
    .get('/me', requireAuth, c => c.json({ ok: true }));
  const request = (path: string, token?: string) => app.request(path, {
    method: path === '/search' ? 'POST' : 'GET',
    headers: token ? { Authorization: 'Bearer ' + token } : {},
  });
  try {
    const claims = { sub: randomUUID(), sid: randomUUID(), name: 'Test', email: '', roles: [], kind: 'mobile' as const };
    const token = await signToken(claims);
    const expired = await signToken(claims, '-1s');
    assert.equal((await request('/search')).status, 200);
    assert.equal((await request('/me')).status, 401);
    for (const path of ['/search', '/me']) {
      assert.equal((await request(path, expired)).status, 401);
      assert.equal((await request(path, 'invalid')).status, 401);
      const response = await request(path, token);
      assert.equal(response.status, 503);
      assert.equal((await response.json() as {error:{code:string}}).error.code, 'session_unavailable');
    }
  } finally {
    await sql.end();
  }
});
