import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;
if (database) {
  assert.match(new URL(database).hostname, /^(127\.0\.0\.1|localhost)$/, 'Use a disposable local database.');
  process.env.DATABASE_URL = database;
}

test('Knock Live enforces practice, lifecycle, audience, device presence, moderation and webhook safety', { skip: !database, timeout: 20_000 }, async t => {
  process.env.STREAM_API_KEY = 'live-integration-test';
  process.env.STREAM_API_SECRET = 'local-live-webhook-test-secret';
  const [{ sql }, { liveProvider }, { signToken }, { liveMobileRoutes, liveWebhookRoutes }, { runLiveMaintenance }, { closeContentEvents }] = await Promise.all([
    import('../db/client.js'), import('../live/liveProvider.js'), import('../lib/auth.js'), import('./live.js'),
    import('../live/liveService.js'), import('../realtime/contentEvents.js'),
  ]);
  const ids = { host: randomUUID(), viewer: randomUUID(), outsider: randomUUID(), moderator: randomUUID(), businessOwner: randomUUID() };
  const businessId = randomUUID();
  const deviceIds = { viewer: randomUUID(), secondViewerDevice: randomUUID() };
  const profiles = { host: { id: ids.host, type: 'personal' }, viewer: { id: ids.viewer, type: 'personal' } } as const;
  const app = new Hono().route('/v1/live', liveMobileRoutes).route('/webhooks/stream/video', liveWebhookRoutes);
  const providerStates = new Map<string, 'backstage' | 'live' | 'ended' | 'missing'>();
  const provisioned: { id: string; user: string; role: string }[] = [];
  const revoked: { id: string; user: string; block: boolean }[] = [];
  const getState = t.mock.method(liveProvider, 'getState', async (id: string) => providerStates.get(id) ?? 'missing');
  let canPublish = false;
  t.mock.method(liveProvider, 'assertCallTypePolicy', async () => undefined);
  t.mock.method(liveProvider, 'ensureSession', async ({ sessionId }: { sessionId: string }) => {
    if (!providerStates.has(sessionId)) providerStates.set(sessionId, 'backstage');
  });
  t.mock.method(liveProvider, 'authorizeMember', async ({ sessionId, userId, role }: { sessionId: string; userId: string; role: string }) => {
    provisioned.push({ id: sessionId, user: userId, role });
    return { callId: sessionId, userId, callType: liveProvider.callType, token: 'scoped-token-test', apiKey: 'live-test' };
  });
  t.mock.method(liveProvider, 'publish', async (id: string) => {
    if (canPublish) providerStates.set(id, 'live');
  });
  t.mock.method(liveProvider, 'end', async (id: string) => { providerStates.set(id, 'ended'); });
  t.mock.method(liveProvider, 'removeMember', async ({ sessionId, userId, block = true }: { sessionId: string; userId: string; block?: boolean }) => {
    revoked.push({ id: sessionId, user: userId, block });
  });

  const originalTestHost = process.env.KNOCK_LIVE_TEST_HOST_ID;
  const originalTestViewer = process.env.KNOCK_LIVE_TEST_VIEWER_ID;
  delete process.env.KNOCK_LIVE_TEST_HOST_ID;
  delete process.env.KNOCK_LIVE_TEST_VIEWER_ID;
  const [settings] = await sql`SELECT enabled, viewer_capacity, reconnect_grace_seconds, updated_at FROM knock_live_settings WHERE id = 'global'`;
  assert.ok(settings, 'Apply the Knock Live migrations before running the integration test');
  t.after(async () => {
    if (originalTestHost === undefined) delete process.env.KNOCK_LIVE_TEST_HOST_ID;
    else process.env.KNOCK_LIVE_TEST_HOST_ID = originalTestHost;
    if (originalTestViewer === undefined) delete process.env.KNOCK_LIVE_TEST_VIEWER_ID;
    else process.env.KNOCK_LIVE_TEST_VIEWER_ID = originalTestViewer;
    await closeContentEvents();
    try {
      await sql`DELETE FROM profile_follows WHERE followed_profile_id = ${ids.host}`;
      await sql`DELETE FROM profile_blocks WHERE blocker_profile_id = ${ids.host}`;
      await sql`DELETE FROM knock_live_host_eligibility WHERE profile_id IN (${ids.host}, ${businessId})`;
      await sql`DELETE FROM mobile_users WHERE id IN ${sql(Object.values(ids))}`;
      await sql`UPDATE knock_live_settings SET enabled = ${settings.enabled}, viewer_capacity = ${settings.viewer_capacity},
        reconnect_grace_seconds = ${settings.reconnect_grace_seconds}, updated_at = ${settings.updated_at} WHERE id = 'global'`;
    } finally {
      await sql.end({ timeout: 5 });
    }
  });
  for (const [name, id] of Object.entries(ids)) {
    await sql`INSERT INTO mobile_users (id, phone, display_name) VALUES (${id}, ${id}, ${name})`;
  }
  await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at)
    VALUES (${deviceIds.viewer}, ${ids.viewer}, now() + interval '1 hour'),
           (${deviceIds.secondViewerDevice}, ${ids.viewer}, now() + interval '1 hour')`;
  const token = (id: string, sid?: string) => signToken({ sub: id, sid, email: '', name: 'Live test', roles: [], kind: 'mobile' });
  const [host, viewer, outsider, moderator, viewer2] = await Promise.all([
    token(ids.host), token(ids.viewer, deviceIds.viewer), token(ids.outsider), token(ids.moderator),
    token(ids.viewer, deviceIds.secondViewerDevice),
  ]);
  async function call<T>(bearer: string, path = '', method = 'GET', data = {}, expectedStatus = 200) {
    const response = await app.request('/v1/live' + path, {
      method, headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      ...(method === 'GET' ? {} : { body: JSON.stringify(data) }),
    });
    const value: T = await response.json();
    assert.equal(response.status, expectedStatus, `${method} ${path} ${JSON.stringify(value)}`);
    return value;
  }

  const make = (practice: boolean, audience: 'public' | 'followers' = 'public') => ({
    title: 'Knock Q&A', hostProfile: profiles.host, audience, practice, clientRequestId: randomUUID(),
  });
  type Summary = { durationSeconds: number; uniqueViewers: number; peakConcurrentViewers: number; comments: number; reactions: number };
  type Session = { session: { id: string; status: string; viewerCount: number; canModerate: boolean; summary: Summary | null }; video: { callId: string } };
  const latest = (bearer: string, id: string) => call<Session>(bearer, '/' + id);
  const hit = (bearer: string, id: string, action: string, data = {}, status = 200) => call<Session>(bearer, `/${id}/${action}`, 'POST', data, status);
  const discover = (bearer: string) => call<{ items: { id: string }[] }>(bearer, '/discovery');
  const webhook = (type: string, id: string, signature?: string, eventId = randomUUID(), fields = {}) => {
    const body = JSON.stringify({ type, call_cid: `${liveProvider.callType}:${id}`, event_id: eventId, ...fields });
    return app.request('/webhooks/stream/video', {
      method: 'POST', headers: { 'x-signature': signature ?? createHmac('sha256', process.env.STREAM_API_SECRET!).update(body).digest('hex') },
      body,
    });
  };

  await call(host, '', 'POST', make(false), 404);
  await sql`UPDATE knock_live_settings SET enabled = true, viewer_capacity = 3, reconnect_grace_seconds = 90 WHERE id = 'global'`;
  await call(host, '', 'POST', make(false), 403);
  await sql`INSERT INTO knock_live_host_eligibility(profile_type, profile_id, approved) VALUES ('personal', ${ids.host}, true)`;

  const practiceInput = make(true);
  const [{ session: practice }, practiceRetry] = await Promise.all([
    call<Session>(host, '', 'POST', practiceInput), call<Session>(host, '', 'POST', practiceInput),
  ]);
  assert.equal(practiceRetry.session.id, practice.id);
  await call(host, '', 'POST', make(false), 409);
  assert.deepEqual((await discover(viewer)).items, []);
  await call(viewer, '/' + practice.id, 'GET', {}, 404);
  await hit(viewer, practice.id, 'join', {}, 404);
  await hit(host, practice.id, 'start', {}, 409);
  assert.equal((await hit(host, practice.id, 'end')).session.status, 'canceled');

  const { session: created } = await call<Session>(host, '', 'POST', make(false, 'followers'));
  const id = created.id;
  await sql`INSERT INTO profile_follows (follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status)
    VALUES (${ids.viewer}, 'personal', ${ids.host}, 'personal', 'pending'), (${ids.moderator}, 'personal', ${ids.host}, 'personal', 'accepted')`;
  const starts = await Promise.all([hit(host, id, 'start'), hit(host, id, 'start')]);
  assert.ok(starts.every(start => start.session.id === id && start.session.status === 'starting'));
  assert.deepEqual((await discover(viewer)).items, []);
  await hit(viewer, id, 'join', {}, 404);
  assert.equal((await webhook('call.live_started', id, 'bad-signature')).status, 401);
  providerStates.set(id, 'live');
  const callsBeforeWebhook = getState.mock.callCount();
  const stableEvent = randomUUID();
  assert.equal((await webhook('call.live_started', id, undefined, stableEvent)).status, 200);
  assert.equal((await webhook('call.live_started', id, undefined, stableEvent)).status, 200);
  assert.equal(getState.mock.callCount(), callsBeforeWebhook + 1);
  assert.equal((await latest(host, id)).session.status, 'live');
  await hit(viewer, id, 'join', {}, 404);
  await hit(outsider, id, 'join', { viewerProfile: profiles.viewer }, 403);
  const hostDiscovery = `/discovery?hostProfileId=${ids.host}&hostProfileType=personal`;
  assert.deepEqual((await call<{ items: Session[] }>(outsider, hostDiscovery)).items, []);

  await sql`UPDATE profile_follows SET status = 'accepted' WHERE follower_profile_id = ${ids.viewer}`;
  await sql`INSERT INTO profile_blocks (blocker_profile_id, blocker_profile_type, blocked_profile_id, blocked_profile_type)
    VALUES (${ids.host}, 'personal', ${ids.viewer}, 'personal')`;
  await hit(viewer, id, 'join', {}, 404);
  assert.deepEqual((await discover(viewer)).items, []);
  await sql`DELETE FROM profile_blocks WHERE blocker_profile_id = ${ids.host}`;
  assert.deepEqual((await discover(viewer)).items.map(item => item.id), [id]);
  assert.deepEqual((await call<{ items: { id: string }[] }>(viewer2, hostDiscovery)).items.map(item => item.id), [id]);
  assert.equal((await hit(viewer, id, 'join')).video.callId, id);
  assert.equal((await hit(viewer, id, 'heartbeat')).session.viewerCount, 1);
  await hit(viewer2, id, 'join');
  await hit(viewer2, id, 'heartbeat');
  await hit(viewer, id, 'leave');
  assert.equal(revoked.length, 0);
  assert.equal((await hit(viewer2, id, 'heartbeat')).session.viewerCount, 1);
  assert.deepEqual(provisioned.filter(item => item.user === ids.viewer).map(item => item.role), ['viewer', 'viewer']);
  await sql`UPDATE knock_live_settings SET viewer_capacity = 1 WHERE id = 'global'`;
  await hit(moderator, id, 'join', {}, 409);
  await sql`UPDATE knock_live_settings SET viewer_capacity = 3 WHERE id = 'global'`;
  assert.equal((await app.request(`/v1/live/${id}/events`, { headers: { authorization: `Bearer ${outsider}` } })).status, 404);
  const updates = await app.request(`/v1/live/${id}/events`, { headers: { authorization: `Bearer ${viewer2}` } });
  assert.equal(updates.status, 200);
  const reader = updates.body!.getReader();
  const readUpdate = async () => new TextDecoder().decode((await reader.read()).value);
  try {
    assert.match(await readUpdate(), /event: changed/);
    const comment = { clientRequestId: randomUUID(), body: 'Hello Knock Live!' };
    await hit(viewer2, id, 'comments', comment);
    await hit(viewer2, id, 'comments', comment);
    assert.match(await readUpdate(), /event: changed/);
  } finally {
    await reader.cancel();
  }

  const reaction = { clientRequestId: randomUUID(), reaction: 'heart' };
  await hit(viewer2, id, 'reactions', reaction);
  await hit(viewer2, id, 'reactions', reaction);
  const comments = await call<{ items: { id: string; pinned: boolean }[] }>(viewer2, `/${id}/comments`);
  assert.equal(comments.items.length, 1);
  await hit(viewer2, id, 'reports', { commentId: comments.items[0]!.id, reason: 'Test report' });
  await hit(viewer2, id, 'moderation', { action: 'disable_comments' }, 404);
  await hit(moderator, id, 'join');
  await hit(moderator, id, 'heartbeat');
  await sql`INSERT INTO knock_live_session_moderators (session_id, user_id) VALUES (${id}, ${ids.moderator})`;
  await sql`INSERT INTO knock_live_guest_seats (session_id, user_id, status) VALUES (${id}, ${ids.viewer}, 'active')`;
  await hit(viewer2, id, 'join');
  assert.equal(provisioned.at(-1)?.role, 'guest');
  await hit(moderator, id, 'moderation', { action: 'pin_comment', commentId: comments.items[0]!.id });
  assert.equal((await call<typeof comments>(viewer2, `/${id}/comments`)).items[0]?.pinned, true);
  await hit(moderator, id, 'moderation', { action: 'remove_viewer', userId: ids.viewer });
  assert.deepEqual(revoked, [{ id, user: ids.viewer, block: true }]);
  assert.equal((await sql`SELECT status FROM knock_live_guest_seats WHERE session_id = ${id} AND user_id = ${ids.viewer}`)[0]?.status, 'removed');
  await hit(viewer2, id, 'join', {}, 404);
  await hit(viewer2, id, 'heartbeat', {}, 404);
  assert.equal((await latest(host, id)).session.viewerCount, 1);

  const ended = await hit(host, id, 'end');
  assert.equal(ended.session.status, 'ended');
  assert.ok(ended.session.summary);
  const { durationSeconds, ...summary } = ended.session.summary;
  assert.ok(durationSeconds >= 0);
  assert.deepEqual(summary, { uniqueViewers: 2, peakConcurrentViewers: 2, comments: 1, reactions: 1 });
  assert.equal((await hit(host, id, 'end')).session.status, 'ended');
  assert.equal(providerStates.get(id), 'ended');
  providerStates.set(id, 'live');
  assert.equal((await webhook('call.live_started', id)).status, 200);
  assert.deepEqual((await discover(moderator)).items, []);
  assert.equal((await latest(moderator, id)).session.status, 'ended');
  await sql`INSERT INTO knock_live_recordings (session_id, status) VALUES (${id}, 'processing')`;
  assert.equal((await webhook('call.recording_failed', id, undefined, randomUUID(), {
    created_at: new Date(Date.now() - 10_000).toISOString(), recording_type: 'composite',
  })).status, 200);
  assert.equal((await sql`SELECT status FROM knock_live_recordings WHERE session_id = ${id}`)[0]?.status, 'processing');
  assert.equal((await webhook('call.recording_failed', id, undefined, randomUUID(), {
    created_at: new Date(Date.now() + 1000).toISOString(), recording_type: 'composite',
  })).status, 200);
  assert.equal((await sql`SELECT status FROM knock_live_recordings WHERE session_id = ${id}`)[0]?.status, 'failed');

  canPublish = true;
  const { session: abandoned } = await call<Session>(host, '', 'POST', make(false));
  assert.equal((await hit(host, abandoned.id, 'start')).session.status, 'live');
  await sql`UPDATE mobile_users SET is_private = true WHERE id = ${ids.host}`;
  await hit(outsider, abandoned.id, 'join', {}, 404);
  await hit(moderator, abandoned.id, 'join');
  await sql`UPDATE mobile_users SET is_private = false WHERE id = ${ids.host}`;
  await sql`UPDATE knock_live_sessions SET host_heartbeat_at = now() - interval '40 seconds' WHERE id = ${abandoned.id}`;
  assert.equal((await hit(host, abandoned.id, 'heartbeat')).session.status, 'live');
  await sql`UPDATE knock_live_sessions SET host_heartbeat_at = now() - interval '91 seconds' WHERE id = ${abandoned.id}`;
  assert.deepEqual((await discover(outsider)).items, []);
  await runLiveMaintenance();
  assert.equal((await latest(host, abandoned.id)).session.status, 'ended');

  await sql`INSERT INTO providers (id, mobile_user_id, name, provider_kind, status)
    VALUES (${businessId}, ${ids.businessOwner}, 'Test business', 'business', 'active')`;
  await sql`INSERT INTO provider_memberships (provider_id, mobile_user_id, role)
    VALUES (${businessId}, ${ids.host}, 'content_creator')`;
  await sql`INSERT INTO knock_live_host_eligibility (profile_type, profile_id, approved) VALUES ('business', ${businessId}, true)`;
  const { session: delegated } = await call<Session>(host, '', 'POST', { ...make(false),
    hostProfile: { type: 'business', id: businessId } });
  assert.equal((await hit(host, delegated.id, 'start')).session.status, 'live');
  assert.deepEqual((await discover(outsider)).items.map(item => item.id), [delegated.id]);
  await sql`INSERT INTO mobile_user_blocks (blocker_mobile_user_id, blocked_mobile_user_id)
    VALUES (${ids.businessOwner}, ${ids.outsider})`;
  await hit(outsider, delegated.id, 'join', {}, 404);
  await sql`DELETE FROM mobile_user_blocks WHERE blocker_mobile_user_id = ${ids.businessOwner}`;
  await sql`INSERT INTO mobile_user_blocks (blocker_mobile_user_id, blocked_mobile_user_id)
    VALUES (${ids.outsider}, ${ids.businessOwner})`;
  await hit(outsider, delegated.id, 'join', {}, 404);
  await sql`DELETE FROM mobile_user_blocks WHERE blocker_mobile_user_id = ${ids.outsider}`;
  await sql`UPDATE mobile_users SET is_active = false WHERE id = ${ids.host}`;
  assert.deepEqual((await discover(outsider)).items, []);
  await runLiveMaintenance();
  assert.equal(providerStates.get(delegated.id), 'ended');
  await sql`UPDATE mobile_users SET is_active = true WHERE id = ${ids.host}`;
  await sql`UPDATE knock_live_settings SET enabled = false, viewer_capacity = NULL WHERE id = 'global'`;
  process.env.KNOCK_LIVE_TEST_HOST_ID = ids.host;
  process.env.KNOCK_LIVE_TEST_VIEWER_ID = ids.viewer;
  assert.equal((await call<{ enabled: boolean }>(host, '/config')).enabled, true);
  assert.equal((await call<{ enabled: boolean }>(viewer, '/config')).enabled, true);
  assert.equal((await call<{ enabled: boolean }>(moderator, '/config')).enabled, false);
  await call(viewer, '', 'POST', { ...make(false), hostProfile: profiles.viewer }, 404);
  const { session: invite } = await call<Session>(host, '', 'POST', make(false));
  assert.equal((await hit(host, invite.id, 'start')).session.status, 'live');
  assert.deepEqual((await discover(viewer)).items.map(item => item.id), [invite.id]);
  assert.deepEqual((await discover(moderator)).items, []);
  await hit(moderator, invite.id, 'join', {}, 404);
  await hit(viewer, invite.id, 'join');
  await runLiveMaintenance();
  assert.equal((await hit(host, invite.id, 'heartbeat')).session.status, 'live');

  // Even after public rollout, a test session and its replay stay with its original pair.
  await sql`UPDATE knock_live_settings SET enabled = true, viewer_capacity = 3 WHERE id = 'global'`;
  await call(moderator, '/' + invite.id, 'GET', {}, 404);
  await hit(host, invite.id, 'end');
  await call(moderator, '/' + invite.id, 'GET', {}, 404);
  await latest(viewer, invite.id);
  process.env.KNOCK_LIVE_TEST_VIEWER_ID = ids.moderator;
  await call(viewer, '/' + invite.id, 'GET', {}, 404);
  await call(moderator, '/' + invite.id, 'GET', {}, 404);
});
