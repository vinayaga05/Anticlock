import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, it } from 'node:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Query } from '../discovery/coverage.js';
import { serviceFilters } from './serviceDirectory.js';
import { searchGoogleServices, serviceSearchOffer } from './googleServices.js';

const env = { ...process.env };
beforeEach(() => {
  process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = 'true';
  process.env.GOOGLE_PLACES_API_KEY = 'test-only';
});
afterEach(() => {
  for (const key of ['GOOGLE_PLACES_DIRECTORY_PERMITTED', 'GOOGLE_PLACES_API_KEY']) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
});

const params = { categoryId: 'fitness.yoga', district: 'Pondicherry' };
const read: Query = (async statement => {
  const { sql, params: values } = new PgDialect().sqlToQuery(statement);
  assert.match(sql, /SELECT c.id, c.name FROM service_categories/);
  assert.match(sql, /c.status='published' AND t.status='published'/);
  return values.map(id => ({ id, name: 'QA' }));
}) as Query;
const place = {
  id: 'example', businessStatus: 'OPERATIONAL', displayName: { text: 'Example studio' },
  formattedAddress: 'Street, Puducherry', location: { latitude: 11.9, longitude: 79.8 },
  addressComponents: [
    { types: ['country'], shortText: 'IN' },
    { types: ['administrative_area_level_1'], longText: 'Puducherry' },
    { types: ['locality'], longText: 'Pondicherry' },
  ],
  attributions: [{ provider: 'Example', providerUri: 'https://example.test/' }],
};

it('offers only the 53 provider gaps, with a fixed query for each and no automatic search', async t => {
  const coverage = JSON.parse(readFileSync(new URL('../../../../docs/data/py-needs/coverage.json', import.meta.url), 'utf8'));
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push(body.textQuery);
    assert.equal(body.pageSize, 10);
    return Response.json({});
  });
  for (const row of coverage) {
    const filters = serviceFilters.parse({ ...params, categoryId: row.id });
    const offer = serviceSearchOffer(filters);
    const expected = row.status === 'published' && !row.records && !row.id.startsWith('entertainment.');
    assert.equal(Boolean(offer), expected, row.id);
    if (offer) {
      assert.equal(offer.district, 'Puducherry');
      assert.deepEqual(await searchGoogleServices(read, row.id, offer), {data: []});
    }
  }
  assert.equal(requests.length, 53);
  assert.equal(new Set(requests).size, 53);
  assert.ok(requests.every(q => q.endsWith(' in Puducherry, India')));
  for (const more of [{q:'someone'}, {locality:'Street'}, {ward:'1'}, {district:'Chennai'}, {visibility:'withheld'}])
    assert.equal(serviceSearchOffer(serviceFilters.parse({...params, ...more})), undefined);
});

it('rejects wrong-region, ambiguous and closed matches, deduplicates branches and preserves live attribution', async t => {
  const wrong = (value: string, index: number) => ({
    ...place, id: value,
    addressComponents: place.addressComponents.map((a, i) => i === index ? {...a, longText:value} : a),
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ places: [
    place, place, wrong('Karaikal', 2), wrong('Tamil Nadu', 1),
    {...place, id:'closed', businessStatus:'CLOSED_PERMANENTLY'},
    {...place, id:'ambiguous', addressComponents:place.addressComponents.slice(0,2)},
    {...place, id:'another', rating:4.1, userRatingCount:17},
  ] }));
  const a = await searchGoogleServices(read, 'mobile', params);
  assert.deepEqual(a.data.map(p=>p.placeId), ['example','another']);
  assert.equal(a.data[0]?.rating, null);
  assert.equal(a.data[1]?.userRatingCount, 17);
  assert.equal(a.data[0]?.attributions[0]?.uri, 'https://example.test/');
  assert.equal(new URL(a.data[0]!.googleMapsUri).searchParams.get('query_place_id'),'example');
  await searchGoogleServices(read, 'mobile', params);
  assert.equal(fetch.mock.callCount(),2);
});

it('does not call Google without permission, publication or an allowed query', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected'); });
  await assert.rejects(searchGoogleServices(read, 'a', {...params, q:'arbitrary'}));
  await assert.rejects(searchGoogleServices(async () => [], 'a', params), { status:404 });
  process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = 'false';
  await assert.rejects(searchGoogleServices(read, 'a', params), { status:404 });
  assert.equal(fetch.mock.callCount(),0);
});

it('fetches attributed photos only for the viewer who received the result', async t => {
  const { googleServicePhoto } = await import('./googleServices.js');
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (String(url).includes('searchText')) return Response.json({ places: [{...place,photos:[{name:'places/example/photos/photo1'}]}] });
    if (String(url).includes('/media')) return Response.json({photoUri:'https://example.test/image'});
    return Response.json({id:'example',photos:[{name:'places/example/photos/photo1',authorAttributions:[{displayName:'Author',uri:'https://example.test/author'}]}]});
  });
  await searchGoogleServices(read, 'photo-viewer', params);
  await assert.rejects(googleServicePhoto('someone-else','example'), {status:404});
  const photo = await googleServicePhoto('photo-viewer','example');
  assert.equal(photo?.src,'https://example.test/image');
  assert.equal(photo?.authorAttributions[0]?.displayName,'Author');
  await assert.rejects(googleServicePhoto('photo-viewer','example'), {status:404});
  assert.equal(fetch.mock.callCount(),3);
});
