import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import test from 'node:test';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;

test(
  'contact verification binds a fresh YouTube channel proof to the exact customer, business and author',
  {
    skip: !database,
    timeout: 25_000,
  },
  async (t) => {
    Object.assign(process.env, {
      DATABASE_URL: database,
      MEDIA_STORAGE: 'local',
      SOCIAL_STUDIO_ENABLED: 'true',
      SOCIAL_STUDIO_INBOX_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_INBOX_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_COMMENT_SCOPE: 'true',
      SOCIAL_STUDIO_YOUTUBE_UPLOAD_SCOPE: 'false',
      SOCIAL_STUDIO_YOUTUBE_CONTACT_ENABLED: 'true',
      SOCIAL_STUDIO_TOKEN_KEY: randomBytes(32).toString('hex'),
      SOCIAL_STUDIO_WEB_ORIGIN: 'https://fixture.example',
      SOCIAL_STUDIO_GOOGLE_CLIENT_ID: 'business-client-fixture',
      SOCIAL_STUDIO_GOOGLE_CLIENT_SECRET: 'business-secret-fixture',
      SOCIAL_STUDIO_CONTACT_GOOGLE_CLIENT_ID: 'verification-client-fixture',
      SOCIAL_STUDIO_CONTACT_GOOGLE_CLIENT_SECRET: 'verification-secret-fixture',
    });
    const { sql } = await import('../../db/client.js');
    const { signToken } = await import('../../lib/auth.js');
    const { oauthConfig } = await import('../oauth/config.js');
    const { applyComments } = await import('../inbox/store.js');
    const { identityRoutes } = await import('./identity-routes.js');
    const { cleanContactIdentity, createContactLink, findPrivateConsent, matchesPrivateAuthor } =
      await import('./identity.js');
    const customers = { seller: randomUUID(), customer: randomUUID(), outsider: randomUUID() };
    const projects = [randomUUID(), randomUUID()];
    const tokens = new Map<string, string>();
    const author = 'UC' + 'a'.repeat(22);
    const otherChannel = 'UC' + 'b'.repeat(22);
    const app = new Hono().route('/v1/social-contact', identityRoutes);
    t.after(async () => {
      await sql`DELETE FROM providers WHERE id IN ${sql(projects)}`;
      await sql`DELETE FROM mobile_users WHERE id IN ${sql(Object.values(customers))}`;
      await sql.end();
    });
    for (const [role, user] of Object.entries(customers)) {
      const session = randomUUID();
      await sql`INSERT INTO mobile_users (id,phone,display_name) VALUES (${user},${user},${
        'Contact ' + role
      })`;
      await sql`INSERT INTO mobile_auth_sessions (id,user_id,expires_at) VALUES (${session},${user},now()+interval '1 hour')`;
      tokens.set(
        user,
        await signToken({ sub: user, sid: session, kind: 'mobile', email: '', name: '', roles: [] }),
      );
    }

    const comments: string[] = [];
    for (const business of projects) {
      const [connection, draft, revision, post] = Array.from({ length: 4 }, () => randomUUID());
      const account = 'UC' + randomUUID().replaceAll('-', '').slice(0, 22);
      const video = randomUUID().replaceAll('-', '').slice(0, 11);
      const content = { title: 'A public video', text: '', plans: [{ platform: 'youtube' }] };
      const google = oauthConfig('youtube')!;
      await sql`INSERT INTO providers(id,mobile_user_id,name) VALUES (${business},${customers.seller},'Fixture business')`;
      await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role) VALUES (${business},${customers.seller},'owner')`;
      await sql`INSERT INTO social_studio_connections (id,business_id,provider,external_id,name,scopes,tasks,grant_fingerprint,credentials,config_id,connected_by)
      VALUES (${connection},${business},'youtube',${account},'Publisher channel',${
        google.scopes
      },${[]},'fixture','never-read',${google.binding},${customers.seller})`;
      await sql`INSERT INTO social_studio_drafts (business_id,id,version,content) VALUES (
      ${business},${draft},1,${JSON.stringify(content)}::jsonb)`;
      await sql`INSERT INTO social_studio_revisions (business_id,id,draft_id,version,snapshot,request_hash,zone,schedule_consent,youtube_consent)
      VALUES (${business},${revision},${draft},1,${JSON.stringify({
        content,
      })}::jsonb,'fixture','UTC',false,false)`;
      await sql`INSERT INTO social_studio_targets (
      id,business_id,revision_id,draft_id,version,connection_id,provider,external_id,account_name,state,next_at,remote_id,native_url
    ) VALUES (${post},${business},${revision},${draft},1,${connection},'youtube',${account},'Publisher channel',
      'published',now(),${video},${'https://www.youtube.com/watch?v=' + video})`;
      await sql`INSERT INTO social_inbox_posts (id,business_id,connection_id,provider,account_id,external_id,sync_status,last_synced_at)
      VALUES (${post},${business},${connection},'youtube',${account},${video},'ready',now())`;
      const now = new Date().toISOString();
      await sql.begin((tx) =>
        applyComments(
          tx,
          {
            id: post,
            business_id: business,
            connection_id: connection,
            provider: 'youtube',
            account_id: account,
            external_id: video,
            cursor: null,
            last_synced_at: now,
            lease: null,
          },
          [
            {
              id: 'author-message',
              parentId: null,
              authorId: author,
              authorName: 'Comment author',
              text: 'Comment from an authenticated channel',
              publishedAt: now,
              updatedAt: now,
            },
          ],
          { observedAt: now },
        ),
      );
      const [row] = await sql`SELECT id,author_fingerprint FROM social_inbox_comments WHERE post_id=${post}`;
      assert.notEqual(row.author_fingerprint, author);
      assert.match(row.author_fingerprint, /^[A-Za-z0-9_-]{43}$/);
      comments.push(row.id);
    }
    const [business, anotherBusiness] = projects;
    const [commentId, anotherComment] = comments;
    await assert.rejects(createContactLink(business, commentId, customers.outsider));
    await assert.rejects(createContactLink(anotherBusiness, commentId, customers.seller));
    const invitation = await createContactLink(business, commentId, customers.seller);
    assert.equal(invitation.verification, 'youtube');
    const token = new URLSearchParams(new URL(invitation.url).hash.slice(1)).get('invite')!;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);

    async function request(path: string, user?: string, body?: Record<string, unknown>) {
      return app.request('/v1/social-contact/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(user ? { Authorization: 'Bearer ' + tokens.get(user) } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    }

    const customer = customers.customer;
    const preview = await request('preview', undefined, { token });
    assert.equal(preview.status, 200, await preview.clone().text());
    assert.deepEqual(await preview.json(), {
      businessName: 'Fixture business',
      provider: 'youtube',
      verifyYouTube: true,
      openKnockUrl: 'anticlock://business/' + business,
    });
    assert.equal((await request('authorize', undefined, { token })).status, 401);
    assert.equal((await request('consent', customer, { token, optedIn: true })).status, 403);
    assert.equal(await findPrivateConsent(business, commentId), null);

    let expectedChallenge = '';
    let selectedChannel = otherChannel;
    let providerCalls = 0;
    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input);
      providerCalls++;
      if (url.hostname === 'oauth2.googleapis.com') {
        assert.equal(url.pathname, '/token');
        const body = init?.body as URLSearchParams;
        assert.equal(init?.method, 'POST');
        assert.equal(body.get('client_id'), 'verification-client-fixture');
        const verifier = body.get('code_verifier')!;
        assert.equal(createHash('sha256').update(verifier).digest('base64url'), expectedChallenge);
        return Response.json({ access_token: 'never-store-contact-provider-token' });
      }
      assert.equal(url.hostname, 'youtube.googleapis.com');
      assert.equal(url.pathname, '/youtube/v3/channels');
      assert.equal(url.searchParams.get('mine'), 'true');
      assert.equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer never-store-contact-provider-token',
      );
      return Response.json({ items: [{ id: selectedChannel }] });
    });

    async function begin() {
      const response = await request('authorize', customer, { token });
      assert.equal(response.status, 200, await response.clone().text());
      const url = new URL((await response.json()).authorizeUrl);
      assert.equal(url.hostname, 'accounts.google.com');
      assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/youtube.readonly');
      assert.equal(url.searchParams.get('access_type'), 'online');
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      expectedChallenge = url.searchParams.get('code_challenge')!;
      return { state: url.searchParams.get('state'), code: 'fixture-code' };
    }
    const wrong = await begin();
    assert.equal((await request('complete', customers.outsider, wrong)).status, 409);
    assert.equal(providerCalls, 0);
    assert.equal((await request('complete', customer, wrong)).status, 403);
    assert.equal((await request('complete', customer, wrong)).status, 409);
    selectedChannel = author;
    const complete = await request('complete', customer, await begin());
    assert.equal(complete.status, 200, await complete.clone().text());
    assert.deepEqual(await complete.json(), { verified: true });
    const [proof] = await sql`SELECT * FROM social_reply_contact_proofs WHERE customer_id=${customer}`;
    assert.equal(JSON.stringify(proof).includes('never-store-contact-provider-token'), false);
    assert.equal(await findPrivateConsent(business, commentId), null);
    assert.equal((await request('consent', customer, { token, optedIn: false })).status, 400);
    const granted = await request('consent', customer, { token, optedIn: true });
    assert.equal(granted.status, 200, await granted.clone().text());
    const { id: consentId } = await granted.json();
    assert.equal((await request('consent', customer, { token, optedIn: true })).status, 403);
    assert.equal(await findPrivateConsent(anotherBusiness, anotherComment), null);
    assert.equal(await matchesPrivateAuthor(business, commentId, author), true);
    assert.equal(await matchesPrivateAuthor(business, commentId, otherChannel), false);
    assert.deepEqual(await sql.begin((tx) => findPrivateConsent(business, commentId, tx)), {
      consentId,
      customerId: customer,
      displayName: 'Contact customer',
    });
    await request('revoke', customers.outsider, { consentId });
    assert.equal((await findPrivateConsent(business, commentId))?.consentId, consentId);
    await request('revoke', customer, { consentId });
    assert.equal(await findPrivateConsent(business, commentId), null);
    const repeat = await request('complete', customer, await begin());
    assert.equal(repeat.status, 200, await repeat.clone().text());
    await request('consent', customer, { token, optedIn: true });
    await sql`UPDATE social_reply_contact_consents SET expires_at=now()-interval '1 minute' WHERE customer_id=${customer}`;
    assert.equal(await findPrivateConsent(business, commentId), null);
    await cleanContactIdentity();
    const [retained] = await sql`SELECT 1 FROM social_reply_contact_consents WHERE customer_id=${customer}`;
    assert.equal(retained, undefined);
  },
);
