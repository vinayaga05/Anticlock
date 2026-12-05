import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;
if (database) {
  assert.match(new URL(database).hostname, /^(127\.0\.0\.1|localhost)$/, 'Use a disposable local database.');
  process.env.DATABASE_URL = database;
}

test('Knock Live schedules, deduped pushes, guest access and restricted replay', { skip: !database }, async t => {
  Object.assign(process.env, {
    STREAM_API_KEY: 'local-test',
    STREAM_API_SECRET: 'local-test-secret',
    MEDIA_STORAGE: 'r2',
    R2_ACCOUNT_ID: 'local-test-account',
    R2_ACCESS_KEY_ID: 'local-test',
    R2_SECRET_ACCESS_KEY: 'local-test-secret',
    KNOCK_LIVE_RECORDING_STORAGE: 'stream-s3',
    KNOCK_LIVE_ENABLE_GUESTS: 'true',
  });
  const [
    { sql }, { liveProvider }, { signToken }, { liveProgrammingRoutes }, { liveMobileRoutes }, { notificationService },
    { runLivePushQueue }, { nudgeLiveRecording }, { closeContentEvents }, { confirmChatContentAudience }, { ApiError },
  ] = await Promise.all([
    import('../db/client.js'), import('../live/liveProvider.js'), import('../lib/auth.js'), import('./live-programming.js'),
    import('./live.js'), import('../notifications/NotificationService.js'), import('../live/livePush.js'),
    import('../live/liveRecordings.js'), import('../realtime/contentEvents.js'), import('../messages/chatContentShareAccess.js'),
    import('../lib/httpError.js'),
  ]);
  const host = randomUUID();
  const follower = randomUUID();
  const outsider = randomUUID();
  const users = [host, follower, outsider];
  const ids = { first: randomUUID(), second: randomUUID() };
  const profile = (id: string) => ({ id, type: 'personal' as const });
  const [settings] = await sql`SELECT * FROM knock_live_settings WHERE id = 'global'`;
  assert.ok(settings);
  t.after(async () => {
    try {
      await closeContentEvents();
      await sql`DELETE FROM profile_follows WHERE followed_profile_id = ${host}`;
      await sql`DELETE FROM knock_live_host_eligibility WHERE profile_id = ${host}`;
      await sql`DELETE FROM mobile_users WHERE id IN ${sql(users)}`;
      await sql`UPDATE knock_live_settings SET enabled = ${settings.enabled}, viewer_capacity = ${settings.viewer_capacity},
        reconnect_grace_seconds = ${settings.reconnect_grace_seconds}, updated_at = ${settings.updated_at} WHERE id = 'global'`;
    } finally {
      await sql.end({ timeout: 5 });
    }
  });
  for (const id of users) await sql`INSERT INTO mobile_users(id, phone, display_name) VALUES (${id}, ${id}, 'Live test')`;
  await sql`UPDATE knock_live_settings SET enabled = true, viewer_capacity = 5 WHERE id = 'global'`;
  await sql`INSERT INTO knock_live_host_eligibility(profile_type, profile_id, approved) VALUES ('personal', ${host}, true)`;
  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at)
    VALUES (${follower}, 'personal', ${host}, 'personal', 'accepted', now())`;

  const states = new Map<string, 'backstage' | 'live' | 'ended'>();
  const roles: string[] = [];
  t.mock.method(liveProvider, 'assertCallTypePolicy', async () => undefined);
  t.mock.method(liveProvider, 'guestRoleAvailable', async () => true);
  t.mock.method(liveProvider, 'ensureSession', async ({ sessionId }: { sessionId: string }) => {
    if (!states.has(sessionId)) states.set(sessionId, 'backstage');
  });
  t.mock.method(liveProvider, 'authorizeMember', async ({ sessionId, userId, role }: { sessionId: string; userId: string; role: string }) => {
    roles.push(role);
    return { callId: sessionId, userId, callType: liveProvider.callType, token: 'test-token', apiKey: 'test' };
  });
  t.mock.method(liveProvider, 'getState', async (id: string) => states.get(id) ?? 'missing');
  t.mock.method(liveProvider, 'publish', async (id: string) => { states.set(id, 'live'); });
  t.mock.method(liveProvider, 'end', async (id: string) => { states.set(id, 'ended'); });
  t.mock.method(liveProvider, 'removeMember', async () => undefined);
  let startAttempts = 0;
  t.mock.method(liveProvider, 'startRecording', async () => {
    if (++startAttempts === 1) throw new ApiError(503, 'live_test_timeout', 'Provider timeout');
  });
  const delivered: string[] = [];
  t.mock.method(notificationService, 'deliverLivePush', async (notificationId: string, userId: string, kind: string, mayDeliver: () => Promise<boolean>) => {
    assert.equal(userId, follower);
    assert.equal(await mayDeliver(), true);
    delivered.push(kind);
    await sql`UPDATE notifications SET push_delivery = '{"status":"accepted"}' WHERE id = ${notificationId}`;
  });

  const app = new Hono().route('/v1/live-programming', liveProgrammingRoutes).route('/v1/live', liveMobileRoutes);
  const tokens = new Map(await Promise.all(users.map(async sub => [sub, await signToken({
    sub, name: 'Live test', email: '', roles: [], kind: 'mobile',
  })])));
  async function call<T>(actor: string, path: string, method = 'GET', body = {}, expected = 200) {
    const res = await app.request('/v1/' + path, {
      method, headers: { authorization: `Bearer ${tokens.get(actor)}`, 'content-type': 'application/json' },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    });
    const value: T = await res.json();
    assert.equal(res.status, expected, `${method} ${path} ${JSON.stringify(value)}`);
    return value;
  }
  const q = (id: string) => `?profileType=personal&profileId=${id}`;
  const input = { title: 'Knock demo', audience: 'followers' as const, startsAt: new Date(Date.now() + 60_000).toISOString(), timezone: 'Asia/Kolkata' };
  const scheduled = 'live-programming/scheduled';
  type Schedule = { schedule: { id: string; startsAt: string; status: string; sessionId: string | null; reminded: boolean } };
  const create = { ...input, id: ids.first, hostProfile: profile(host) };
  await call(host, scheduled, 'POST', { ...create, timezone: 'invalid' }, 400);
  const [one, retry] = await Promise.all([call<Schedule>(host, scheduled, 'POST', create), call<Schedule>(host, scheduled, 'POST', create)]);
  assert.equal(one.schedule.id, retry.schedule.id);
  await call(outsider, `${scheduled}/${ids.first}${q(outsider)}`, 'GET', {}, 404);
  assert.equal((await call<Schedule>(follower, `${scheduled}/${ids.first}/reminder`, 'PUT', {
    viewerProfile: profile(follower), enabled: true,
  })).schedule.reminded, true);
  await call(host, `${scheduled}/${ids.first}/prepare`, 'POST', {}, 409);
  await runLivePushQueue();
  await runLivePushQueue();
  assert.deepEqual(delivered, ['live_scheduled']);
  const moved = { ...input, startsAt: new Date(Date.now() + 120_000).toISOString() };
  await call<Schedule>(host, `${scheduled}/${ids.first}`, 'PATCH', moved);
  await runLivePushQueue();
  assert.deepEqual(delivered, ['live_scheduled', 'live_scheduled']);
  await call(host, scheduled, 'POST', { ...create, id: ids.second });
  assert.equal((await call<Schedule>(host, `${scheduled}/${ids.second}`, 'DELETE')).schedule.status, 'canceled');

  await sql`UPDATE knock_live_schedules SET starts_at = date_trunc('milliseconds', now()) - interval '1 second' WHERE id = ${ids.first}`;
  type Session = { session: { id: string; status: string } };
  const prepare = `${scheduled}/${ids.first}/prepare`;
  const { session } = await call<Session>(host, prepare, 'POST');
  assert.equal(session.status, 'backstage');
  assert.equal((await call<Session>(host, prepare, 'POST')).session.id, session.id);
  await runLivePushQueue();
  assert.equal(delivered.filter(kind => kind === 'live').length, 0);
  await call(host, `live/${session.id}/start`, 'POST');
  await runLivePushQueue();
  await runLivePushQueue();
  assert.equal(delivered.filter(kind => kind === 'live').length, 1);
  assert.equal((await call<Schedule>(follower, `${scheduled}/${ids.first}${q(follower)}`)).schedule.sessionId, session.id);

  const card = { kind: 'knock', item: { kind: 'live', id: session.id } } as const;
  await confirmChatContentAudience(card, { userId: follower, profile: profile(follower) }, [{ userId: outsider, profile: profile(outsider) }]);
  await assert.rejects(confirmChatContentAudience(card, { userId: outsider, profile: profile(outsider) }, []));
  await call(outsider, `live/${session.id}`, 'GET', {}, 404);

  await call(follower, `live/${session.id}/join`, 'POST');
  await call(follower, `live/${session.id}/heartbeat`, 'POST');
  const guests = `live-programming/guests/${session.id}`;
  await call(follower, guests, 'POST', { action: 'activate' }, 404);
  await call(follower, guests, 'POST', { action: 'request' });
  await call(host, guests, 'POST', { action: 'approve', userId: follower });
  await call(follower, guests, 'POST', { action: 'activate' });
  assert.equal(roles.at(-1), 'guest');
  await call(host, guests, 'POST', { action: 'remove', userId: follower });
  await call(follower, `live/${session.id}/join`, 'POST');
  assert.equal(roles.at(-1), 'viewer');

  const recording = `live-programming/recording/${session.id}`;
  type Recording = { recording: { status: string; playbackUrl: string | null } };
  await call(follower, `${recording}/start`, 'POST', {}, 404);
  await call(host, `${recording}/start`, 'POST', {}, 503);
  assert.equal((await call<Recording>(host, recording)).recording.status, 'starting');
  assert.equal((await call<Recording>(host, `${recording}/start`, 'POST')).recording.status, 'recording');
  await nudgeLiveRecording(session.id, true, new Date(0));
  assert.equal((await call<Recording>(host, recording)).recording.status, 'recording');
  await nudgeLiveRecording(session.id, true, new Date());
  assert.equal((await call<Recording>(host, recording)).recording.status, 'failed');
  await call(host, `live/${session.id}/end`, 'POST');
  // Use a fake ready R2 key to test authorization and signing without storage traffic.
  await sql`UPDATE knock_live_recordings SET status = 'ready', storage_key = 'knock-live-replays/test/recording.mp4' WHERE session_id = ${session.id}`;
  await call(host, recording, 'PUT', { disposition: 'private' });
  assert.equal((await call<Recording>(follower, recording)).recording.playbackUrl, null);
  await call(host, recording, 'PUT', { disposition: 'published' });
  assert.match((await call<Recording>(follower, recording)).recording.playbackUrl ?? '', /X-Amz-Signature/);
  await call(outsider, recording, 'GET', {}, 404);
  await call(host, recording, 'PUT', { disposition: 'discarded' });
  assert.equal((await call<Recording>(follower, recording)).recording.playbackUrl, null);
  await sql`UPDATE knock_live_settings SET enabled = false, viewer_capacity = NULL WHERE id = 'global'`;
  process.env.KNOCK_LIVE_TEST_HOST_ID = host;
  process.env.KNOCK_LIVE_TEST_VIEWER_ID = follower;
  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at)
    VALUES (${outsider}, 'personal', ${host}, 'personal', 'accepted', now())`;
  const { session: invite } = await call<{ session: { id: string } }>(host, 'live', 'POST', {
    title: 'Invite-only test', hostProfile: profile(host), audience: 'followers', practice: false, clientRequestId: randomUUID(),
  });
  await call(host, `live/${invite.id}/start`, 'POST');
  const beforeInvite = delivered.length;
  await runLivePushQueue();
  await runLivePushQueue();
  assert.deepEqual(delivered.slice(beforeInvite), ['live']);
  const inviteRecording = `live-programming/recording/${invite.id}`;
  await call(host, `${inviteRecording}/start`, 'POST');
  await call(host, `live/${invite.id}/end`, 'POST');
  await sql`UPDATE knock_live_recordings SET status = 'ready', storage_key = 'knock-live-replays/test/invite.mp4' WHERE session_id = ${invite.id}`;
  await call(host, inviteRecording, 'PUT', { disposition: 'published' });
  assert.match((await call<Recording>(follower, inviteRecording)).recording.playbackUrl ?? '', /X-Amz-Signature/);
  await call(outsider, inviteRecording, 'GET', {}, 404);
});
