import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { before, after, describe, it } from 'node:test';

const url = process.env.DOCTOR_DIRECTORY_TEST_DATABASE_URL;
describe('Admin doctors use the mobile directory records', { skip: !url }, () => {
  let app: any, client: any;
  const tokens: Record<string, string> = {};
  const ids = Array.from({ length: 5 }, () => randomUUID());
  const adminId = randomUUID(), deniedId = randomUUID();
  before(async () => {
    if (!url || !/doctors_admin_test(?:\?|$)/.test(url) || !/localhost|127\.0\.0\.1/.test(url)) {
      throw new Error('Use an isolated local doctors_admin_test database.');
    }
    process.env.DATABASE_URL = url;
    const { Hono } = await import('hono');
    const { adminDoctorRoutes } = await import('./admin-doctors.js');
    const { signToken } = await import('../lib/auth.js');
    client = (await import('../db/client.js')).sql;
    await client.unsafe(await readFile(new URL('../db/migrations/local-directory.sql', import.meta.url), 'utf8'));
    await client.unsafe(`CREATE TABLE IF NOT EXISTS users(id uuid PRIMARY KEY, email text, name text, is_active boolean);
      CREATE TABLE IF NOT EXISTS user_roles(user_id uuid, role_id text);`);
    await client`INSERT INTO users VALUES (${adminId},'reader@example.test','Doctor reader',true),(${deniedId},'denied@example.test','Denied reader',true)`;
    await client`INSERT INTO user_roles VALUES (${adminId}, 'ops')`;
    for (const [name, sub, kind] of [['admin',adminId,'admin'],['denied',deniedId,'admin'],['mobile',randomUUID(),'mobile']] as const) {
      tokens[name] = await signToken({ sub, name:'QA',email:'qa@example.test',roles:[], permissions:['provider.read'], kind });
    }
    for (let index = 0; index < 5; index++) {
      await client`INSERT INTO local_directory_listings(id,external_key,kind,name,category,subcategory,district,
        registration_number,registration_council,ward,ward_code,address,latitude,longitude,source_url,source_name,
        source_links,license,publishable,location_evidence,email,phone)
        VALUES (${ids[index]},${'qa-' + ids[index]},
        ${index === 4 ? 'business' : 'practice'}, ${'Example doctor ' + index}, 'Doctors','TNMC 165584 · MBBS',
        ${index === 1 ? 'Madurai' : 'Chennai'},${index === 0 ? '165584' : null},'TNMC',
        ${index === 0 ? '138' : null},${index === 0 ? '2003' : null},${index === 0 ? 'ESIC hospital address' : null},
        ${index === 0 ? 13.034 : null},${index === 0 ? 80.206 : null},'https://example.test/roster','QA source',
        ARRAY['https://example.test/evidence','javascript:alert(1)'],'QA evidence',${index !== 3},'Published affiliation',
        'office@example.test','044 12345678')`;
    }
    app = new Hono().route('/admin/doctors', adminDoctorRoutes);
  });
  after(async () => {
    if (!client) return;
    await client`DELETE FROM local_directory_listings WHERE id IN ${client(ids)}`;
    await client`DELETE FROM user_roles WHERE user_id IN ${client([adminId,deniedId])}`;
    await client`DELETE FROM users WHERE id IN ${client([adminId,deniedId])}`;
    await client.end();
  });
  async function get(path = '', token = tokens.admin) {
    const res = await app.request('/admin/doctors' + path, { headers:token ? {Authorization:'Bearer '+token}:{} });
    return { status:res.status, headers:res.headers, body:await res.json() };
  }
  it('requires an active admin with a live provider.read permission on every endpoint', async () => {
    for (const path of ['', '/options', '/'+ids[0]]) {
      assert.equal((await get(path,'')).status,401);
      assert.equal((await get(path,tokens.denied)).status,403);
      assert.equal((await get(path,tokens.mobile)).status,403);
      assert.equal((await get(path)).status,200);
    }
  });
  it('includes published and withheld practices but excludes businesses', async () => {
    const result = await get();
    assert.equal(result.headers.get('Cache-Control'),'private, no-store');
    assert.equal(result.body.total,4);
    assert.equal(result.body.data.length,4);
    assert.equal(result.body.data.find((r: any)=>r.id===ids[3]).publishable,false);
    assert.equal((await get('?visibility=published')).body.total,3);
    assert.equal((await get('?visibility=withheld')).body.total,1);
  });
  it('applies combined name, district and ward number or LGD filters against SQL', async () => {
    for (const ward of ['138','2003']) {
      const result = await get('?q=Dr.%20Example&district=chennai&ward='+ward);
      assert.deepEqual(result.body.data.map((r:any)=>r.id),[ids[0]]);
    }
    assert.equal((await get('?q=165584&district=Chennai&ward=2003')).body.data[0].registrationNumber,'165584');
    assert.equal((await get('?ward=2003&district=Madurai')).body.total,0);
    assert.equal((await get('?q=%27%3B%20DROP%20TABLE%20users')).body.total,0);
    assert.equal((await get('?q=%25%25%25')).body.total,0);
  });
  it('returns stable pages, filtered counts and empty pages without losing total', async () => {
    const first = await get('?limit=2');
    const second = await get('?limit=2&offset=2');
    assert.equal(first.body.nextOffset,2);
    assert.equal(second.body.nextOffset,null);
    assert.equal(new Set([...first.body.data,...second.body.data].map((r:any)=>r.id)).size,4);
    const beyond = await get('?offset=10');
    assert.equal(beyond.body.total,4);
    assert.deepEqual(beyond.body.data,[]);
  });
  it('filters location, source, missing coordinates and reports database-derived options', async () => {
    assert.equal((await get('?location=located')).body.total,1);
    assert.equal((await get('?location=unlocated')).body.total,3);
    assert.equal((await get('?location=ward-coded')).body.total,1);
    assert.equal((await get('?source=Absent')).body.total,0);
    const options = (await get('/options')).body;
    assert.deepEqual(options.counts,{total:4,published:3,located:1,wardCoded:1});
    assert.deepEqual(options.districts,['Chennai','Madurai']);
    assert.deepEqual(options.sources,['QA source']);
  });
  it('returns complete stored provenance and null fields using the same record ID', async () => {
    const detail = (await get('/'+ids[0])).body;
    assert.equal(detail.id,ids[0]); assert.equal(detail.locationEvidence,'Published affiliation');
    assert.equal(detail.address,'ESIC hospital address'); assert.equal(detail.wardCode,'2003');
    assert.equal(detail.sourceLinks.length,2); assert.equal(detail.email,'office@example.test');
    assert.equal(detail.phone,'044 12345678');
    assert.equal((await get('/'+ids[2])).body.address,null);
    assert.equal((await get('/'+ids[4])).status,404);
    assert.equal((await get('/'+randomUUID())).status,404);
  });
  it('rejects malformed filters and exposes no write operation', async () => {
    for (const q of ['limit=0','offset=-1','location=unknown','visibility=verified','q='+('a'.repeat(151))]) {
      assert.equal((await get('?'+q)).status,400,q);
    }
    assert.equal((await get('/invalid')).status,400);
    const write = await app.request('/admin/doctors/'+ids[0],{method:'PATCH',headers:{Authorization:'Bearer '+tokens.admin}});
    assert.equal(write.status,404);
  });
});
