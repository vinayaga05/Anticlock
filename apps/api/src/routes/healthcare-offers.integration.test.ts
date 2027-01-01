import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { HealthcareOffer, HealthcareOfferSearch } from '@anticlock/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth.js';

const url = process.env.HEALTHCARE_OFFERS_TEST_DATABASE_URL;
describe('Healthcare offer eligibility and publication', { skip: !url }, () => {
  let app: Hono<AppEnv>;
  let sql: typeof import('../db/client.js').sql;
  let admin: string;
  let owner: string;
  let viewer: string;
  let token: string;
  const providers: string[] = [];
  const coverage = { district: 'Chennai', locality: 'CIT Colony' };
  const start = new Date(Date.now() - 60_000).toISOString();
  const end = new Date(Date.now() + 60_000 * 60).toISOString();

  before(async () => {
    const db = new URL(url!);
    assert.ok(['127.0.0.1', 'localhost'].includes(db.hostname) && db.pathname === '/healthcare_offers_test',
      'Use a migrated, disposable healthcare_offers_test database');
    process.env.DATABASE_URL = url;
    sql = (await import('../db/client.js')).sql;
    const { signToken } = await import('../lib/auth.js');
    const { createServiceDirectoryRoutes } = await import('./service-directory.js');
    app = new Hono<AppEnv>()
      .route('/public', createServiceDirectoryRoutes())
      .route('/admin', createServiceDirectoryRoutes(undefined, true));

    admin = randomUUID();
    owner = randomUUID();
    viewer = randomUUID();
    const email = `offer-qa-${admin}@example.test`;
    await sql`INSERT INTO users (id,email,name,password_hash) VALUES (${admin},${email},'Offer QA','unused')`;
    await sql`INSERT INTO roles (id,name) VALUES ('ops','Operations') ON CONFLICT DO NOTHING`;
    await sql`INSERT INTO user_roles (user_id,role_id) VALUES (${admin},'ops')`;
    await sql`INSERT INTO mobile_users (id,phone,display_name) VALUES
      (${owner},${owner},'Offer owner QA'), (${viewer},${viewer},'Offer viewer QA')`;
    await sql`INSERT INTO service_trees (id,slug,name) VALUES ('health','health','Health') ON CONFLICT DO NOTHING`;
    await sql`INSERT INTO service_categories (id,tree_id,name,parent_id) VALUES
      ('health.doctors','health','Doctors',NULL), ('health.hospitals','health','Hospitals','health.doctors')
      ON CONFLICT (id) DO UPDATE SET status = 'published'`;
    token = await signToken({ kind: 'admin', sub: admin, name: 'Offer QA', email, roles: [], permissions: [] });
  });

  after(async () => {
    if (!sql) return;
    if (providers.length) await sql`DELETE FROM providers WHERE id IN ${sql(providers)}`;
    if (owner) await sql`DELETE FROM mobile_users WHERE id = ${owner}`;
    if (viewer) await sql`DELETE FROM mobile_users WHERE id = ${viewer}`;
    if (admin) {
      await sql`DELETE FROM audit_logs WHERE actor_id = ${admin}`;
      await sql`DELETE FROM users WHERE id = ${admin}`;
    }
    await sql.end();
  });

  async function offering(category: string, location = coverage.locality, isPrivate = false) {
    const provider = randomUUID();
    const application = randomUUID();
    const id = randomUUID();
    providers.push(provider);
    await sql`INSERT INTO provider_applications (id,mobile_user_id,provider_kind,status,business_type)
      VALUES (${application},${owner},'clinic','approved','SERVICE_PROVIDER')`;
    const profile = { common: { location: { city: 'Chennai', area: location, latitude: 13.04, longitude: 80.25 } } };
    await sql`INSERT INTO providers (id,mobile_user_id,provider_kind,name,public_profile,source_application_id,
      listing_review_status,business_type,is_private)
      VALUES (${provider},${owner},'clinic',${'Clinic ' + provider},${JSON.stringify(profile)}::jsonb,${application},
        'approved','SERVICE_PROVIDER',${isPrivate})`;
    await sql`INSERT INTO provider_service_offerings (id,provider_id,category_id) VALUES (${id},${provider},${category})`;
    return id;
  }

  function request(path: string, body: unknown, session?: string) {
    return app.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: 'Bearer ' + session } : {}) },
      body: JSON.stringify(body),
    });
  }

  async function search(filters: HealthcareOfferSearch) {
    const response = await request('/public/offers/search', filters);
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    return (await response.json() as { offers: HealthcareOffer[] }).offers.map(offer => offer.id);
  }

  it('publishes only eligible services and filters public results by time, location, type and search', async () => {
    const doctor = await offering('health.doctors');
    const hospital = await offering('health.hospitals');
    const elsewhere = await offering('health.hospitals', 'Adyar');
    const hidden = await offering('health.doctors', coverage.locality, true);
    const payload = (offeringId: string, title: string) =>
      ({ offeringId, title, terms: 'Confirm the offer terms with the clinic.', badge: 'First visit', startsAt: start, endsAt: end });
    const publish = async (input: ReturnType<typeof payload>) => {
      const response = await request('/admin/offers', input, token);
      assert.equal(response.status, 201, await response.clone().text());
      return (await response.json() as { id: string }).id;
    };
    assert.equal((await request('/admin/offers', payload(doctor, 'Online appointment'))).status, 401);
    assert.equal((await request('/admin/offers', payload(hidden, 'Private offer'), token)).status, 422);
    const doctorOffer = await publish(payload(doctor, 'Online appointment'));
    const hospitalOffer = await publish(payload(hospital, 'General consultation'));
    await publish(payload(elsewhere, 'Adyar visit'));
    await publish({ ...payload(hospital, 'Expired offer'),
      startsAt: new Date(Date.now() - 120_000).toISOString(), endsAt: start });
    assert.equal((await request('/admin/offers', payload(doctor, 'Online appointment'), token)).status, 409);

    assert.deepEqual((await search(coverage)).sort(), [doctorOffer, hospitalOffer].sort());
    assert.deepEqual(await search({ ...coverage, scope: 'doctors' }), [doctorOffer]);
    assert.deepEqual(await search({ ...coverage, scope: 'hospitals', search: 'general' }), [hospitalOffer]);
    assert.equal((await search({ latitude: 13.04, longitude: 80.25, radiusKm: 2 })).length, 3);
    assert.equal((await request('/public/offers/search', { latitude: 13 })).status, 400);

    const { findHealthcareOffers } = await import('../directory/healthcareOffers.js');
    const { query } = await import('../discovery/coverage.js');
    await sql`INSERT INTO mobile_user_blocks (blocker_mobile_user_id, blocked_mobile_user_id) VALUES (${viewer}, ${owner})`;
    assert.deepEqual(await findHealthcareOffers(query, { ...coverage, sort: 'rating' }, viewer), []);

    const disable = () => app.request('/admin/offers/' + doctorOffer + '/disable', {
      method: 'PUT', headers: { Authorization: 'Bearer ' + token },
    });
    assert.equal((await disable()).status, 200);
    assert.equal((await disable()).status, 200);
    assert.deepEqual(await search({ ...coverage, scope: 'doctors' }), []);
    const [audit] = await sql`SELECT count(*)::int AS count FROM audit_logs
      WHERE entity_id = ${doctorOffer} AND action = 'healthcare_offer.disable'`;
    assert.equal(audit.count, 1);
  });
});
