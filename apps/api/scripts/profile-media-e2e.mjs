/** Run from repository root against a disposable, migrated local database and API only. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import bcrypt from 'bcryptjs';
import { chromium } from 'playwright';

const target = new URL(process.env.DATABASE_URL);
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.port, '55498');
assert.equal(target.pathname, '/postgres');
assert.equal(process.env.PROFILE_MEDIA_DISPOSABLE, 'yes');
const api = 'http://127.0.0.1:4198';
const sql = postgres(target.href);
const simulate = process.env.PROFILE_MEDIA_MOCK_PLACES === 'yes';
const dir = await mkdtemp(join(tmpdir(), 'media-validation-'));
const file = (video) => join(dir, video ? 'video.mp4' : 'photo.png');
const data = async (video) => readFile(file(video));
const email = 'review-' + randomUUID() + '@example.test',
  password = randomUUID();
const actor = randomUUID(),
  id = randomUUID(),
  user = randomUUID(),
  app = randomUUID(),
  provider = randomUUID();
let browser;
try {
  const [state] =
    await sql`SELECT (SELECT count(*) FROM users)+(SELECT count(*) FROM providers)+(SELECT count(*) FROM provider_candidates) AS rows`;
  assert.equal(Number(state.rows), 0, 'Requires a fresh disposable database');
  for (const video of [false, true])
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      video ? 'color=blue:s=120x120:d=1' : 'color=red:s=120x120',
      ...(video ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'] : ['-frames:v', '1']),
      file(video),
    ]);
  await sql`INSERT INTO roles(id,name) VALUES ('super_admin','Test admin') ON CONFLICT DO NOTHING`;
  await sql`INSERT INTO users(id,name,email,password_hash) VALUES (${actor},'Fixture reviewer',${email},${await bcrypt.hash(
    password,
    8
  )})`;
  await sql`INSERT INTO user_roles(user_id,role_id) VALUES (${actor},'super_admin')`;
  await sql`INSERT INTO provider_candidates(id,area_id,category_id,source_kind,source,source_ref,permission_ref,observed_at,imported_by,name,name_key,address,address_key)
    VALUES (${id},'py-pdy-ward-01','health.doctors','partner','fixture',${id},'test',now(),${actor},'Fixture clinic','fixture','Fixture Test Road','test')`;
  const login = await fetch(api + '/auth/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const auth = { Authorization: 'Bearer ' + token };
  const send = async (path, init = {}) => {
    const res = await fetch(api + path, init);
    if (!res.ok) throw new Error(path + ' ' + res.status + ' ' + (await res.text()).slice(0, 150));
    return res.json();
  };
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  page.setDefaultTimeout(9000);
  await page.addInitScript((value) => localStorage.setItem('anticlock_admin_token', value), token);
  await page.route('http://localhost:4000/**', (route) =>
    route.continue({ url: route.request().url().replace('http://localhost:4000', api) })
  );
  page.on('pageerror', (err) => console.error(err.message));
  page.on('response', (r) => {
    if (r.status() >= 400) console.error('HTTP', r.status(), new URL(r.url()).pathname);
  });
  if (simulate)
    await page.route('https://photos.example.invalid/**', (route) =>
      route.fulfill({ path: file(false) })
    );
  await page.goto('http://localhost:3000/provider-discovery');
  const card = page.locator('#candidate-' + id),
    hero = '[class*="portraitPanel"]';
  const verify = async (selector, video) =>
    page.waitForFunction(
      ({ selector, video }) => {
        const el = document.querySelector(selector + (video ? ' video' : ' img'));
        return (
          el &&
          el.src.startsWith('blob:') &&
          (video ? el.videoWidth && !el.paused && el.muted : el.naturalWidth)
        );
      },
      { selector, video }
    );
  const goBack = () => page.getByText('Back to doctors', { exact: false }).click();
  if (simulate) await page.getByText('Fixture photographer').first().waitFor();
  await card.click();
  if (simulate) await page.getByText('Fixture photographer').first().waitFor();
  for (const video of [false, true]) {
    await page.locator('input[type=file]').first().setInputFiles(file(video));
    await verify(hero, video);
    await goBack();
    await verify('article:has(#candidate-' + id + ')', video);
    await card.click();
    await verify(hero, video);
  }
  const [privateVideo] =
    await sql`SELECT a.id,a.storage_key FROM provider_candidate_media m JOIN media_assets a ON a.id=m.asset_id WHERE candidate_id=${id} AND kind='video'`;
  const path = '/admin/provider-discovery/candidates/' + id + '/media/' + privateVideo.id;
  assert.equal((await fetch(api + path)).status, 401);
  assert.equal(
    (
      await fetch(
        api + '/v1/media/file/private-documents/' + encodeURIComponent(privateVideo.storage_key)
      )
    ).status,
    403
  );
  const probe = await fetch(api + path, { headers: { ...auth, Range: 'bytes=0-1' } });
  assert.equal(probe.status, 206);
  assert.deepEqual(Buffer.from(await probe.arrayBuffer()), (await data(true)).subarray(0, 2));
  await page.getByText('Remove from profile').first().click();
  await verify(hero, false);
  await goBack();
  await verify('article:has(#candidate-' + id + ')', false);
  await page.getByText('Media API activity', { exact: true }).click();
  await page.getByRole('rowheader', { name: 'Admin media' }).waitFor();
  console.log(
    'Admin authentication, upload, list/detail, removal, privacy, range and monitor passed'
  );
  assert.equal((await send('/v1/marketplace/providers')).data.length, 0);
  // Independent public uploads are intentional. A private candidate is never auto-published.
  const upload = async (video) => {
    const bytes = await data(video);
    const post = (path, body) =>
      send(path, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const session = await post('/admin/media/upload-url', {
      kind: video ? 'video' : 'image',
      accessLevel: 'public',
      filename: video ? 'clip.mp4' : 'photo.png',
      contentType: video ? 'video/mp4' : 'image/png',
      byteSize: bytes.length,
      ...(video ? { durationMs: 1000, width: 120, height: 120 } : {}),
    });
    assert.equal(new URL(session.uploadUrl).origin, api);
    const put = await fetch(session.uploadUrl, {
      method: 'PUT',
      headers: { ...auth, ...session.headers },
      body: bytes,
    });
    assert.ok(put.ok);
    return (await post('/admin/media/' + session.mediaId + '/complete', {})).asset.id;
  };
  const cover = await upload(false),
    intro = await upload(true);
  const profile = {
    common: {
      profile: { coverMediaIds: [cover], introVideoMediaId: intro },
      location: { city: 'Pondicherry', area: 'White Town', pincode: '605001' },
      services: { atLocation: true },
    },
  };
  await sql`INSERT INTO mobile_users(id,display_name,phone) VALUES (${user},'Test owner',${
    '9' + Date.now().toString().slice(-9)
  })`;
  await sql`INSERT INTO provider_applications(id,mobile_user_id,status,business_type,publication_visibility) VALUES(${app},${user},'approved','SERVICE_PROVIDER','public')`;
  await sql`INSERT INTO providers(id,mobile_user_id,name,status,source_application_id,business_type,public_profile) VALUES(${provider},${user},'Public fixture','active',${app},'SERVICE_PROVIDER',${sql.json(
    profile
  )})`;
  await sql`INSERT INTO provider_service_offerings(provider_id,category_id) VALUES(${provider},'health.doctors')`;
  const publicFlow = async (hasVideo) => {
    const list = await send('/v1/marketplace/providers/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categoryId: 'health.doctors' }),
    });
    const card = list.data.find((item) => item.id === provider);
    assert.ok(card, 'published provider missing in search');
    const detail = (await send('/v1/business-profiles/' + provider)).business;
    const universal = (await send('/v1/marketplace/providers/' + provider)).provider;
    for (const row of [card, universal, detail]) {
      assert.equal(row.coverUrl, card.coverUrl);
      assert.equal(row.introVideoUrl, card.introVideoUrl);
      assert.equal(Boolean(row.introVideoUrl), hasVideo);
      assert.ok(row.coverUrl);
    }
    for (const video of hasVideo ? [false, true] : [false]) {
      const url = video ? card.introVideoUrl : card.coverUrl;
      assert.equal(new URL(url).origin, api);
      const res = await fetch(url, { headers: { Range: 'bytes=0-15' } });
      assert.equal(res.status, 206);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), (await data(video)).subarray(0, 16));
    }
  };
  await publicFlow(true);
  await sql`UPDATE media_assets SET archived_at=now() WHERE id=${intro}`;
  await publicFlow(false);
  await sql`UPDATE media_assets SET archived_at=NULL WHERE id=${intro}`;
  const fallback = await send('/v1/marketplace/providers/' + provider + '/google-photo');
  assert.equal(fallback.photoUri, simulate ? 'https://photos.example.invalid/place.png' : null);
  if (simulate) {
    const again = await send('/v1/marketplace/providers/' + provider + '/google-photo');
    assert.equal(again.authorAttributions[0].displayName, 'Fixture photographer');
  }
  const metrics = await send('/admin/provider-discovery/media-metrics', { headers: auth });
  assert.ok(metrics.operations.some((r) => r.name === 'Admin media' && r.requests >= 4));
  assert.ok(metrics.operations.some((r) => r.name === 'Public media files' && r.bytes >= 48));
  assert.ok(!JSON.stringify(metrics).includes(provider));
  if (simulate) {
    assert.equal(metrics.operations.find((row) => row.name === 'Google search').requests, 2);
    assert.equal(metrics.operations.find((row) => row.name === 'Google details').requests, 1);
    assert.equal(metrics.operations.find((row) => row.name === 'Google photo').requests, 3);
    console.log('Simulated Places fallback, attribution and ID reuse passed');
  }
  console.log(
    'Both public detail APIs, search, media delivery, archived video fallback and metrics passed',
    provider
  );
} finally {
  await browser?.close();
  await sql.end();
  await rm(dir, { recursive: true, force: true });
}
