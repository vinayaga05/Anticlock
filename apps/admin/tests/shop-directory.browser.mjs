// Local session and database only. Live media is opt-in and limited to the two tested shops.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { Hono } from 'hono';
import { sql } from '../../api/src/db/client.ts';
import { adminShopDirectoryRoutes } from '../../api/src/routes/shop-directory.ts';

const db = new URL(
  process.env.DATABASE_URL || 'postgres://localhost:5432/anticlock'
);
assert.ok(
  ['localhost', '127.0.0.1'].includes(db.hostname) &&
    db.pathname === '/anticlock' &&
    !db.search
);
const web = 'http://127.0.0.1:3107',
  api = 'http://127.0.0.1:4107';
const live = process.env.SHOP_LIVE_MEDIA_QA === '1';
const output = live ? 'output/playwright/shop-media' : 'output/playwright';
const mediaShops = new Set([
  'aa3944d3-34a7-5d09-bf4d-f8af45e22cfd',
  'b5013fa9-90f1-59ab-8d1f-9acae40b0a8a',
]);
const images = new Set();
await mkdir(output, { recursive: true });
let browser;
try {
  const [admin] =
    await sql`SELECT users.id FROM users JOIN user_roles ON users.id=user_roles.user_id
    WHERE is_active AND role_id='super_admin' LIMIT 1`;
  assert.ok(admin, 'Local QA requires an existing active catalog reader');
  const routes = new Hono()
    .use('*', async (c, next) => {
      c.set('auth', { kind: 'admin', sub: admin.id });
      await next();
    })
    .route('/admin/shop/directory', adminShopDirectoryRoutes);
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const ctx = await browser.newContext({
    viewport: { width: 1480, height: 1030 },
  });
  await ctx.addInitScript(() =>
    localStorage.setItem('anticlock_admin_token', 'qa-ui-only')
  );
  let allowed = true,
    calls = 0;
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.origin === web) return route.continue();
    if (
      live &&
      route.request().resourceType() === 'image' &&
      images.has(u.href)
    )
      return route.continue();
    if (u.origin !== api) return route.abort();
    const headers = {
      'Access-Control-Allow-Origin': web,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,content-type',
    };
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers });
    if (u.pathname === '/auth/admin/me')
      return route.fulfill({
        headers,
        json: {
          user: {
            id: 'qa',
            name: 'Local QA',
            roles: [],
            permissions: allowed ? ['catalog.read'] : [],
          },
        },
      });
    if (
      u.pathname.startsWith('/admin/shop/directory') &&
      route.request().method() === 'GET'
    ) {
      calls++;
      const lookup = u.pathname.match(
        /^\/admin\/shop\/directory\/([^/]+)\/google$/
      );
      if (lookup && (!live || !mediaShops.has(lookup[1])))
        return route.fulfill({
          headers,
          status: 200,
          body: 'null',
          contentType: 'application/json',
        });
      const r = await routes.request(u.pathname + u.search);
      const data = await r.json();
      if (live && data?.photo?.src) images.add(data.photo.src);
      if (live)
        for (const shop of data?.entries ?? []) {
          if (mediaShops.has(shop.id))
            for (const p of shop.merchantProducts)
              if (p.imageUrl) images.add(p.imageUrl);
        }
      return route.fulfill({ headers, status: r.status, json: data });
    }
    return route.fulfill({ headers, json: {} });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(web + '/shop/directory');
  const table = page.getByRole('table', { name: 'Shop directory' });
  await table.waitFor({ timeout: 60000 });
  assert.equal(await table.locator('tbody tr').count(), 25);
  assert.equal(
    await page
      .getByRole('link', { name: '© OpenStreetMap contributors' })
      .getAttribute('href'),
    'https://www.openstreetmap.org/copyright'
  );
  await page.getByText('7,523 matching listings').waitFor();
  await page.screenshot({ path: output + '/admin-directory.png' });
  const first = await table.locator('tbody tr').first().innerText();
  await page.getByRole('link', { name: 'Next', exact: true }).click();
  await page.waitForURL(/offset=25/);
  await page.getByText(/26–50 of/).waitFor();
  assert.notEqual(await table.locator('tbody tr').first().innerText(), first);
  await page.getByLabel('District', { exact: true }).selectOption('Madurai');
  await page.getByLabel('Catalog', { exact: true }).selectOption('available');
  await page.getByLabel('Search', { exact: true }).fill('saree');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await table.getByText('Rajmahal Silks', { exact: true }).waitFor();
  const merchant = table.getByRole('row').filter({ hasText: 'Rajmahal Silks' });
  await merchant.locator('summary').click();
  await merchant.getByText(/₹32,100 · Merchant price/).waitFor();
  const product = table.getByRole('link', {
    name: 'Brown geometric silk saree',
  });
  assert.match(
    await product.getAttribute('href'),
    /^https:\/\/www\.rajmahalsilks\.com\//
  );
  if (live) {
    for (const name of ['Pothys', 'Rajmahal Silks']) {
      const row = table.getByRole('row').filter({ hasText: name });
      await row.scrollIntoViewIfNeeded();
      await row.getByText(/★ · [0-9,]+ reviews/).waitFor({ timeout: 15000 });
      await row.getByText(/Photo by/).waitFor();
      if (name === 'Pothys') await row.locator('summary').click();
      await row.locator('img').first().waitFor();
      assert.equal(await row.locator('img').count(), 2);
      for (const image of await row.locator('img').all()) {
        await image.scrollIntoViewIfNeeded();
        assert.ok(
          await image.evaluate(async (img) => {
            await img.decode();
            return img.naturalWidth > 0;
          })
        );
      }
    }
    await table.getByText(/₹3,163.50 · Merchant price/).waitFor();
    await table.screenshot({ path: output + '/admin-shop-photos.png' });
  }
  await page.screenshot({ path: output + '/admin-merchant.png' });
  await page.getByRole('link', { name: 'Clear filters' }).click();
  await page.getByText('7,523 matching listings').waitFor();
  await page.getByLabel('Listing source').selectOption('TringoBiz');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.getByText('6 matching listings').waitFor();
  assert.equal(await table.locator('tbody tr').count(), 6);
  await page
    .getByLabel('Search', { exact: true })
    .fill('no-such-shop-59810836');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.getByText('No matching shops on this page.').waitFor();
  const prior = calls;
  allowed = false;
  await page.reload();
  await page.getByText(/permission to view shops/).waitFor();
  assert.equal(calls, prior);
  assert.deepEqual(errors, []);
  console.log(
    'PASS admin directory, attribution, pagination, filters, merchant link, empty results and denied access'
  );
} finally {
  await browser?.close();
  await sql.end();
}
