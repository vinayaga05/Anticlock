import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const testUrl = process.env.DIRECTORY_MANAGEMENT_TEST_DATABASE_URL;

describe('Directory management Google enrichment', { skip: !testUrl }, () => {
  let database: typeof import('../db/client.js').sql;
  let query: typeof import('../discovery/coverage.js').query;
  let manageDirectoryGoogle: typeof import('../directory/adminDirectoryGoogle.js').manageDirectoryGoogle;
  let schema: typeof import('../directory/adminDirectoryGoogle.js').adminDirectoryGoogleInput;
  let readShopCache: (id: string) => Promise<Record<string, unknown>>;
  let previousAutomatic: boolean;
  const actor = randomUUID();
  const district = `Directory Test ${actor}`;
  const category = 'Furniture';
  const shopIds: string[] = [];
  const serviceIds: string[] = [];
  const latitude = 10.921723;
  const longitude = 79.8331173;
  const address = '11 Gandhi Road, 609602';

  before(async () => {
    const url = new URL(testUrl!);
    assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
    assert.match(url.pathname, /^\/directory_management_test(?:_\d+)?$/);
    process.env.DATABASE_URL = testUrl;
    process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = 'true';
    process.env.GOOGLE_PLACES_API_KEY = 'test-only';
    database = (await import('../db/client.js')).sql;
    query = (await import('../discovery/coverage.js')).query;
    ({ adminDirectoryGoogleInput: schema, manageDirectoryGoogle } = await import('../directory/adminDirectoryGoogle.js'));
    const [{ sql }, { shopGoogleColumns }] = await Promise.all([
      import('drizzle-orm'), import('../shop/shopDirectoryGoogleCache.js'),
    ]);
    readShopCache = async id => (await query(sql`SELECT ${shopGoogleColumns} FROM shop_directory_entries WHERE source_id=${id}::uuid`))[0]!;
    const [row] = await database`SELECT automatic FROM discovery_photo_settings WHERE singleton`;
    assert.equal(typeof row?.automatic, 'boolean');
    previousAutomatic = row!.automatic;
    await database`UPDATE discovery_photo_settings SET automatic=true WHERE singleton`;
  });

  after(async () => {
    if (!database) return;
    await database`DELETE FROM audit_logs WHERE actor_id=${actor}`;
    await database`DELETE FROM shop_directory_entries WHERE source_id = ANY(${shopIds}::uuid[])`;
    await database`DELETE FROM local_directory_listings WHERE id = ANY(${serviceIds}::uuid[])`;
    if (previousAutomatic != null) await database`UPDATE discovery_photo_settings SET automatic=${previousAutomatic} WHERE singleton`;
    await database.end();
  });

  async function shop(name: string, rowDistrict = district, visible = true) {
    const id = randomUUID();
    shopIds.push(id);
    await database`INSERT INTO shop_directory_entries (source_id, name, category, district, address, latitude, longitude,
      source_url, source_name, retrieved_at, visible)
      VALUES (${id}, ${name}, ${category}, ${rowDistrict}, ${address}, ${latitude}, ${longitude},
        ${'https://example.test/shops/' + id}, 'Test Source', now(), ${visible})`;
    return id;
  }

  function googlePlace(name: string, id = 'test-google-branch') {
    return { id, displayName: { text: name }, formattedAddress: address, location: { latitude, longitude },
      rating: 4.6, userRatingCount: 21, googleMapsUri: 'https://maps.google.com/?cid=321',
      photos: [{ name: `places/${id}/photos/test-photo`, authorAttributions: [{ displayName: 'Test Author' }] }] };
  }

  function request(body: Record<string, unknown>) {
    return manageDirectoryGoogle(query, schema.parse({ kind: 'shop', district, category, ...body }), actor);
  }

  it('returns a useful district preview without increasing the write limit', async () => {
    const ids = Array.from({ length: 41 }, () => randomUUID());
    const previewRun = (async statement => {
      const { PgDialect } = await import('drizzle-orm/pg-core');
      const { sql } = new PgDialect().sqlToQuery(statement);
      if (sql.includes('discovery_photo_settings')) return [{ automatic: true }];
      return ids.map(id => ({ id, name: id, district, category, googleEligible: true, branchKey: id }));
    }) as typeof query;
    const input = schema.parse({ kind: 'shop', district, category, preview: true });
    const first = await manageDirectoryGoogle(previewRun, input, actor);
    assert.equal(first.candidates.length, 40);
    assert.equal(first.hasMore, true);
    const next = await manageDirectoryGoogle(previewRun, { ...input, excludeIds: ids.slice(0, 2) }, actor);
    assert.equal(next.candidates.length, 39);
    assert.equal(next.hasMore, false);
    assert.equal(schema.safeParse({ ...input, preview: false, ids: ids.slice(0, 5) }).success, false);
  });

  it('previews without contacting Google, writes selected, eligible results and audits each completed row once', async t => {
    const name = 'Confirmed Fixture Furnishings';
    const id = await shop(name);
    const unrelated = await shop('Other District Fixture', district + ' Other');
    const hidden = await shop('Hidden Fixture', district, false);
    const place = googlePlace(name);
    const fetcher = t.mock.method(globalThis, 'fetch', async (url: string, info?: RequestInit) => {
      assert.equal(new URL(url).origin, 'https://places.googleapis.com');
      if (url.includes('/media?')) return Response.json({ photoUri: 'https://example.test/fixture-photo.jpg' });
      assert.ok(url.endsWith('places:searchText'));
      assert.match(String(info?.body), /Confirmed Fixture Furnishings/);
      return Response.json({ places: [place] });
    });

    assert.throws(() => schema.parse({ kind: 'shop', district, preview: false }), /Select up to four/);
    const plan = await request({ preview: true });
    assert.deepEqual(plan.candidates.map(row => row.id), [id]);
    assert.equal((await request({ preview: true, excludeIds: [id] })).candidates.length, 0);
    assert.equal(fetcher.mock.callCount(), 0);

    const run = await request({ preview: false, ids: [id, unrelated, hidden] });
    assert.deepEqual(run.results.map(row => row.status), ['complete', 'skipped', 'skipped']);
    assert.equal(run.complete, 1);
    assert.equal(run.hasMore, false);
    const saved = await readShopCache(id);
    assert.equal(saved.googlePlaceId, place.id);
    assert.deepEqual(saved.googleCache, {
      placeId: place.id, branchKey: saved.branchKey, rating: 4.6, userRatingCount: 21, googleMapsUri: place.googleMapsUri,
      photo: { src: 'https://example.test/fixture-photo.jpg', authorAttributions: [{ displayName: 'Test Author' }], googleMapsUri: place.googleMapsUri },
    });
    assert.equal((await request({ preview: false, ids: [id] })).results[0]?.status, 'skipped');
    assert.equal(fetcher.mock.callCount(), 2);
    const logs = await database`SELECT action, entity_id, metadata FROM audit_logs WHERE actor_id=${actor} AND entity_id=${id}`;
    assert.deepEqual([...logs], [{ action: 'directory.google_lookup', entity_id: id,
      metadata: { status: 'complete', photo: true, rating: true, reviewCount: true } }]);
  });

  it('rolls back conflicting lookups and preserves the prior branch details', async t => {
    const name = 'Previously Confirmed Fixture';
    const id = await shop(name);
    const { branchKey } = await readShopCache(id);
    assert.ok(typeof branchKey === 'string');
    const previous = { placeId: 'prior-branch', branchKey, googleMapsUri: 'https://maps.google.com/?cid=246',
      photo: null, rating: 3.9, userRatingCount: 7 };
    const checked = `${branchKey}:prior-branch:0:0:0`;
    await database`UPDATE shop_directory_entries SET google_place_id=${previous.placeId}, google_lookup_key=${checked},
      google_details=${JSON.stringify(previous)}::jsonb WHERE source_id=${id}`;
    const replacement = { ...googlePlace(name, 'different-branch'), photos: [] };
    const fetcher = t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.endsWith('/prior-branch')) return new Response(null, { status: 404 });
      assert.ok(url.endsWith('places:searchText'));
      return Response.json({ places: [replacement] });
    });
    const run = await request({ preview: false, ids: [id] });
    assert.equal(run.results[0]?.status, 'conflict');
    assert.equal(fetcher.mock.callCount(), 2);
    const saved = await readShopCache(id);
    assert.equal(saved.googlePlaceId, previous.placeId);
    assert.deepEqual(saved.googleCache, previous);
    assert.equal(saved.lookupKey, checked);
    assert.equal((await database`SELECT entity_id FROM audit_logs WHERE actor_id=${actor} AND entity_id=${id}`).length, 0);
    assert.equal((await request({ preview: true, excludeIds: [id] })).candidates.length, 0);
  });

  it('picks providers by catalog category ID and reports a checked unmatched branch', async t => {
    const id = randomUUID();
    serviceIds.push(id);
    const providerCategory = 'home.electrician';
    await database`INSERT INTO local_directory_listings (id, external_key, kind, name, category, district, address,
      latitude, longitude, source_url, source_name, license, publishable, service_category_ids)
      VALUES (${id}, ${id}, 'business', 'Service Fixture', 'Electrician', ${district}, ${address}, ${latitude}, ${longitude},
        'https://example.test/services', 'QA', 'QA', true, ARRAY[${providerCategory}])`;
    const fetcher = t.mock.method(globalThis, 'fetch', async (url: string) => {
      assert.ok(url.endsWith('places:searchText'));
      return Response.json({ places: [] });
    });
    const body = { kind: 'service', category: providerCategory };
    assert.equal((await request({ ...body, preview: true })).candidates[0]?.id, id);
    const run = await request({ ...body, preview: false, ids: [id] });
    assert.equal(run.results[0]?.status, 'unmatched');
    assert.equal(run.processed, 1);
    assert.equal(run.matched, 0);
    assert.equal(fetcher.mock.callCount(), 1);
    assert.equal((await request({ ...body, preview: true, recheckUnmatched: true })).candidates[0]?.id, id);
    const [log] = await database`SELECT metadata, entity_type FROM audit_logs WHERE actor_id=${actor} AND entity_id=${id}`;
    assert.equal(log?.metadata.status, 'unmatched');
    assert.equal(log?.entity_type, 'local_directory_listing');
  });
});
