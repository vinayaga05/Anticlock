import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;
if (database) process.env.DATABASE_URL = database;

test('chat receipts are account, channel and message scoped, durable, and safe before delayed webhooks', { skip: !database }, async t => {
  const [{ sql }, { signToken }, { notificationService }, { notificationsMobileRoutes }] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('../notifications/NotificationService.js'), import('./notifications.js'),
  ]);
  const owner = randomUUID();
  const other = randomUUID();
  const sessionId = randomUUID();
  const otherSession = randomUUID();
  t.after(async () => { await sql`DELETE FROM mobile_users WHERE id IN (${owner}, ${other})`; await sql.end(); });
  await sql`INSERT INTO mobile_users(id, phone, display_name) VALUES (${owner}, ${owner}, 'Chat QA Owner'), (${other}, ${other}, 'Chat QA Other')`;
  await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${sessionId}, ${owner}, now() + interval '1 day'), (${otherSession}, ${other}, now() + interval '1 day')`;
  const token = await signToken({ sub: owner, sid: sessionId, name: 'Owner', email: '', roles: [], kind: 'mobile' });
  const otherToken = await signToken({ sub: other, sid: otherSession, name: 'Other', email: '', roles: [], kind: 'mobile' });
  const app = new Hono().route('/v1/notifications', notificationsMobileRoutes);
  const request = (bearer: string, path: string, body?: object) => app.request(path, {
    method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const read = (bearer: string, channelId: string, messageIds: string[]) => request(bearer, '/v1/notifications/messages/read', { channelId, messageIds });
  const notify = (user: string, channelId: string, messageId: string) => notificationService.notifyUser(user, {
    type: 'new_message', title: 'New message', body: 'Open the conversation.', data: { channelId, messageId }, idempotencyKey: `stream-chat:messaging:${channelId}:${messageId}`,
  });
  const first = await notify(owner, 'chat-a', 'first');
  const newer = await notify(owner, 'chat-a', 'newer');
  const otherChat = await notify(owner, 'chat-b', 'first');
  const otherAccount = await notify(other, 'chat-a', 'first');
  await notificationService.notifyUser(owner, { type: 'system', title: 'Activity', body: '' });
  assert.equal((await read(token, 'chat-a', ['first'])).status, 200);
  assert.equal((await read(token, 'chat-a', ['first'])).status, 200);
  const record = async (id: string) => (await sql`SELECT read_at FROM notifications WHERE id = ${id}`)[0]?.read_at;
  assert.ok(await record(first.notificationId));
  assert.equal(await record(newer.notificationId), null, 'newer unseen message survives read acknowledgement');
  assert.equal(await record(otherChat.notificationId), null, 'another conversation stays unread');
  assert.equal(await record(otherAccount.notificationId), null, 'another account stays unread');
  const counts = await (await request(token, '/v1/notifications/unread-count')).json();
  assert.deepEqual(counts, { unreadCount: 3, messageUnreadCount: 2, activityUnreadCount: 1 });
  assert.equal((await (await read(otherToken, 'chat-a', ['first'])).json()).count, 1);

  await read(token, 'chat-a', ['late']);
  const delayed = await notify(owner, 'chat-a', 'late');
  assert.ok(await record(delayed.notificationId), 'receipt survives until a delayed webhook creates the record');
  assert.equal(delayed.pushSent, false);
  assert.deepEqual(await notify(owner, 'chat-a', 'late'), { notificationId: delayed.notificationId, pushSent: false });

  for (let index = 0; index < 5; index += 1) {
    const message = `racing-${index}`;
    const [created, receipt] = await Promise.all([notify(owner, 'chat-race', message), read(token, 'chat-race', [message])]);
    assert.equal(receipt.status, 200);
    assert.ok(await record(created.notificationId));
  }
  assert.equal((await request(token, '/v1/notifications/messages/read', { channelId: 'messaging:bad', messageIds: ['x'] })).status, 400);
  assert.equal((await request(token, '/v1/notifications/messages/read', { channelId: 'chat-a', messageIds: [] })).status, 400);
  const durable = await sql`SELECT message_id FROM message_notification_reads WHERE mobile_user_id = ${owner} AND channel_id = 'chat-a' ORDER BY message_id`;
  assert.deepEqual(durable.map(row => row.message_id), ['first', 'late']);
});
