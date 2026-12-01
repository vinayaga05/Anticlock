import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';
import { config } from 'dotenv';

// Explicit opt-in: this test creates only disposable QA Stream identities and
// sends skip_push messages between them. It never uses existing conversations.
const enabled = process.env.RUN_STREAM_LIVE_TEST === '1' && Boolean(process.env.TEST_DATABASE_URL);
if (enabled) {
  config({ path: new URL('../../.env', import.meta.url), quiet: true });
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

test('two fresh QA accounts reuse one live direct conversation and persist a bounded read cursor', { skip: !enabled, timeout: 60_000 }, async t => {
  const [{ sql }, { signToken }, { getStreamClient }, { messagesRoutes }, { notificationsMobileRoutes }, { notificationService }] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('../lib/stream.js'), import('./messages.js'), import('./notifications.js'), import('../notifications/NotificationService.js'),
  ]);
  const owner = randomUUID(); const peer = randomUUID();
  const ownerSession = randomUUID(); const peerSession = randomUUID();
  const stream = getStreamClient();
  let channelId: string | undefined;
  t.after(async () => {
    if (channelId) await stream.channel('messaging', channelId).delete({ hard_delete: true });
    // IDs are generated above in this test and cannot refer to real app users.
    await stream.deleteUsers([owner, peer], { user: 'hard', messages: 'hard', conversations: 'hard' });
    await sql`DELETE FROM profile_follows WHERE follower_profile_id IN (${owner}, ${peer}) OR followed_profile_id IN (${owner}, ${peer})`;
    await sql`DELETE FROM mobile_users WHERE id IN (${owner}, ${peer})`;
    await sql.end();
  });
  await sql`INSERT INTO mobile_users(id, phone, display_name) VALUES (${owner}, ${owner}, 'Knock QA Sender'), (${peer}, ${peer}, 'Knock QA Recipient')`;
  await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${ownerSession}, ${owner}, now() + interval '1 hour'), (${peerSession}, ${peer}, now() + interval '1 hour')`;
  const token = await signToken({ sub: owner, sid: ownerSession, name: 'QA Sender', email: '', roles: [], kind: 'mobile' });
  const peerToken = await signToken({ sub: peer, sid: peerSession, name: 'QA Recipient', email: '', roles: [], kind: 'mobile' });
  const app = new Hono().route('/v1/messages', messagesRoutes).route('/v1/notifications', notificationsMobileRoutes);
  const request = (bearer: string, path: string, data?: object) => app.request(path, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined });
  const pair = { viewerProfile: { id: owner, type: 'personal' }, otherProfile: { id: peer, type: 'personal' } };
  assert.equal((await request(token, '/v1/messages/channels', pair)).status, 403, 'accepted-follow policy remains enforced');
  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at) VALUES (${owner}, 'personal', ${peer}, 'personal', 'accepted', now())`;
  const results = await Promise.all([
    request(token, '/v1/messages/channels', pair),
    request(peerToken, '/v1/messages/channels', { viewerProfile: pair.otherProfile, otherProfile: pair.viewerProfile }),
  ]);
  const bodies = await Promise.all(results.map(async response => ({ status: response.status, body: await response.json() })));
  channelId = bodies[0].body.channelId;
  assert.equal(bodies[0].status, 200);
  assert.equal(bodies[1].status, 200);
  assert.equal(bodies[1].body.channelId, channelId, 'simultaneous reciprocal creation must not duplicate DMs');
  const channel = stream.channel('messaging', channelId!);
  await channel.markRead({ user_id: peer });
  const first = await channel.sendMessage({ id: `qa-${randomUUID()}`, text: 'Disposable local QA first', user_id: owner }, { skip_push: true });
  const newer = await channel.sendMessage({ id: `qa-${randomUUID()}`, text: 'Disposable local QA newer', user_id: owner }, { skip_push: true });
  assert.equal((await stream.getUnreadCount(peer)).total_unread_count, 2);
  await notificationService.notifyUser(peer, { type: 'new_message', title: 'New message', body: 'QA', data: { channelId, messageId: first.message.id }, idempotencyKey: `stream-chat:messaging:${channelId}:${first.message.id}` });
  await notificationService.notifyUser(peer, { type: 'new_message', title: 'New message', body: 'QA', data: { channelId, messageId: newer.message.id }, idempotencyKey: `stream-chat:messaging:${channelId}:${newer.message.id}` });
  await channel.markRead({ user_id: peer, message_id: first.message.id } as Parameters<typeof channel.markRead>[0]);
  assert.equal((await stream.getUnreadCount(peer)).total_unread_count, 1, 'in-flight newer message remains unread on Stream');
  const beforeReceipt = await (await request(peerToken, '/v1/notifications/unread-count')).json();
  assert.equal(beforeReceipt.messageUnreadCount, 2, 'the old Stream-only read leaves the app notification badge stale');
  assert.equal((await request(peerToken, '/v1/notifications/messages/read', { channelId, messageIds: [first.message.id] })).status, 200);
  const persisted = await sql`SELECT data->>'messageId' AS message_id, read_at FROM notifications WHERE mobile_user_id = ${peer} ORDER BY created_at`;
  assert.ok(persisted.find(row => row.message_id === first.message.id)?.read_at);
  assert.equal(persisted.find(row => row.message_id === newer.message.id)?.read_at, null);
  // A fresh query (as after another device/restart) must still see the server cursor.
  assert.equal((await stream.getUnreadCount(peer)).total_unread_count, 1);
  await channel.markRead({ user_id: peer, message_id: newer.message.id } as Parameters<typeof channel.markRead>[0]);
  await request(peerToken, '/v1/notifications/messages/read', { channelId, messageIds: [newer.message.id] });
  assert.equal((await stream.getUnreadCount(peer)).total_unread_count, 0);
  const counts = await (await request(peerToken, '/v1/notifications/unread-count')).json();
  assert.equal(counts.unreadCount, 0);
});
