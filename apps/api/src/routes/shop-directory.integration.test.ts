import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import type { ShopDirectoryPage } from '@anticlock/contracts';
import { sql } from '../db/client.js';
import {
  adminShopDirectoryRoutes,
  publicShopDirectoryRoutes,
} from './shop-directory.js';
import type { AppEnv } from '../middleware/auth.js';

const app = new Hono<AppEnv>()
  .route('/v1/shop/directory', publicShopDirectoryRoutes)
  .route('/admin/shop/directory', adminShopDirectoryRoutes);

it('requires an admin session on all admin endpoints', async () => {
  for (const suffix of [
    '',
    '/options',
    '/aa3944d3-34a7-5d09-bf4d-f8af45e22cfd/google',
  ]) {
    assert.equal(
      (await app.request('/admin/shop/directory' + suffix)).status,
      401
    );
  }
});
it('rejects incomplete coordinates and out-of-range pagination before querying', async () => {
  for (const params of [
    'latitude=9',
    'longitude=12',
    'latitude=&longitude=78',
    'latitude=91&longitude=78',
    'offset=-1',
    'limit=100',
  ]) {
    assert.equal(
      (await app.request('/v1/shop/directory?' + params)).status,
      400
    );
  }
});
it('never takes a client-supplied Google text query or place ID', async () => {
  const result = await app.request(
    '/v1/shop/directory/arbitrary-place/google?name=test'
  );
  assert.equal(result.status, 400);
  assert.match(result.headers.get('Cache-Control') ?? '', /no-store/);
});

