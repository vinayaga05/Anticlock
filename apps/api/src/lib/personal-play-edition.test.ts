import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { personalPlayEdition } from './personal-play-edition.js';

const medical = { id: 'provider-1', categoryIds: ['health.doctors'] };
const plumber = { id: 'provider-2', categoryIds: ['home.plumber'] };
test('legacy edition headers no longer hide service results or intercept health requests', async () => {
  const app = new Hono();
  app.use('/v1/*', personalPlayEdition);
  app.get('/v1/catalog/categories', c => c.json({ data: [medical, plumber] }));
  app.get('/v1/businesses/medical', c => c.json({ profile: medical }));
  app.post('/v1/bookings', async c => c.json(await c.req.json()));
  app.get('/v1/fitness/private', c => c.json({ error: { code: 'unauthorized' } }, 401));
  const headers = { 'X-Knock-Edition': 'personal-play', 'Content-Type': 'application/json' };
  assert.deepEqual(await (await app.request('/v1/catalog/categories?treeId=health', { headers })).json(), { data: [medical, plumber] });
  assert.equal((await app.request('/v1/businesses/medical', { headers })).status, 200);
  const booked = await app.request('/v1/bookings', { method: 'POST', headers, body: JSON.stringify({ categoryId: 'health.doctors' }) });
  assert.deepEqual(await booked.json(), { categoryId: 'health.doctors' });
  assert.equal((await app.request('/v1/fitness/private', { headers })).status, 401);
});
