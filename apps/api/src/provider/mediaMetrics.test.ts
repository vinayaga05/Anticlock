import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MediaMetrics, mediaMetrics, monitorMedia } from '../discovery/mediaMetrics.js';
import { liveReviews, lookupPlace, matchesCandidate } from '../discovery/googlePlaces.js';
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
test('photo search chooses the verified place beyond the first result', async (t) => {
  const oldKey = process.env.GOOGLE_PLACES_API_KEY;
  const oldFlag = process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED;
  t.after(() => {
    if (oldKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = oldKey;
    if (oldFlag === undefined) delete process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED;
    else process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = oldFlag;
  });
  process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = 'true';
  process.env.GOOGLE_PLACES_API_KEY = 'fixture';
  const candidate = {
    name: 'Example Clinic',
    address: '12 Mission Street, Puducherry',
    pincode: '605001',
    phone: '0413 2234567',
    latitude: 11.934,
    longitude: 79.831,
  };
  const upstream = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    assert.equal(body.maxResultCount, 5);
    assert.deepEqual(body.locationBias.circle.center, {
      latitude: candidate.latitude, longitude: candidate.longitude,
    });
    return Response.json({ places: [
      { id: 'wrong', displayName: { text: candidate.name }, formattedAddress: '13 Mission Street, Puducherry 605001', nationalPhoneNumber: '0413 2000000' },
      { id: 'right', displayName: { text: candidate.name }, formattedAddress: '12 Mission Street, Puducherry 605001', nationalPhoneNumber: candidate.phone },
    ] });
  });
  const place = await lookupPlace(candidate.name, candidate.address, null, false, candidate);
  assert.equal(place?.id, 'right');
  assert.equal(upstream.mock.callCount(), 1);
});
test('exact business name and nearby coordinates can verify reformatted addresses', () => {
  const candidate = {
    name: 'Agera Skin Clinic', address: '384 Bharathi Street, Puducherry',
    pincode: '605001', phone: null, latitude: 11.934, longitude: 79.831,
  };
  const place = {
    id: 'place-1', displayName: { text: candidate.name },
    formattedAddress: 'Petit Canal Road, Puducherry 605001',
    location: { latitude: 11.9344, longitude: 79.8314 },
  };
  assert.equal(matchesCandidate(candidate, place), true);
  assert.equal(matchesCandidate(candidate, {
    ...place, displayName: { text: 'Agera Skin Clinic - Dermatology & Aesthetics' },
  }), true);
  assert.equal(matchesCandidate(candidate, {
    ...place, location: { latitude: 11.944, longitude: 79.841 },
  }), false);
  assert.equal(matchesCandidate(candidate, {
    ...place, displayName: { text: 'Agera Skin Clinic - Dermatology & Aesthetics' },
    location: { latitude: 11.944, longitude: 79.841 },
  }), false);
  assert.equal(matchesCandidate(candidate, {
    ...place, displayName: { text: 'Another Skin Clinic' },
  }), false);
  assert.equal(matchesCandidate(candidate, {
    ...place, formattedAddress: 'Petit Canal Road, Puducherry 605002',
  }), false);
});
test('Google reviews are fetched live with attribution and an individual Maps link', async (t) => {
  const previousKey = process.env.GOOGLE_PLACES_API_KEY;
  const previousFlag = process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED;
  t.after(() => {
    if (previousKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = previousKey;
    if (previousFlag === undefined) delete process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED;
    else process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = previousFlag;
  });
  process.env.GOOGLE_PLACES_API_KEY = 'fixture';
  process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = 'true';
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.match(String(new Headers(init.headers).get('X-Goog-FieldMask')), /userRatingCount,reviews/);
    return Response.json({
      id: 'place-1', rating: 4.6, userRatingCount: 20,
      googleMapsUri: 'https://maps.google.com/place/1',
      reviews: [
        { rating: 5, text: { text: 'Helpful staff' }, googleMapsUri: 'https://maps.google.com/review/1',
          authorAttribution: { displayName: 'Reviewer', uri: 'https://maps.google.com/contrib/1', photoUri: 'https://example.com/avatar' } },
        { rating: 1, text: { text: 'No source link' } },
      ],
    });
  });
  const result = await liveReviews('place-1');
  assert.equal(result.rating, 4.6);
  assert.equal(result.reviews.length, 1);
  assert.equal(result.reviews[0].author.name, 'Reviewer');
  assert.equal(result.reviews[0].googleMapsUri, 'https://maps.google.com/review/1');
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
