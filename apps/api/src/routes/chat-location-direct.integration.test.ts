import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';
import { config } from 'dotenv';

const enabled = process.env.RUN_STREAM_LIVE_TEST === '1' && Boolean(process.env.TEST_DATABASE_URL);
if (enabled) {
  config({ path: new URL('../../.env', import.meta.url), quiet: true });
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

test('direct location cards keep exact data in the authenticated API and stop on deletion', { skip: !enabled, timeout: 60_000 }, async t => {
  const [{ sql }, { signToken }, { getStreamClient }, { messagesRoutes }, { chatSharingRoutes }, { chatLocationRoutes }] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('../lib/stream.js'), import('./messages.js'),
    import('./chat-sharing.js'), import('./chat-location.js'),
  ]);
  const [owner, peer, outsider] = Array.from({ length: 3 }, () => randomUUID()) as [string, string, string];
  const profile = (id: string) => ({ id, type: 'personal' as const });
  const stream = getStreamClient();
  let channelId: string | undefined;
  const accounts = [owner, peer, outsider];
  t.after(async () => {
    try {
      if (channelId) await stream.channel('messaging', channelId).delete({ hard_delete: true });
      await stream.deleteUsers([owner, peer], { user: 'hard', messages: 'hard', conversations: 'hard' });
    } finally {
      await sql`DELETE FROM profile_follows WHERE follower_profile_id IN ${sql(accounts)} OR followed_profile_id IN ${sql(accounts)}`;
      await sql`DELETE FROM mobile_users WHERE id IN ${sql(accounts)}`;
      await sql.end();
    }
  });
  const tokens = new Map<string, string>();
  for (const id of accounts) {
    const session = randomUUID();
    await sql`INSERT INTO mobile_users(id, phone, display_name) VALUES (${id}, ${id}, 'Location QA')`;
    await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${session}, ${id}, now() + interval '1 hour')`;
    tokens.set(id, await signToken({ sub: id, sid: session, name: 'Location QA', kind: 'mobile', roles: [], email: '' }));
  }
  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at)
    VALUES (${owner}, 'personal', ${peer}, 'personal', 'accepted', now())`;
  const app = new Hono().route('/v1/messages', messagesRoutes).route('/sharing', chatSharingRoutes).route('/locations', chatLocationRoutes);
  const call = async (id: string, path: string, body: object | null, status = 200) => {
    const response = await app.request(body ? path : `${path}?profileId=${id}&profileType=personal`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${tokens.get(id)}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify({ viewerProfile: profile(id), ...body }) : undefined,
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
  const created = await call(owner, '/v1/messages/channels', { otherProfile: profile(peer) });
  assert.equal(typeof created.channelId, 'string');
  channelId = created.channelId as string;
  const channel = stream.channel('messaging', channelId);
  await channel.markRead({ user_id: peer });
  const direct = `/sharing/direct/${channelId}`;
  const pin = { kind: 'location', latitude: 13.0827, longitude: 80.2707 };
  const staticMessage = await call(owner, direct, { clientMessageId: randomUUID(), payload: pin });
  assert.deepEqual((await call(peer, `${direct}/${staticMessage.messageId}`, null)).payload, pin);
  await call(outsider, `${direct}/${staticMessage.messageId}`, null, 404);
  const staticStream = (await stream.getMessage(staticMessage.messageId)).message;
  assert.equal(staticStream.text, 'Shared a location');
  assert.equal(JSON.stringify(staticStream).includes('13.0827'), false);

  const livePayload = await call(owner, '/locations/prepare', {
    scope: { type: 'direct', conversationId: channelId }, durationMinutes: 15,
  }, 201);
  const live = `/locations/${livePayload.sessionId}`;
  await call(peer, live, null, 404);
  const input = { clientMessageId: randomUUID(), payload: livePayload };
  const first = await call(owner, direct, input);
  assert.deepEqual(await call(owner, direct, input), first);
  assert.equal((await call(peer, live, null)).point, null);
  const { token } = await call(owner, live + '/activate', {});
  const point = { latitude: 13.123456, longitude: 80.123456, recordedAt: new Date().toISOString() };
  const update = () => app.request(live + '/point', {
    method: 'POST', body: JSON.stringify(point),
    headers: { 'x-live-location-writer': token, 'Content-Type': 'application/json' },
  });
  assert.equal((await update()).status, 204);
  assert.deepEqual((await call(peer, live, null)).point, point);
  await call(outsider, live, null, 404);
  assert.equal((await stream.getUnreadCount(peer)).total_unread_count, 2, 'point updates do not create chat messages');
  const streamed = (await stream.getMessage(first.messageId)).message;
  const wire = JSON.stringify(streamed);
  assert.equal(wire.includes(livePayload.sessionId), false);
  assert.equal(wire.includes('13.123456'), false);

  await stream.deleteMessage(first.messageId, true);
  await call(peer, live, null, 404);
  assert.equal((await update()).status, 404);
  const [stored] = await sql`SELECT point, writer_hash FROM chat_live_locations WHERE id = ${livePayload.sessionId}`;
  assert.deepEqual(stored, { point: null, writer_hash: null });
});
