import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MediaMetrics, mediaMetrics, monitorMedia } from '../discovery/mediaMetrics.js';
import { lookupPlace } from '../discovery/googlePlaces.js';
import { Hono } from 'hono';

test('fixed minute buckets expire, aggregate errors, and estimate configured costs', (t) => {
  let time = 0;
  t.mock.method(Date, 'now', () => time);
  const metrics = new MediaMetrics();
  const prev = process.env.GOOGLE_SEARCH_USD_PER_1000;
  t.after(() => {
    if (prev === undefined) delete process.env.GOOGLE_SEARCH_USD_PER_1000;
    else process.env.GOOGLE_SEARCH_USD_PER_1000 = prev;
  });
  delete process.env.GOOGLE_SEARCH_USD_PER_1000;
  metrics.record('Google search', 429, 100);
  metrics.event('joined');
  assert.equal(metrics.snapshot().estimateUsd, null);
  process.env.GOOGLE_SEARCH_USD_PER_1000 = '5';
  time = 60000;
  metrics.record('Google search', 200, 30);
  assert.equal(metrics.snapshot().estimateUsd, 0.01);
  assert.deepEqual(metrics.snapshot().operations[0], {
    name: 'Google search',
    requests: 2,
    errors: 1,
    rateLimited: 1,
    bytes: 0,
    maxMs: 100,
    meanMs: 65,
  });
  time = 3600000;
  assert.equal(metrics.snapshot().events.joined, 0);
  assert.equal(metrics.snapshot().operations[0].requests, 1);
  time += 60000;
  assert.equal(metrics.snapshot().operations.length, 0);
});
test('monitor excludes IDs, paths, and unrelated routes', async () => {
  const app = new Hono();
  app.use('*', monitorMedia);
  app.get('*', (c) => c.text('not found', 404));
  await app.request('/v1/other');
  await app.request('/v1/marketplace/providers/test-id/google-photo?secret=test');
  const snapshot = mediaMetrics.snapshot();
  assert.equal(snapshot.operations.length, 1);
  assert.equal(snapshot.operations[0].errors, 1);
  assert.doesNotMatch(JSON.stringify(snapshot), /secret|test-id/);
});
test('quota responses suppress further outbound calls until retry time', async (t) => {
  const old = { ...process.env };
  t.after(() => {
    for (const name of ['GOOGLE_PLACES_DIRECTORY_PERMITTED', 'GOOGLE_PLACES_API_KEY']) {
      if (old[name] === undefined) delete process.env[name];
      else process.env[name] = old[name];
    }
  });
  process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = 'true';
  process.env.GOOGLE_PLACES_API_KEY = 'fixture';
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const upstream = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 429, headers: { 'Retry-After': '10' } })
  );
  const call = () => lookupPlace('fixture', 'address', null, false);
  await assert.rejects(call(), { status: 429 });
  await assert.rejects(call(), { status: 429 });
  assert.equal(upstream.mock.callCount(), 1);
  now += 10001;
  await assert.rejects(call(), { status: 429 });
  assert.equal(upstream.mock.callCount(), 2);
});
