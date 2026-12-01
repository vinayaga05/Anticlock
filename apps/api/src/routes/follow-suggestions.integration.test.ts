import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { eq, inArray, or, sql } from 'drizzle-orm';
import type { FollowSuggestionsPage, FollowSuggestionsSurface, ProfileRef } from '@anticlock/contracts';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;
if (database) process.env.DATABASE_URL = database;
process.env.STREAM_API_KEY = '';
process.env.STREAM_API_SECRET = '';
process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '';
process.env.REDIS_URL = '';

describe('follow suggestions with authenticated profiles and database relationships', { skip: !database }, () => {
  const names = [
    'viewer', 'newcomer', 'Arun', 'Mira', 'Hidden broker', 'Mutual pick', 'Private by default',
    'Private discoverable', 'Public topic', 'Hidden topic', 'Hidden connection', 'Legacy broker block pick',
    'Profile broker block pick', 'Legacy incoming block', 'Profile outgoing block', 'Already followed',
    'Pending follow', 'Unavailable', 'Opted out', 'Private requests disabled', 'Hidden pick',
    'Public follow pick', 'Private follow pick', 'Changes opt-out', 'Similar topic', 'New block',
  ] as const;
  const profiles = Object.fromEntries(names.map(name => [name, { id: randomUUID(), type: 'personal' }])) as Record<typeof names[number], ProfileRef>;
  const business: ProfileRef = { id: randomUUID(), type: 'business' };
  const handles = new Map(names.map((name, index) => [name, `qafs_${randomUUID().slice(0, 8)}_${index}`]));
  const ids = Object.values(profiles).map(profile => profile.id);
  const interest = `qa-cricket-${randomUUID()}`;
  const tokens = new Map<string, string>();
  const suggestionPath = '/v1/profiles/follow-suggestions';
  const followPath = '/v1/profile-follows';
  let db: typeof import('../db/client.js').db;
  let close: typeof import('../db/client.js').sql.end;
  let tables: typeof import('../db/schema.js');
  let app: Hono;

  function getHeaders(actor: ProfileRef) {
    return { authorization: `Bearer ${tokens.get(actor.id)}`, 'Content-Type': 'application/json' };
  }

  function connect(follower: ProfileRef, followed: ProfileRef, status: 'accepted' | 'pending' = 'accepted') {
    return {
      followerProfileId: follower.id, followerProfileType: follower.type,
      followedProfileId: followed.id, followedProfileType: followed.type,
      status, acceptedAt: status === 'accepted' ? new Date() : null,
    };
  }

  function block(blocker: ProfileRef, blocked: ProfileRef) {
    return { blockerProfileId: blocker.id, blockerProfileType: blocker.type, blockedProfileId: blocked.id, blockedProfileType: blocked.type };
  }

  function post(author: ProfileRef, hashtags: string[], visibility = 'public') {
    return {
      authorMobileUserId: author.id, createdByMobileUserId: author.id, format: 'flash', mediaType: 'text',
      duplicateClusterId: randomUUID(), visibility, status: 'published', hashtags,
    };
  }

  async function list(actor = profiles.viewer, surface: FollowSuggestionsSurface = 'flash', options: {
    viewer?: ProfileRef; seed?: ProfileRef; cursor?: string; limit?: number;
  } = {}) {
    const query = new URLSearchParams({ surface, limit: String(options.limit ?? 60) });
    if (options.viewer) {
      query.set('viewerProfileId', options.viewer.id);
      query.set('viewerProfileType', options.viewer.type);
    }
    if (options.seed) {
      query.set('seedProfileId', options.seed.id);
      query.set('seedProfileType', options.seed.type);
    }
    if (options.cursor) query.set('cursor', options.cursor);
    const response = await app.request(`${suggestionPath}?${query}`, { headers: getHeaders(actor) });
    return { status: response.status, body: await response.json() as FollowSuggestionsPage };
  }

  function dismiss(target: ProfileRef, method: 'PUT' | 'DELETE', actor = profiles.viewer) {
    return app.request(`${suggestionPath}/${target.type}/${target.id}/dismissal`, { method, headers: getHeaders(actor) });
  }

  function follow(target: ProfileRef, source?: 'suggestion') {
    const { status: _status, acceptedAt: _acceptedAt, ...edge } = connect(profiles.viewer, target);
    return app.request(followPath, { method: 'POST', headers: getHeaders(profiles.viewer), body: JSON.stringify({ ...edge, source }) });
  }

  before(async () => {
    const [{ profilesRoutes }, { profileFollowRoutes }, databaseModule, schema, { signToken }] = await Promise.all([
      import('./profiles.js'), import('./profile-follows.js'), import('../db/client.js'), import('../db/schema.js'), import('../lib/auth.js'),
    ]);
    db = databaseModule.db;
    close = databaseModule.sql.end;
    tables = schema;
    app = new Hono().route('/v1/profiles', profilesRoutes).route(followPath, profileFollowRoutes);
    await db.insert(tables.mobileUsers).values(names.map(name => ({
      id: profiles[name].id, phone: `qa-${profiles[name].id}`, displayName: name, handle: handles.get(name),
      isPrivate: name.startsWith('Private'), allowFollowRequests: name !== 'Private requests disabled',
      showInFollowSuggestions: name === 'Opted out' ? false
        : ['Private discoverable', 'Private follow pick', 'Private requests disabled'].includes(name) ? true : null,
      showFollowerLists: name !== 'Hidden broker', isActive: name !== 'Unavailable',
      ...(name === 'Private discoverable' ? { bio: 'Private text', location: 'Private city', avatarUrl: 'https://example.invalid/avatar.png' } : {}),
    })));
    await db.insert(tables.providers).values({ id: business.id, mobileUserId: profiles.viewer.id, name: 'QA viewer business', status: 'active' });
    await db.insert(tables.providerMemberships).values({ providerId: business.id, mobileUserId: profiles.viewer.id, role: 'owner' });
    await db.insert(tables.interestOptions).values({ id: interest, name: 'Cricket' });
    await db.insert(tables.mobileUserInterests).values({ mobileUserId: profiles.viewer.id, interestId: interest });
    await db.insert(tables.profileFollows).values([
      connect(profiles.viewer, profiles.Arun), connect(profiles.viewer, profiles.Mira), connect(profiles.viewer, profiles['Hidden broker']),
      connect(profiles.viewer, profiles['Already followed']), connect(profiles.viewer, profiles['Pending follow'], 'pending'),
      connect(profiles.Arun, profiles['Mutual pick']), connect(profiles.Mira, profiles['Mutual pick']),
      connect(profiles['Hidden broker'], profiles['Hidden connection']),
      connect(profiles.Arun, profiles['Legacy broker block pick']), connect(profiles.Mira, profiles['Profile broker block pick']),
    ]);
    await db.insert(tables.mobileUserBlocks).values([
      { blockerMobileUserId: profiles['Legacy incoming block'].id, blockedMobileUserId: profiles.viewer.id },
      { blockerMobileUserId: profiles['Legacy broker block pick'].id, blockedMobileUserId: profiles.Arun.id },
    ]);
    await db.insert(tables.profileBlocks).values([
      block(profiles.viewer, profiles['Profile outgoing block']), block(profiles.Mira, profiles['Profile broker block pick']),
    ]);
    await db.insert(tables.contentPosts).values([
      post(profiles.Arun, ['courtside']), post(profiles['Similar topic'], ['courtside']),
      post(profiles['Public topic'], ['cricket']), post(profiles['Hidden topic'], ['cricket'], 'followers'),
      post(profiles['Private discoverable'], ['cricket']),
    ]);
    for (const name of ['viewer', 'newcomer', 'Changes opt-out'] as const) {
      const { id } = profiles[name];
      tokens.set(id, await signToken({ sub: id, kind: 'mobile', email: '', name: 'QA', roles: [] }));
    }
  });

  after(async () => {
    if (!db) return;
    const profileIds = [...ids, business.id];
    await db.delete(tables.followSuggestionDismissals).where(inArray(tables.followSuggestionDismissals.viewerProfileId, profileIds));
    await db.delete(tables.profileFollows).where(or(inArray(tables.profileFollows.followerProfileId, profileIds), inArray(tables.profileFollows.followedProfileId, profileIds)));
    await db.delete(tables.profileBlocks).where(or(inArray(tables.profileBlocks.blockerProfileId, profileIds), inArray(tables.profileBlocks.blockedProfileId, profileIds)));
    await db.delete(tables.mobileUsers).where(inArray(tables.mobileUsers.id, ids));
    await db.delete(tables.interestOptions).where(eq(tables.interestOptions.id, interest));
    await close({ timeout: 5 });
  });

  it('requires auth and a profile the account can act as, with fallback for a new account', async () => {
    assert.equal((await app.request(`${suggestionPath}?surface=flash`)).status, 401);
    assert.equal((await list(profiles.viewer, 'flash', { viewer: profiles.newcomer })).status, 403);
    assert.equal((await list(profiles.newcomer, 'flash', { viewer: business })).status, 403);
    const { status, body } = await list(profiles.newcomer, 'flash');
    assert.equal(status, 200);
    assert.ok(body.items.some(item => item.profile.id === profiles['Public topic'].id));
    assert.ok(body.items.every(item => item.reason === undefined));
    const switched = await list(profiles.viewer, 'flash', { viewer: business });
    assert.equal(switched.status, 200);
    assert.ok(switched.body.items.some(item => item.profile.id === profiles['Already followed'].id));
    assert.ok(switched.body.items.every(item => ![profiles.viewer.id, business.id].includes(item.profile.id)));
  });

  it('ranks visible mutual connections first, uses only public topics, and applies every eligibility filter', async () => {
    assert.equal((await dismiss(profiles['Hidden pick'], 'PUT')).status, 200);
    const { status, body } = await list();
    assert.equal(status, 200);
    assert.equal(body.items[0]?.profile.id, profiles['Mutual pick'].id);
    assert.match(body.items[0]?.reason ?? '', /^Followed by (Arun|Mira) and 1 other$/);
    const byId = new Map(body.items.map(item => [item.profile.id, item]));
    assert.equal(byId.get(profiles['Public topic'].id)?.reason, 'Posts about cricket');
    const hiddenReasons = ['Hidden connection', 'Hidden topic', 'Legacy broker block pick', 'Profile broker block pick', 'Private discoverable'] as const;
    for (const name of hiddenReasons) {
      assert.ok(byId.has(profiles[name].id), `${name} remains discoverable`);
      assert.equal(byId.get(profiles[name].id)?.reason, undefined, `${name} has no hidden reason`);
    }
    assert.deepEqual(byId.get(profiles['Private discoverable'].id)?.profile, {
      ...profiles['Private discoverable'], displayName: 'Private discoverable', handle: handles.get('Private discoverable'),
      avatarUrl: 'https://example.invalid/avatar.png', verified: false,
    });
    const excluded = ['viewer', 'Private by default', 'Legacy incoming block', 'Profile outgoing block',
      'Already followed', 'Pending follow', 'Unavailable', 'Opted out', 'Hidden pick', 'Private requests disabled'] as const;
    for (const name of excluded) assert.ok(!byId.has(profiles[name].id), `${name} stays excluded`);
    assert.ok(!byId.has(business.id));
  });

  it('applies dismissal across surfaces, leaves normal search available, and restores after Undo or expiry', async () => {
    const target = profiles['Mutual pick'];
    const includes = (response: Awaited<ReturnType<typeof list>>) => response.body.items.some(item => item.profile.id === target.id);
    const surface = () => list(profiles.viewer, 'similar', { seed: profiles.Arun });
    const similar = await surface();
    assert.equal(similar.status, 200);
    assert.equal(similar.body.items.find(item => item.profile.id === profiles['Similar topic'].id)?.reason, 'Posts about courtside');
    assert.ok(includes(similar));
    assert.deepEqual((await list(profiles.newcomer, 'similar', { seed: profiles.Arun })).body, { items: [], nextCursor: null });
    const hiddenSeed = await list(profiles.viewer, 'similar', { seed: profiles['Hidden broker'] });
    const hiddenConnection = hiddenSeed.body.items.find(item => item.profile.id === profiles['Hidden connection'].id);
    assert.ok(hiddenConnection);
    assert.equal(hiddenConnection.reason, undefined);
    assert.equal((await dismiss(target, 'PUT')).status, 200);
    assert.ok(!includes(await surface()));
    assert.ok(!includes(await list(profiles.viewer, 'search')));
    assert.ok(includes(await list(profiles.newcomer, 'flash')));
    assert.ok(includes(await list(profiles.viewer, 'flash', { viewer: business })));
    const normalSearch = await app.request(`/v1/profiles/search?q=@${handles.get('Mutual pick')}`, { headers: getHeaders(profiles.viewer) });
    assert.equal(((await normalSearch.json()) as { items: { id: string }[] }).items[0]?.id, target.id);
    assert.equal((await dismiss(target, 'DELETE')).status, 200);
    assert.ok(includes(await surface()));
    assert.equal((await dismiss(target, 'PUT')).status, 200);
    await db.update(tables.followSuggestionDismissals).set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(tables.followSuggestionDismissals.targetProfileId, target.id));
    assert.ok(includes(await list()));
    const unknown: ProfileRef = { type: 'personal', id: randomUUID() };
    assert.equal((await dismiss(unknown, 'PUT')).status, 200);
    const rows = await db.select().from(tables.followSuggestionDismissals).where(eq(tables.followSuggestionDismissals.targetProfileId, unknown.id));
    assert.equal(rows.length, 0);
  });

  it('keeps page ordering stable, rechecks eligibility and reasons, and rejects expired or wrong-scope cursors', async () => {
    const ordered = (await list()).body.items;
    const first = await list(profiles.viewer, 'flash', { limit: 2 });
    assert.equal(first.status, 200);
    const cursor = first.body.nextCursor;
    assert.ok(cursor);
    const late = ordered.find((item, index) => index > 4 && !item.reason && item.profile.id !== profiles['Hidden connection'].id
      && item.profile.id !== profiles['Legacy broker block pick'].id && item.profile.id !== profiles['Profile broker block pick'].id)!;
    await db.insert(tables.profileFollows).values(connect(profiles.Arun, late.profile));
    const removed = ordered[2]!.profile;
    assert.equal((await dismiss(removed, 'PUT')).status, 200);
    assert.equal((await list(profiles.viewer, 'search', { cursor })).status, 400);
    assert.equal((await list(profiles.newcomer, 'flash', { cursor })).status, 400);
    const pages = [...first.body.items];
    let next: string | null = cursor;
    while (next) {
      const response = await list(profiles.viewer, 'flash', { cursor: next, limit: 2 });
      assert.equal(response.status, 200);
      assert.notEqual(response.body.nextCursor, next);
      pages.push(...response.body.items);
      next = response.body.nextCursor;
    }
    assert.deepEqual(pages.map(item => item.profile.id), ordered.filter(item => item.profile.id !== removed.id).map(item => item.profile.id));
    assert.equal(pages.find(item => item.profile.id === late.profile.id)?.reason, 'Followed by Arun');
    await db.update(tables.followSuggestionPages).set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(tables.followSuggestionPages.id, cursor.split('.')[0]!));
    assert.equal((await list(profiles.viewer, 'flash', { cursor })).status, 400);
    assert.equal((await dismiss(removed, 'DELETE')).status, 200);
  });

  it('keeps follow requests idempotent and rejects stale dismissals, opt-outs, blocks and deactivation', async () => {
    for (const [target, status] of [[profiles['Public follow pick'], 'following'], [profiles['Private follow pick'], 'requested']] as const) {
      const responses = await Promise.all([follow(target, 'suggestion'), follow(target, 'suggestion')]);
      for (const response of responses) {
        assert.equal(response.status, status === 'requested' ? 202 : 201);
        assert.equal(((await response.json()) as { data: { relationship: { followStatus: string } } }).data.relationship.followStatus, status);
      }
      const notices = await db.select().from(tables.notifications).where(eq(tables.notifications.mobileUserId, target.id));
      assert.equal(notices.length, 1);
    }
    const refreshed = await list();
    assert.ok(refreshed.body.items.every(item => ![profiles['Public follow pick'].id, profiles['Private follow pick'].id].includes(item.profile.id)));
    const optedOut = profiles['Changes opt-out'];
    const privacy = await app.request(`${followPath}/privacy/${optedOut.type}/${optedOut.id}`, {
      method: 'PATCH', headers: getHeaders(optedOut), body: JSON.stringify({ showInFollowSuggestions: false }),
    });
    assert.equal(privacy.status, 200);
    await db.insert(tables.profileBlocks).values(block(profiles['New block'], profiles.viewer));
    for (const target of [optedOut, profiles['New block'], profiles['Hidden pick'], profiles.Unavailable]) {
      const response = await follow(target, 'suggestion');
      assert.equal(response.status, 404);
      assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'follow_suggestion_unavailable');
    }
    assert.equal((await follow(optedOut)).status, 201);
    assert.equal((await follow(optedOut, 'suggestion')).status, 404);
  });
});
