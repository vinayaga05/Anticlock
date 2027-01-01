import assert from 'node:assert/strict';
import { it } from 'node:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Query } from '../discovery/coverage.js';
import { adminDirectoryOsmInput, previewDirectoryOsm } from '../directory/adminDirectoryOsm.js';

const sourceUrl = 'https://www.openstreetmap.org/node/9591574318';
const shopId = 'e12295b9-4cb9-5b05-910b-97854989f4c0';

it('previews attributed, draft-only shop records for the actual region and reports known IDs', async () => {
  const input = adminDirectoryOsmInput.parse({
    kind: 'shop', district: 'Karaikal', category: 'mobile_phone', updatedSince: '2026-12-20',
  });
  const run = (async statement => {
    const { sql, params } = new PgDialect().sqlToQuery(statement);
    assert.match(sql, /FROM shop_directory_entries/);
    assert.doesNotMatch(sql, /INSERT|UPDATE|DELETE/);
    assert.deepEqual(params, [sourceUrl]);
    return [{ id: shopId, sourceUrl }];
  }) as Query;
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://overpass-api.de/api/interpreter');
    assert.equal(init?.redirect, 'error');
    const query = (init?.body as URLSearchParams).get('data')!;
    assert.match(query, /ISO3166-2"="IN-PY/);
    assert.match(query, /nwr\(area\.py\)\["shop"="mobile_phone"\]/);
    assert.match(query, /\(10\.85,79\.73,11\.05,79\.91\)/);
    assert.match(query, /\(newer:"2026-12-20T00:00:00Z"\)/);
    const valid = { type: 'node', id: 9591574318, lat: 10.921723, lon: 79.8331173,
      timestamp: '2026-12-28T02:30:00Z', tags: { 'name:ta': 'கடை', shop: 'mobile_phone' } };
    return Response.json({ elements: [
      valid, valid,
      { ...valid, id: 100, lat: 12 },
      { ...valid, id: 101, tags: { ...valid.tags, disused: 'yes' } },
      { ...valid, id: 102, tags: { ...valid.tags, 'addr:state': 'Tamil Nadu' } },
    ] });
  };
  const preview = await previewDirectoryOsm(run, input, fetcher);
  assert.equal(preview.skipped, 4);
  assert.equal(preview.limited, false);
  const [entry] = preview.candidates;
  assert.equal(entry?.existingId, shopId);
  assert.equal(entry?.record.sourceId, shopId);
  assert.equal(entry?.record.sourceUrl, sourceUrl);
  assert.equal(entry?.record.name, 'கடை');
  assert.equal(entry?.record.visible, false);
  assert.equal(entry?.record.category, 'Mobile phones');
  assert.equal(entry?.record.license, 'ODbL-1.0');
});

it('validates the query scope and rejects an incomplete Overpass response', async () => {
  assert.equal(adminDirectoryOsmInput.safeParse({ kind: 'shop', district: 'Mahe', category: 'bakery"];out;' }).success, false);
  assert.equal(adminDirectoryOsmInput.safeParse({ kind: 'shop', district: 'Madurai', category: 'bakery' }).success, false);
  assert.equal(adminDirectoryOsmInput.safeParse({ kind: 'service', district: 'Yanam', category: 'rooms.veg_restaurant' }).success, false);
  const input = adminDirectoryOsmInput.parse({ kind: 'service', district: 'Mahé', category: 'health.pharmacy' });
  assert.equal(input.district, 'Mahe');
  await assert.rejects(previewDirectoryOsm(async () => {
    throw new Error('An incomplete preview must not query local matches');
  }, input, async () => Response.json({ elements: [], remark: 'runtime error' })), { status: 503 });
});
