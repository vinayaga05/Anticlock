import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { collaborationOutcome, profileScore } from '../influencers/profileScore.js';

const testDatabase = process.env.TEST_DATABASE_URL;
if (testDatabase) {
  process.env.DATABASE_URL = testDatabase;
  process.env.MEDIA_STORAGE = 'local';
  process.env.API_PUBLIC_URL = 'http://localhost:4000';
  process.env.REDIS_URL = '';
}

it('scores at least three rated outcomes across two sellers and excludes seller fault and unresolved disputes', () => {
  const endsAt = new Date('2026-01-07T00:00:00Z');
  const now = new Date('2026-01-08T00:00:00Z');
  const publishedAt = new Date('2026-01-01T00:00:00Z');
  const input = { status: 'approved', endsAt, pausedAt: null, publishedAt, removedAt: null, clipWasRemoved: false, dispute: null };
  assert.equal(collaborationOutcome(input, now), 'completed');
  assert.equal(collaborationOutcome({ ...input, removedAt: new Date('2026-01-03T00:00:00Z') }, now), 'missed');
  assert.equal(collaborationOutcome({ ...input, pausedAt: publishedAt }, now), 'seller_caused');
  assert.equal(collaborationOutcome({ ...input, dispute: { outcome: null } }, now), 'disputed');
  const sample = [
    { sellerId: 'one', outcome: 'completed' as const },
    { sellerId: 'one', outcome: 'missed' as const },
  ];
  assert.equal(profileScore(sample).status, 'new');
  assert.equal(profileScore([...sample, { sellerId: 'one', outcome: 'completed' }]).status, 'new');
  assert.deepEqual(profileScore([...sample, { sellerId: 'two', outcome: 'completed' }, { sellerId: 'three', outcome: 'disputed' }]),
    { status: 'scored', percent: 67, sampleSize: 3, sellerCount: 2, completed: 2, missed: 1 });
});