// Read-only acceptance test for the bundled snapshot after a local import. No fixtures or tokens written.
describe(
  'Tamil Nadu shop snapshot',
  { skip: process.env.SHOP_SNAPSHOT_QA !== '1' },
  () => {
    before(() => {
      const db = new URL(
        process.env.DATABASE_URL ?? 'postgres://localhost:5432/anticlock'
      );
      assert.ok(
        ['127.0.0.1', 'localhost'].includes(db.hostname) &&
          db.pathname === '/anticlock' &&
          !db.search
      );
    });
    after(async () => {
      await sql.end();
    });
    async function list(params: Record<string, string> = {}) {
      const response = await app.request(
        '/v1/shop/directory?' + new URLSearchParams(params)
      );
      assert.equal(response.status, 200);
      return (await response.json()) as ShopDirectoryPage;
    }
    it('reconciles every source ID, district and count with the saved export', async () => {
      const dir = new URL('../../../../docs/data/tn-shops/', import.meta.url);
      const lines = (await readFile(new URL('records.jsonl', dir), 'utf8'))
        .trim()
        .split('\n');
      const expected = lines.map((line) => JSON.parse(line));
      const rows =
        await sql`SELECT source_id,name,district,source_url,license,visible FROM shop_directory_entries
        WHERE source_name='OpenStreetMap contributors' ORDER BY source_url COLLATE "C"`;
      assert.equal(rows.length, expected.length);
      for (const [i, row] of rows.entries()) {
        const r = expected[i];
        assert.deepEqual(
          [
            row.source_id,
            row.name,
            row.district,
            row.source_url,
            row.license,
            row.visible,
          ],
          [r.sourceId, r.name, r.district, r.sourceUrl, 'ODbL-1.0', true]
        );
      }
      const counts = (
        await readFile(new URL('district-coverage.csv', dir), 'utf8')
      )
        .trim()
        .split('\n')
        .slice(1);
      const options = await (
        await app.request('/v1/shop/directory/options')
      ).json();
      assert.equal(options.districts.length, counts.length);
      assert.deepEqual(options.sources, [
        'OpenStreetMap contributors',
        'TringoBiz',
      ]);
      for (const line of counts) {
        const [district, , count] = line.split(',');
        const result = await list({
          district,
          source: 'OpenStreetMap contributors',
          limit: '1',
        });
        assert.equal(result.total, Number(count), district);
        assert.equal(result.entries[0]?.district, district);
      }
      assert.equal((await list({ source: 'TringoBiz' })).total, 6);
      console.log(
        'Reconciled ' +
          rows.length +
          ' OpenStreetMap objects in ' +
          counts.length +
          ' districts.'
      );
    });
    it('matches aliases, filters by category, and pages deterministically', async () => {
      for (const [key, name] of [
        ['Thoothukudi', 'Tuticorin'],
        ['Kancheepuram', 'Kanchipuram'],
        ['Tiruvallur', 'Thiruvallur'],
        ['Tiruvarur', 'Thiruvarur'],
        ['Viluppuram', 'Villupuram'],
      ]) {
        assert.equal(
          (await list({ district: key })).total,
          (await list({ district: name })).total
        );
      }
      const filter = { district: 'Madurai', category: 'Clothing' };
      const a = await list(filter),
        b = await list({ ...filter, offset: '20' });
      assert.equal(a.total, 32);
      const all = a.entries.concat(b.entries);
      assert.equal(new Set(all.map((r) => r.id)).size, a.total);
      assert.ok(
        all.every((r) => r.district === 'Madurai' && r.category === 'Clothing')
      );
      assert.equal((await list({ ...filter, offset: '99999' })).total, a.total);
      assert.ok((await list({ search: 'textiles and garments' })).total > 900);
      assert.equal((await list({ search: '%_' })).total, 0);
    });
    it('returns attributed catalog links without claiming branch availability or seller privileges', async () => {
      const page = await list({
        products: 'available',
        search: 'saree',
        district: 'Madurai',
      });
      assert.equal(page.total, 2);
      const shop = page.entries.find(
        (record) => record.name === 'Rajmahal Silks'
      )!;
      assert.equal(shop.name, 'Rajmahal Silks');
      assert.equal(
        (await list({ search: 'ராஜ்மஹால்' })).entries.some(
          (r) => r.id === shop.id
        ),
        true
      );
      assert.equal(shop.address?.match(/625001/g)?.length, 1);
      assert.match(
        shop.merchantProducts[0].url,
        /^https:\/\/www\.rajmahalsilks\.com\//
      );
      assert.ok(
        !('businessType' in shop) && !('inventory' in shop.merchantProducts[0])
      );
      const products = await list({ products: 'available', limit: '50' });
      const next = await list({
        products: 'available',
        limit: '50',
        offset: '50',
      });
      assert.equal(products.total, 54);
      const catalog = [...products.entries, ...next.entries].flatMap(
        (r) => r.merchantProducts
      );
      assert.ok(catalog.every((p) => p.imageUrl?.startsWith('https://')));
      assert.equal(
        new Set(catalog.filter((p) => p.price).map((p) => p.url)).size,
        13
      );
      assert.ok(catalog.every((p) => !('correctsPrice' in p)));
      assert.ok(
        catalog
          .filter((p) => !p.price)
          .every((p) => p.name === 'Mysore pak' && p.unavailableOn)
      );
      assert.equal(
        catalog.find((p) => p.name === 'Multicolour budget silk saree')?.price
          ?.paise,
        316350
      );
      const special = catalog.find((p) => p.name === 'Special Mysore pak');
      assert.equal(special?.price?.paise, 20476);
      assert.equal(special?.price?.variant, '250 g');
      assert.equal(
        new Set(
          [...products.entries, ...next.entries].flatMap((r) =>
            r.merchantProducts.map((p) => p.url)
          )
        ).size,
        14
      );
    });
    it('serves dated merchant prices for textile and food products', async () => {
      const textile = await list({
        search: 'Rajmahal Silks',
        products: 'available',
      });
      assert.equal(
        textile.entries[0].merchantProducts[0].price?.paise,
        3210000
      );
      const food = await list({
        search: 'Wild Origins Honey',
        products: 'available',
      });
      assert.ok(food.entries.length > 0);
      assert.ok(
        food.entries.every((shop) =>
          shop.merchantProducts.some(
            (p) => p.price?.paise === 33000 && p.price.variant === '250 g'
          )
        )
      );
    });
    it('applies the 25 km radius and nearest order before pagination', async () => {
      const filter = { latitude: '9.9204042', longitude: '78.125399' };
      const a = await list(filter),
        b = await list({ ...filter, offset: '20' });
      assert.ok(a.total > 20);
      assert.equal(a.entries[0].distanceKm, 0);
      const km = a.entries.concat(b.entries).map((e) => e.distanceKm!);
      assert.ok(
        km.every((v, i) => v != null && v <= 25 && (!i || v >= km[i - 1]))
      );
      assert.equal((await list({ latitude: '0', longitude: '0' })).total, 0);
    });
  }
);
