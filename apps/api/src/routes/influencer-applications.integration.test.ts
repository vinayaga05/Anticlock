import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth.js';

const database = process.env.TEST_DATABASE_URL;
if (database) {
  process.env.DATABASE_URL = database;
  process.env.INFLUENCER_IDENTITY_ENCRYPTION_KEY = randomBytes(32).toString('base64');
}

const mobileBase = '/v1/influencers';
const adminBase = '/admin/influencers/applications';
const applicant = randomUUID();
const expiredApplicant = randomUUID();
const reviewer = randomUUID();
const readOnly = randomUUID();
const publicUsername = `test_${applicant.slice(0, 8)}`;
const fixtureImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');

describe('Influencer application and private evidence (PostgreSQL)', { skip: !database }, () => {
  let app: Hono<AppEnv>;
  let sql: typeof import('../db/client.js').sql;
  let expireEvidence: typeof import('../influencers/InfluencerApplicationService.js').expireInfluencerApplicationEvidence;
  const session = new Map<string, string>();

  function request(actor: string | undefined, path: string, method = 'GET', body?: FormData | object) {
    const headers = new Headers();
    if (actor) headers.set('Authorization', `Bearer ${session.get(actor)}`);
    if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');
    return app.request(path, {
      method, headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    });
  }

  function form(documentType = 'passport') {
    const data = new FormData();
    data.set('documentType', documentType);
    data.set('consent', 'true');
    data.set('evidence', new Blob([new Uint8Array(fixtureImage)], { type: 'image/png' }), 'private.png');
    return data;
  }

  before(async () => {
    const { influencerAdminRoutes, influencerMobileRoutes, influencerPublicRoutes } = await import('./influencers.js');
    ({ sql } = await import('../db/client.js'));
    ({ expireInfluencerApplicationEvidence: expireEvidence } = await import('../influencers/InfluencerApplicationService.js'));
    const { signToken } = await import('../lib/auth.js');
    app = new Hono<AppEnv>().route('/admin/influencers', influencerAdminRoutes)
      .route(mobileBase, influencerMobileRoutes).route(mobileBase, influencerPublicRoutes);

    await sql`INSERT INTO roles (id, name) VALUES ('super_admin', 'Super administrator'), ('support', 'Support') ON CONFLICT DO NOTHING`;
    for (const [id, role] of [[reviewer, 'super_admin'], [readOnly, 'support']] as const) {
      await sql`INSERT INTO users (id, email, name, password_hash) VALUES (${id}, ${`${id}@example.test`}, 'Reviewer fixture', 'fixture')`;
      await sql`INSERT INTO user_roles (user_id, role_id) VALUES (${id}, ${role})`;
      // Deliberately sign stale role claims. The evidence routes must use live roles.
      session.set(id, await signToken({ kind: 'admin', sub: id, name: 'Review test', email: '', roles: ['super_admin'] }));
    }
    for (const id of [applicant, expiredApplicant]) {
      await sql`INSERT INTO mobile_users (id, phone, display_name, location)
        VALUES (${id}, ${`test-${id}`}, 'Public test account', 'Nagercoil, Tamil Nadu')`;
      session.set(id, await signToken({ kind: 'mobile', sub: id, name: 'Applicant test', email: '', roles: [], permissions: [] }));
    }
    await sql`INSERT INTO influencer_profiles (mobile_user_id, username, display_name, bio, categories)
      VALUES (${applicant}, ${publicUsername}, 'Public profile', 'Review fixture', '[]')`;
  });

  after(async () => {
    if (!sql) return;
    await sql`DELETE FROM notifications WHERE mobile_user_id IN (${applicant}, ${expiredApplicant})`;
    await sql`DELETE FROM influencer_profiles WHERE mobile_user_id = ${applicant}`;
    await sql`DELETE FROM mobile_users WHERE id IN (${applicant}, ${expiredApplicant})`;
    await sql`DELETE FROM users WHERE id IN (${reviewer}, ${readOnly})`;
    await sql.end();
  });

  it('gates legacy profiles until approval and restricts, audits and purges reviewed evidence', async () => {
    assert.equal((await request(applicant, `${mobileBase}/collaborations`)).status, 403);
    const initial = await request(applicant, `${mobileBase}/application`);
    assert.equal(initial.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(await initial.json(), { application: null, evidenceUploadAvailable: true });
    assert.equal((await request(applicant, `${mobileBase}/application`, 'POST', form('aadhaar'))).status, 400);
    const submitted = await request(applicant, `${mobileBase}/application`, 'POST', form());
    assert.equal(submitted.status, 201);
    const { application } = await submitted.json() as any;
    assert.equal(application.status, 'pending');
    assert.equal(application.version, 1);
    assert.equal(application.legalName, 'Public test account');
    assert.equal(application.phone, `test-${applicant}`);
    assert.equal(application.email, null);
    assert.equal(application.location, 'Nagercoil, Tamil Nadu');
    const [stored] = await sql`SELECT ciphertext FROM influencer_application_evidence WHERE application_id = ${application.id}`;
    assert.equal(stored.ciphertext.includes(fixtureImage.toString('base64url')), false);
    const path = `${adminBase}/${application.id}`;
    const evidence = (actor: string, version: number) => request(actor, `${path}/evidence?version=${version}`);
    const review = (decision: string, version: number) => request(reviewer, path, 'PATCH', {
      decision, version, reason: 'Fixture review decision',
    });
    assert.equal((await evidence(readOnly, 1)).status, 403);
    assert.equal((await evidence(applicant, 1)).status, 403);
    assert.equal((await review('request_changes', 1)).status, 200);
    assert.equal((await evidence(reviewer, 1)).status, 410);
    const edited = form('driving_licence');
    edited.set('location', '  Chennai  ');
    const resubmitted = await request(applicant, `${mobileBase}/application`, 'POST', edited);
    assert.equal(resubmitted.status, 201);
    assert.equal(((await resubmitted.json()) as any).application.location, 'Chennai');
    const [updatedAccount] = await sql`SELECT location FROM mobile_users WHERE id = ${applicant}`;
    assert.equal(updatedAccount.location, 'Chennai');
    const refreshed = await request(applicant, `${mobileBase}/application`);
    assert.equal(((await refreshed.json()) as any).application.location, 'Chennai');
    assert.equal((await review('approve', 2)).status, 200);
    assert.equal((await request(applicant, `${mobileBase}/collaborations`)).status, 200);
    assert.equal((await evidence(reviewer, 2)).status, 410);
    assert.equal((await sql`SELECT 1 FROM influencer_application_evidence WHERE application_id = ${application.id}`).length, 0);
    const history = await (await request(reviewer, `${path}/history`)).json() as any;
    assert.ok(history.history.some((entry: any) => entry.event === 'approve' && entry.actorId === reviewer && entry.version === 2));
    const publicProfile = await request(undefined, `${mobileBase}/profiles/${publicUsername}`);
    assert.equal(publicProfile.status, 200);
    const publicBody = await publicProfile.text();
    for (const privateValue of ['Public test account', `test-${applicant}`, 'driving_licence']) {
      assert.equal(publicBody.includes(privateValue), false);
    }
    assert.equal((await review('suspend', 2)).status, 200);
    assert.equal((await request(applicant, `${mobileBase}/collaborations`)).status, 403);
    assert.equal((await request(applicant, `${mobileBase}/me`)).status, 200);
    const notices = await sql`SELECT title, body, data FROM notifications WHERE mobile_user_id = ${applicant}`;
    assert.equal(notices.length, 3);
    assert.ok(notices.every(notice => JSON.stringify(notice.data) === '{"feature":"influencer-application"}'
      && !`${notice.title} ${notice.body}`.includes('Private Applicant')));
  });

  it('blocks expired evidence reads and moves the applicant to changes requested during cleanup', async () => {
    const submitted = await request(expiredApplicant, `${mobileBase}/application`, 'POST', form());
    assert.equal(submitted.status, 201);
    const { application } = await submitted.json() as any;
    await sql`UPDATE influencer_application_evidence SET expires_at = now() - interval '1 minute'
      WHERE application_id = ${application.id}`;
    assert.equal((await request(reviewer, `${adminBase}/${application.id}/evidence?version=1`)).status, 410);
    await expireEvidence();
    assert.equal((await sql`SELECT 1 FROM influencer_application_evidence WHERE application_id = ${application.id}`).length, 0);
    const status = await (await request(expiredApplicant, `${mobileBase}/application`)).json() as any;
    assert.equal(status.application.status, 'changes_requested');
  });
});
