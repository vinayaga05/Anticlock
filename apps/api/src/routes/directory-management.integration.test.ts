import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it, type TestContext } from 'node:test';
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth.js';

const testDb = process.env.DIRECTORY_MANAGEMENT_TEST_DATABASE_URL;

describe('Directory management with PostgreSQL', { skip: !testDb }, () => {
  let app: Hono<AppEnv>;
  let sql: typeof import('../db/client.js').sql;
  let operatorToken: string;
  let readerToken: string;
  let mobileToken: string;
  const actor = randomUUID();
  const reader = randomUUID();
  const shopIds: string[] = [];
  const serviceIds: string[] = [];
  const base = '/admin/directory-management';
  const tag = randomUUID().slice(0, 8);
  const listing = {
    name: `Directory Electronics ${tag}`,
    district: 'Puducherry',
    category: 'Electronics',
    address: '42 Mission Street, Puducherry 605001',
    latitude: 11.943,
    longitude: 79.808,
    sourceName: 'Test merchant',
    sourceUrl: `https://merchant.example.test/shop/${tag}`,
    license: 'Merchant permission',
  };

  before(async () => {
    const url = new URL(testDb!);
    assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && /^\/directory_management_test_\d+$/.test(url.pathname) && !url.search,
      'Use a migrated disposable directory_management_test_<number> database.');
    process.env.DATABASE_URL = url.href;
    sql = (await import('../db/client.js')).sql;
    const { directoryManagementRoutes } = await import('./directory-management.js');
    const { publicShopDirectoryRoutes } = await import('./shop-directory.js');
    const { publicServiceDirectoryRoutes } = await import('./service-directory.js');
    const { signToken } = await import('../lib/auth.js');
    app = new Hono<AppEnv>()
      .route(base, directoryManagementRoutes)
      .route('/v1/shop/directory', publicShopDirectoryRoutes)
      .route('/v1/service-directory', publicServiceDirectoryRoutes);

    for (const [id, role] of [[actor, 'ops'], [reader, 'content']]) {
      await sql`INSERT INTO users (id,email,name,password_hash)
        VALUES (${id!}, ${id + '@example.test'}, 'Directory QA', 'unused')`;
      await sql`INSERT INTO roles (id,name) VALUES (${role!}, ${role!}) ON CONFLICT DO NOTHING`;
      await sql`INSERT INTO user_roles (user_id,role_id) VALUES (${id!}, ${role!})`;
    }
    operatorToken = await signToken({ kind: 'admin', sub: actor, email: actor + '@example.test', name: 'Operator', roles: [] });
    readerToken = await signToken({ kind: 'admin', sub: reader, email: reader + '@example.test', name: 'Reader', roles: ['ops'] });
    mobileToken = await signToken({ kind: 'mobile', sub: randomUUID(), email: 'mobile@example.test', name: 'Mobile', roles: [] });
  });

  after(async () => {
    if (!sql) return;
    if (shopIds.length) await sql`DELETE FROM shop_directory_entries WHERE source_id IN ${sql(shopIds)}`;
    if (serviceIds.length) await sql`DELETE FROM local_directory_listings WHERE id IN ${sql(serviceIds)}`;
    await sql`DELETE FROM audit_logs WHERE actor_id = ${actor}`;
    await sql`DELETE FROM users WHERE id IN ${sql([actor, reader])}`;
    await sql.end({ timeout: 5 });
  });

  function request(path: string, method = 'GET', data?: unknown, token = operatorToken) {
    return app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  }

  async function checked(response: Response, status: number) {
    assert.equal(response.status, status, await response.clone().text());
    return response.json();
  }

  async function enableGoogleFixture(t: TestContext) {
    const originalPermission = process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED;
    const originalKey = process.env.GOOGLE_PLACES_API_KEY;
    t.after(() => {
      if (originalPermission === undefined) delete process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED;
      else process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = originalPermission;
      if (originalKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
      else process.env.GOOGLE_PLACES_API_KEY = originalKey;
    });
    process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = 'true';
    process.env.GOOGLE_PLACES_API_KEY = 'test-only';
    await sql`UPDATE discovery_photo_settings SET automatic = true WHERE singleton`;
  }

  it('checks current admin roles for all reads and mutations', async () => {
    for (const [path, method, body] of [
      ['/shop', 'GET', undefined], ['/shop', 'POST', listing],
      ['/service/import', 'POST', { mode: 'preview', text: '{}' }],
      ['/google', 'POST', { kind: 'service', district: 'Puducherry', preview: true }],
      ['/osm', 'POST', { kind: 'shop', district: 'Puducherry', category: 'bakery' }],
      ['/service/osm-options', 'GET', undefined],
    ] as const) {
      assert.equal((await request(base + path, method, body, '')).status, 401);
      assert.equal((await request(base + path, method, body, mobileToken)).status, 403);
      assert.equal((await request(base + path, method, body, readerToken)).status, path === '/shop' && method === 'GET' ? 200 : 403);
    }
  });

  it('previews JSONL with duplicates and invalid rows, inserts selected rows hidden and safely replays', async () => {
    const imported = {
      sourceId: randomUUID(), name: `Directory Bakery ${tag}`, tamilName: null, city: null,
      district: 'Karaikal', category: 'Bakery', address: null,
      latitude: 10.92, longitude: 79.83,
      sourceUrl: `https://www.openstreetmap.org/node/${Date.now()}`,
      sourceName: 'OpenStreetMap contributors', license: 'ODbL-1.0',
      retrievedAt: '2026-12-30T16:37:59.754631+00:00',
      details: { approximate: false, districtCode: '598', shopTag: 'bakery' },
    };
    shopIds.push(imported.sourceId);
    const text = [JSON.stringify(imported), '{', JSON.stringify(imported), JSON.stringify({ ...listing, latitude: null })].join('\n');
    const preview = await checked(await request(base + '/shop/import', 'POST', { mode: 'preview', text }), 200);
    assert.deepEqual(preview.rows.map((row: { status: string }) => row.status), ['ready', 'invalid', 'duplicate', 'invalid']);
    await checked(await request(`${base}/shop/${imported.sourceId}`), 404);
    const apply = { mode: 'apply', text, lines: [1] };
    const importedResult = await checked(await request(base + '/shop/import', 'POST', apply), 200);
    assert.equal(importedResult.rows[0].status, 'created');
    const hidden = await checked(await request(`${base}/shop/${imported.sourceId}`), 200);
    assert.equal(hidden.visible, false);
    assert.equal(hidden.districtCode, '598');
    assert.equal(hidden.sourceUrl, imported.sourceUrl);
    const options = await checked(await request(base + '/shop/options'), 200);
    assert.ok(options.districts.includes('Karaikal'));
    assert.ok(options.categories.some((item: { value: string }) => item.value === imported.category));
    const updated = await checked(await request(`${base}/shop/${imported.sourceId}`, 'PATCH', { version: hidden.version, name: 'Edited Bakery', visible: true }), 200);
    const repeated = await checked(await request(base + '/shop/import', 'POST', apply), 200);
    assert.equal(repeated.rows[0].status, 'duplicate');
    assert.equal((await checked(await request(`${base}/shop/${imported.sourceId}`), 200)).name, updated.name);
    await checked(await request(`${base}/shop/${imported.sourceId}`, 'PATCH', { version: hidden.version, visible: false }), 409);
  });

  it('stages a service import, publishes it in Needs and keeps source attribution', async () => {
    const record = {
      kind: 'business', externalKey: 'directory-test:' + tag, name: `Directory Clinic ${tag}`,
      category: 'Clinic', district: 'Puducherry', serviceCategoryIds: ['health.clinic'],
      latitude: 11.943, longitude: 79.808,
      sourceUrl: `https://www.openstreetmap.org/node/${Date.now()}`,
      sourceName: 'OpenStreetMap contributors', license: 'ODbL-1.0',
      publishable: true, localBody: 'Puducherry Municipality', searchArea: 'White Town',
      sourceLinks: ['https://www.openstreetmap.org/copyright'], locationEvidence: 'QA fixture',
    };
    const text = JSON.stringify(record);
    const write = await checked(await request(base + '/service/import', 'POST', { mode: 'apply', text, lines: [1] }), 200);
    assert.equal(write.rows[0].status, 'created');
    const query = new URLSearchParams({ district: 'Pondicherry', category: 'health.clinic', visibility: 'hidden', q: tag });
    const directory = await checked(await request(`${base}/service?${query}`), 200);
    assert.equal(directory.total, 1);
    const [service] = directory.entries;
    serviceIds.push(service.id);
    assert.equal(service.visible, false);
    assert.equal(service.locality, 'White Town');
    await checked(await request('/v1/service-directory/' + service.id), 404);
    const published = await checked(await request(`${base}/service/${service.id}`, 'PATCH', { version: service.version, visible: true }), 200);
    const live = await checked(await request('/v1/service-directory/' + service.id), 200);
    assert.equal(live.sourceUrl, record.sourceUrl);
    assert.deepEqual(live.sourceLinks, record.sourceLinks);
    assert.deepEqual(live.serviceCategoryIds, record.serviceCategoryIds);
    const hidden = await checked(await request(`${base}/service/${service.id}`, 'PATCH', { version: published.version, visible: false }), 200);
    assert.equal(hidden.visible, false);
    await checked(await request('/v1/service-directory/' + service.id), 404);
    const audits = await sql`SELECT action FROM audit_logs WHERE actor_id = ${actor} AND entity_id = ${service.id}`;
    assert.equal(audits.filter(row => row.action === 'directory_listing.update').length, 2);
  });

  it('saves a scoped confirmed Google match and serves all details on repeat reads', async t => {
    await enableGoogleFixture(t);
    const shop = await checked(await request(base + '/shop', 'POST', { ...listing, visible: true }), 201);
    shopIds.push(shop.id);
    const match = {
      id: 'directory-qa-match', displayName: { text: listing.name }, formattedAddress: listing.address,
      location: { latitude: listing.latitude, longitude: listing.longitude }, businessStatus: 'OPERATIONAL',
      googleMapsUri: 'https://maps.google.com/place/directory-qa', rating: 4.6, userRatingCount: 39,
      photos: [{ name: 'places/directory-qa-match/photos/branch-photo', authorAttributions: [{ displayName: 'Branch contributor' }] }],
    };
    const upstream = t.mock.method(globalThis, 'fetch', async (url: string) => {
      assert.equal(new URL(url).hostname, 'places.googleapis.com');
      return url.includes('/media?') ? Response.json({ photoUri: 'https://photos.example.test/branch.jpg' })
        : Response.json({ places: [match] });
    });
    const scope = { kind: 'shop', district: listing.district, ids: [shop.id] };
    const preview = await checked(await request(base + '/google', 'POST', { ...scope, preview: true }), 200);
    assert.deepEqual(preview.candidates.map((row: { id: string }) => row.id), [shop.id]);
    assert.equal(upstream.mock.callCount(), 0);
    const wrongDistrict = await checked(await request(base + '/google', 'POST', { ...scope, district: 'Mahe', preview: false }), 200);
    assert.equal(wrongDistrict.skipped, 1);
    assert.equal(upstream.mock.callCount(), 0);
    const apply = await checked(await request(base + '/google', 'POST', { ...scope, preview: false }), 200);
    assert.equal(apply.complete, 1, JSON.stringify(apply));
    const [stored] = await sql`SELECT google_place_id, google_details FROM shop_directory_entries WHERE source_id = ${shop.id}`;
    assert.equal(stored?.google_place_id, match.id);
    assert.equal(stored?.google_details.userRatingCount, match.userRatingCount);
    const admin = await checked(await request(`${base}/shop/${shop.id}`), 200);
    assert.equal(admin.googleDetails.photo.authorAttributions[0].displayName, 'Branch contributor');
    const mobile = await checked(await request('/v1/shop/directory?' + new URLSearchParams({ district: listing.district, search: tag })), 200);
    assert.equal(mobile.entries[0].googleDetails.rating, match.rating);
    assert.equal(mobile.entries[0].googleDetails.userRatingCount, match.userRatingCount);
    assert.equal(mobile.entries[0].googleDetails.photo.src, 'https://photos.example.test/branch.jpg');
    const repeat = await checked(await request(base + '/google', 'POST', { ...scope, preview: true }), 200);
    assert.equal(repeat.candidates.length, 0);
    assert.equal(upstream.mock.callCount(), 2);
  });

  it('enriches hidden shops and providers for admin review without exposing them publicly', async t => {
    await enableGoogleFixture(t);
    const fixtures = [
      { kind: 'shop', category: listing.category, name: 'Hidden Shop ' + tag, rating: 4.2, reviews: 12 },
      { kind: 'service', category: 'Clinic', name: 'Hidden Provider ' + tag, rating: 4.8, reviews: 35 },
    ] as const;
    const upstream = t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
      const target = new URL(url);
      assert.equal(target.origin, 'https://places.googleapis.com');
      const photo = fixtures.find(fixture => target.pathname.includes(`/hidden-${fixture.kind}/photos/`));
      if (photo) return Response.json({ photoUri: `https://photos.example.test/hidden-${photo.kind}.jpg` });

      assert.equal(target.pathname, '/v1/places:searchText');
      const { textQuery } = JSON.parse(String(request.body));
      const match = fixtures.find(fixture => textQuery.includes(fixture.name));
      assert.ok(match);
      return Response.json({ places: [{
        id: 'hidden-' + match.kind,
        displayName: { text: match.name },
        formattedAddress: listing.address,
        location: { latitude: listing.latitude, longitude: listing.longitude },
        businessStatus: 'OPERATIONAL',
        rating: match.rating,
        userRatingCount: match.reviews,
        photos: [{
          name: `places/hidden-${match.kind}/photos/branch-photo`,
          authorAttributions: [{ displayName: 'Branch contributor' }],
        }],
      }] });
    });

    for (const { kind, category, name, rating, reviews } of fixtures) {
      const input = {
        ...listing, category, name, visible: false, sourceUrl: listing.sourceUrl + '/hidden-' + kind,
        ...(kind === 'service' ? { serviceCategoryIds: ['health.clinic'] } : {}),
      };
      const { id } = await checked(await request(`${base}/${kind}`, 'POST', input), 201);
      (kind === 'shop' ? shopIds : serviceIds).push(id);
      const scope = { kind, district: listing.district, ids: [id] };
      const hidden = { ...scope, visibility: 'hidden' };
      const previousCalls = upstream.mock.callCount();

      await checked(await request(base + '/google', 'POST', { ...hidden, preview: false }, ''), 401);
      await checked(await request(base + '/google', 'POST', { ...hidden, preview: false }, readerToken), 403);
      const defaultScope = await checked(await request(base + '/google', 'POST', { ...scope, preview: false }), 200);
      assert.equal(defaultScope.skipped, 1);
      for (const visibility of ['hidden', 'all']) {
        const preview = await checked(await request(base + '/google', 'POST', { ...scope, visibility, preview: true }), 200);
        assert.deepEqual(preview.candidates.map((row: { id: string }) => row.id), [id]);
      }
      assert.equal(upstream.mock.callCount(), previousCalls);

      const apply = await checked(await request(base + '/google', 'POST', { ...hidden, preview: false }), 200);
      assert.equal(apply.complete, 1, JSON.stringify(apply));
      assert.equal(upstream.mock.callCount(), previousCalls + 2);
      const admin = await checked(await request(`${base}/${kind}/${id}`, 'GET', undefined, readerToken), 200);
      assert.equal(admin.visible, false);
      assert.equal(admin.googleMatched, true);
      assert.equal(admin.googleDetails.rating, rating);
      assert.equal(admin.googleDetails.userRatingCount, reviews);
      assert.equal(admin.googleDetails.photo.src, `https://photos.example.test/hidden-${kind}.jpg`);
      assert.equal(admin.googleDetails.photo.authorAttributions[0].displayName, 'Branch contributor');

      const publicPath = kind === 'shop' ? '/v1/shop/directory' : '/v1/service-directory';
      const filters = new URLSearchParams({
        district: listing.district,
        ...(kind === 'shop' ? { search: name } : { q: name, visibility: 'withheld' }),
      });
      const publicList = await checked(await request(`${publicPath}?${filters}`, 'GET', undefined, ''), 200);
      assert.equal(publicList.total, 0);
      await checked(await request(`${publicPath}/${id}/google`, 'GET', undefined, ''), 404);
      if (kind === 'service') await checked(await request(`${publicPath}/${id}`, 'GET', undefined, ''), 404);

      const repeat = await checked(await request(base + '/google', 'POST', { ...hidden, preview: false }), 200);
      assert.equal(repeat.skipped, 1);
      assert.equal(upstream.mock.callCount(), previousCalls + 2);
    }
  });
});