describe('Influencer campaign HTTP workflow (PostgreSQL)', { skip: !testDatabase }, () => {
  const seller = randomUUID();
  const influencer = randomUUID();
  const other = randomUUID();
  const admin = randomUUID();
  const business = randomUUID();
  const category = randomUUID();
  const product = randomUUID();
  const unlinkedProduct = randomUUID();
  const photo = randomUUID();
  const video = randomUUID();
  const inviter = randomUUID();
  const invitePhoto = randomUUID();
  const username = `fit_${influencer.slice(0, 8)}`;
  const tokens: Record<string, string> = {};
  const createdOffers: string[] = [];
  let app: any;
  let sqlClient: typeof import('../db/client.js').sql;
  let offerId: string;
  let collaborationId: string;
  let promotionId: string;
  let clipId: string;
  let reviewId: string;

  async function call(actor: string | null, method: string, route: string, body?: unknown, status = 200) {
    const response = await app.request(route, {
      method,
      headers: { ...(actor ? { authorization: `Bearer ${tokens[actor]}` } : {}), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const payload = await response.json();
    assert.equal(response.status, status, `${method} ${route}: ${JSON.stringify(payload)}`);
    return payload;
  }
  const base = '/v1/influencers';
  const adminBase = '/admin/influencers';

  before(async () => {
    const { Hono } = await import('hono');
    const { influencerPublicRoutes, influencerMobileRoutes, influencerAdminRoutes } = await import('./influencers.js');
    const { contentMobileRoutes } = await import('./content.js');
    const { moderationAdminRoutes } = await import('./moderation.js');
    const { shopAdminRoutes, shopMobileRoutes } = await import('./shop.js');
    const { checkUsername } = await import('../usernames/UsernameService.js');
    const { signToken } = await import('../lib/auth.js');
    ({ sql: sqlClient } = await import('../db/client.js'));
    app = new Hono().route(base, influencerPublicRoutes).route(base, influencerMobileRoutes)
      .route(adminBase, influencerAdminRoutes).route('/v1/content', contentMobileRoutes).route('/admin/moderation', moderationAdminRoutes)
      .route('/admin/shop', shopAdminRoutes).route('/v1/shop', shopMobileRoutes);
    app.get('/username-available', async (c: any) => c.json(await checkUsername(username, other)));
    await sqlClient`INSERT INTO mobile_users (id,phone,display_name,handle) VALUES
      (${seller}, ${seller}, 'Seller account', ${`seller_${seller.slice(0, 8)}`}),
      (${influencer}, ${influencer}, 'Separate personal identity', ${`personal_${influencer.slice(0, 8)}`}),
      (${other}, ${other}, 'Other account', null), (${inviter}, ${inviter}, 'Invitee account', null)`;
    for (const id of [influencer, inviter, other]) {
      await sqlClient`INSERT INTO influencer_applications
        (mobile_user_id, status, legal_name, email, phone, document_type, consent_version, identity_verified_at)
        VALUES (${id}, 'approved', 'Identity review fixture', 'fixture@example.test', '+919999999999', 'passport', 'test', now())`;
    }
    await sqlClient`INSERT INTO providers (id,mobile_user_id,name) VALUES (${business},${seller},'Fitness seller')`;
    await sqlClient`INSERT INTO provider_memberships (provider_id,mobile_user_id,role) VALUES (${business},${seller},'owner')`;
    await sqlClient`INSERT INTO product_categories (id,slug,name,status) VALUES (${category},${category},'Fitness','published')`;
    await sqlClient`INSERT INTO products(id,category_id,slug,name,price,inventory,status,owner_mobile_user_id,author_provider_id)
      VALUES (${product},${category},${product},'Yoga Mat',100000,4,'published',${seller},${business}),
        (${unlinkedProduct},${category},${unlinkedProduct},'Unlinked product',100000,4,'draft',null,null)`;
    for (const [asset, kind, owner] of [[photo, 'image', influencer], [video, 'video', influencer], [invitePhoto, 'image', inviter]]) {
      const ext = kind === 'image' ? 'png' : 'mp4';
      await sqlClient`INSERT INTO media_assets (id,kind,storage_provider,storage_key,bucket,mime_type,byte_size,duration_ms,access_level,processing_status,moderation_status)
        VALUES (${asset},${kind},'local',${`public/content-${owner}/${asset}/final.${ext}`},'public-media',${`${kind}/${ext}`},1000,10000,'public','ready','approved')`;
    }
    for (const actor of [seller, influencer, other, inviter, admin]) {
      tokens[actor] = await signToken({
        sub: actor, kind: actor === admin ? 'admin' : 'mobile', email: '', name: 'Test', roles: [],
        permissions: actor === admin ? ['catalog.read', 'catalog.write', 'moderation.act'] : [],
      });
    }
  });

  after(async () => {
    if (!sqlClient) return;
    try {
      if (createdOffers.length) {
        await sqlClient`DELETE FROM influencer_reviews WHERE collaboration_id IN (SELECT id FROM influencer_collaborations WHERE offer_id = ANY(${createdOffers}::uuid[]))`;
        await sqlClient`DELETE FROM influencer_disputes WHERE collaboration_id IN (SELECT id FROM influencer_collaborations WHERE offer_id = ANY(${createdOffers}::uuid[]))`;
        await sqlClient`DELETE FROM influencer_promotions WHERE collaboration_id IN (SELECT id FROM influencer_collaborations WHERE offer_id = ANY(${createdOffers}::uuid[]))`;
        await sqlClient`DELETE FROM influencer_collaborations WHERE offer_id = ANY(${createdOffers}::uuid[])`;
        await sqlClient`DELETE FROM influencer_offers WHERE id = ANY(${createdOffers}::uuid[])`;
      }
      await sqlClient`DELETE FROM audit_logs WHERE actor_id = ${admin}`;
      await sqlClient`DELETE FROM products WHERE id = ANY(${[product, unlinkedProduct]}::uuid[])`;
      await sqlClient`DELETE FROM product_categories WHERE id = ${category}`;
      await sqlClient`DELETE FROM mobile_users WHERE id = ANY(${[seller, influencer, other, inviter]}::uuid[])`;
      await sqlClient`DELETE FROM media_assets WHERE id = ANY(${[photo, video, invitePhoto]}::uuid[])`;
    } finally {
      await sqlClient.end({ timeout: 5 });
    }
  });

  it('sets up a distinct public identity and uses the same username namespace', async () => {
    assert.equal((await call(null, 'GET', `${base}/me`, undefined, 401)).error.code, 'unauthorized');
    const input = { username, displayName: 'Influencer Fitness', photoMediaId: photo, bio: 'Fitness reviews', categories: ['Fitness'] };
    await call(other, 'PUT', `${base}/me`, input, 403);
    const { profile, score } = await call(influencer, 'PUT', `${base}/me`, input);
    assert.equal(profile.username, username);
    assert.notEqual(profile.id, influencer);
    assert.equal(score.status, 'new');
    assert.equal((await call(null, 'GET', '/username-available')).status, 'taken');
    await assert.rejects(sqlClient`UPDATE mobile_users SET handle = ${username} WHERE id = ${other}`, { code: '23505' });
    await assert.rejects(sqlClient`UPDATE providers SET public_profile = ${JSON.stringify({ handle: username })}::jsonb WHERE id = ${business}`, { code: '23505' });
    await call(inviter, 'PUT', `${base}/me`, { ...input, username: `invite_${inviter.slice(0, 8)}`, photoMediaId: invitePhoto });
    const publicProfile = await call(null, 'GET', `${base}/profiles/${username}`);
    assert.equal(publicProfile.profile.displayName, 'Influencer Fitness');
    assert.equal(publicProfile.reviewCount, 0);
    assert.ok(publicProfile.profile.photoUrl);
    const edited = await call(influencer, 'PUT', `${base}/me`, {
      username, displayName: 'Updated influencer name', bio: 'Updated biography', categories: ['Fitness'],
    });
    assert.equal(edited.profile.id, profile.id);
    assert.equal(edited.profile.displayName, 'Updated influencer name');
    assert.equal(edited.profile.photoUrl, profile.photoUrl);
  });

  it('requires approval and shows the affiliate label and seller-funded terms', async () => {
    const payload = {
      businessId: business, productId: product, commissionBps: 1000, requirements: 'Show the mat in use.',
      startsAt: new Date(Date.now() - 3600_000).toISOString(), endsAt: new Date(Date.now() + 3600_000).toISOString(),
    };
    await call(other, 'POST', `${base}/offers`, payload, 403);
    const { offer } = await call(seller, 'POST', `${base}/offers`, payload, 201);
    offerId = offer.id;
    createdOffers.push(offerId);
    assert.equal(offer.terms.fundedBy, 'seller');

    const { collaboration } = await call(influencer, 'POST', `${base}/offers/${offerId}/apply`, {}, 201);
    collaborationId = collaboration.id;
    assert.equal(collaboration.status, 'applied');
    await call(influencer, 'PUT', `${base}/collaborations/${collaborationId}/promotion`, { caption: 'Test mat', mediaId: video }, 409);
    await call(seller, 'PATCH', `${base}/collaborations/${collaborationId}`, { action: 'approve' });
    const { promotion } = await call(influencer, 'PUT', `${base}/collaborations/${collaborationId}/promotion`, { caption: 'Test mat', mediaId: video });
    promotionId = promotion.id;
    await call(null, 'GET', `${base}/promotions/${promotionId}`, undefined, 404);
    await call(influencer, 'PATCH', `${base}/promotions/${promotionId}`, { action: 'publish' }, 409);
    await call(influencer, 'PATCH', `${base}/promotions/${promotionId}`, { action: 'submit' });
    await call(other, 'PATCH', `${base}/promotions/${promotionId}`, { action: 'approve' }, 403);
    const changes = await call(seller, 'PATCH', `${base}/promotions/${promotionId}`, { action: 'request_changes', reason: 'Show the texture.' });
    assert.equal(changes.promotion.reason, 'Show the texture.');
    await call(influencer, 'PUT', `${base}/collaborations/${collaborationId}/promotion`, { caption: 'Mat texture demonstration', mediaId: video });
    await call(influencer, 'PATCH', `${base}/promotions/${promotionId}`, { action: 'submit' });
    await call(seller, 'PATCH', `${base}/promotions/${promotionId}`, { action: 'approve' });
    process.env.CONTENT_REQUIRE_REVIEW = 'true';
    try {
      const published = await call(influencer, 'PATCH', `${base}/promotions/${promotionId}`, { action: 'publish' });
      clipId = published.promotion.clipId;
      assert.equal(published.promotion.clipStatus, 'pending_review');
      assert.equal(published.promotion.shareUrl, null);
      await call(null, 'GET', `${base}/promotions/${promotionId}`, undefined, 404);
      await call(admin, 'POST', `/admin/moderation/content/${clipId}/review`, { decision: 'approve' });
    } finally {
      delete process.env.CONTENT_REQUIRE_REVIEW;
    }
    const publicPromotion = await call(null, 'GET', `${base}/promotions/${promotionId}`);
    assert.equal(publicPromotion.promotion.active, true);
    assert.equal(publicPromotion.promotion.productId, product);
    assert.match(publicPromotion.promotion.disclosure, /Affiliate/);
    const clip = await call(other, 'GET', `/v1/content/posts/${clipId}`);
    assert.equal(clip.post.publisher.type, 'influencer');
    assert.equal(clip.post.promotion.id, promotionId);
    const view = await call(other, 'POST', `/v1/content/posts/${clipId}/view-events`, { eventId: randomUUID(), watchedMs: 2000 });
    assert.equal(view.data.recorded, true);
    await sqlClient`INSERT INTO mobile_user_blocks (blocker_mobile_user_id,blocked_mobile_user_id)
      VALUES (${influencer},${other})`;
    await call(other, 'GET', `${base}/profiles/${username}`, undefined, 404);
    await call(other, 'GET', `${base}/promotions/${promotionId}`, undefined, 404);
    await call(other, 'GET', `/v1/content/posts/${clipId}`, undefined, 404);
    await sqlClient`DELETE FROM mobile_user_blocks WHERE blocker_mobile_user_id = ${influencer} AND blocked_mobile_user_id = ${other}`;
  });

  it('supports invitations and private collaboration messages', async () => {
    const { collaboration } = await call(seller, 'POST', `${base}/offers/${offerId}/invite`, { username: `invite_${inviter.slice(0, 8)}` }, 201);
    assert.equal(collaboration.status, 'invited');
    await call(inviter, 'PATCH', `${base}/collaborations/${collaboration.id}`, { action: 'accept' });
    await call(influencer, 'POST', `${base}/collaborations/${collaborationId}/messages`, { role: 'influencer', message: 'The video is ready.' }, 201);
    await call(other, 'GET', `${base}/collaborations/${collaborationId}/messages?role=influencer`, undefined, 403);
    const result = await call(seller, 'GET', `${base}/collaborations/${collaborationId}/messages?role=seller&businessId=${business}`);
    assert.equal(result.messages[0].message, 'The video is ready.');
  });

  it('disables new attribution after pause and resolves disputes, reviews and moderation', async () => {
    const { promotion } = await call(null, 'GET', `${base}/promotions/${promotionId}`);
    assert.equal(promotion.active, true);
    await call(admin, 'PATCH', `${adminBase}/offers/${offerId}/state`, { action: 'pause', reason: 'Inventory check' });
    assert.equal((await call(null, 'GET', `${base}/promotions/${promotionId}`)).promotion.active, false);
    await call(seller, 'PATCH', `${base}/offers/${offerId}/state`, { action: 'resume' }, 409);
    await call(admin, 'PATCH', `${adminBase}/offers/${offerId}/state`, { action: 'resume', reason: 'Inventory confirmed' });
    await call(seller, 'POST', `${base}/collaborations/${collaborationId}/reviews`, { rating: 5, communication: 5, contentQuality: 5, reliability: 5 }, 409);
    const { dispute } = await call(influencer, 'POST', `${base}/collaborations/${collaborationId}/disputes`, { reason: 'Brief changed.' }, 201);
    await call(admin, 'PATCH', `${adminBase}/disputes/${dispute.id}`, { outcome: 'resolved', resolution: 'Both parties accepted the delivered video.' });
    await sqlClient`UPDATE influencer_promotions SET published_at = now() - interval '30 min' WHERE id = ${promotionId}`;
    await sqlClient`UPDATE influencer_offers SET ends_at = now() - interval '15 min' WHERE id = ${offerId}`;
    const { notifyExpiredInfluencerOffers } = await import('../influencers/InfluencerService.js');
    await Promise.all([notifyExpiredInfluencerOffers(), notifyExpiredInfluencerOffers()]);
    assert.equal((await sqlClient`SELECT count(*)::int AS total FROM notifications
      WHERE mobile_user_id = ${influencer} AND title = 'Campaign ended' AND data->>'collaborationId' = ${collaborationId}`)[0].total, 1);
    const { review } = await call(seller, 'POST', `${base}/collaborations/${collaborationId}/reviews`, { rating: 5, communication: 4, contentQuality: 5, reliability: 5 }, 201);
    reviewId = review.id;
    await call(seller, 'POST', `${base}/collaborations/${collaborationId}/reviews`, { rating: 5, communication: 5, contentQuality: 5, reliability: 5 }, 409);
    assert.equal((await call(null, 'GET', `${base}/profiles/${username}`)).reviewCount, 1);
    await call(admin, 'PATCH', `${adminBase}/reviews/${reviewId}/moderation`, { action: 'hide', reason: 'Review moderation' });
    assert.equal((await call(null, 'GET', `${base}/profiles/${username}`)).reviewCount, 0);
    await call(admin, 'PATCH', `${adminBase}/promotions/${promotionId}/moderation`, { action: 'remove', reason: 'Review the video.' });
    await call(null, 'GET', `${base}/promotions/${promotionId}`, undefined, 404);
    await call(admin, 'PATCH', `${adminBase}/promotions/${promotionId}/moderation`, { action: 'restore', reason: 'Moderation completed.' });
    await call(null, 'GET', `${base}/promotions/${promotionId}`);
  });

  it('archives deleted campaign products for history while retaining normal product deletion', async () => {
    assert.deepEqual(await call(admin, 'DELETE', `/admin/shop/products/${unlinkedProduct}`), { success: true });
    assert.equal((await sqlClient`SELECT id FROM products WHERE id = ${unlinkedProduct}`).length, 0);
    await call(seller, 'DELETE', `/v1/shop/products/${product}`, undefined, 409);
    assert.deepEqual(await call(admin, 'DELETE', `/admin/shop/products/${product}`), { success: true, archived: true });
    assert.equal((await sqlClient`SELECT status FROM products WHERE id = ${product}`)[0].status, 'archived');
    assert.equal((await sqlClient`SELECT product_id FROM influencer_offers WHERE id = ${offerId}`)[0].product_id, product);
    assert.equal((await call(null, 'GET', `${base}/promotions/${promotionId}`)).promotion.productTitle, 'Unavailable product');
    assert.deepEqual(await call(seller, 'DELETE', `/v1/shop/products/${product}`), { success: true, archived: true });
    await sqlClient`UPDATE mobile_users SET is_active = false WHERE id = ${influencer}`;
    await call(null, 'GET', `${base}/promotions/${promotionId}`, undefined, 404);
    await call(null, 'GET', `${base}/profiles/${username}`, undefined, 404);
  });
});
