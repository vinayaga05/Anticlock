import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';
import { Messaging, type Message } from 'firebase-admin/messaging';

const database = process.env.TEST_DATABASE_URL;
if (database) process.env.DATABASE_URL = database;

test('notification delivery, Stream retries, account isolation and pagination', { skip: !database }, async t => {
  const owner = randomUUID();
  const sender = randomUUID();
  const sessionId = randomUUID();
  const senderSession = randomUUID();
  const cloudCalls: Message[][] = [];
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { format: 'pem', type: 'pkcs8' }, publicKeyEncoding: { format: 'pem', type: 'spki' } });
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    project_id: 'test-only', client_email: 'fcm@test-only.iam.gserviceaccount.com', private_key: privateKey,
  });
  process.env.STREAM_API_KEY = 'stream-notifications-test';
  process.env.STREAM_API_SECRET = 'local-test-webhook-secret';
  t.mock.method(Messaging.prototype, 'sendEach', async (messages: Message[]) => {
    cloudCalls.push(messages);
    const responses = messages.map(message => 'token' in message && message.token === 'invalid-token'
      ? { success: false, error: { code: 'messaging/registration-token-not-registered' } }
      : { success: true });
    const successCount = responses.filter(response => response.success).length;
    return { successCount, failureCount: responses.length - successCount, responses };
  });

  const [{ sql }, { signToken }, { revokeMobileSession }, routes, { streamChatNotificationRoutes }] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('../lib/mobileSessions.js'),
    import('./notifications.js'), import('./stream-chat-notifications.js'),
  ]);
  t.after(async () => {
    await sql`DELETE FROM profile_follows WHERE follower_profile_id = ${sender} AND followed_profile_id = ${owner}`;
    await sql`DELETE FROM mobile_users WHERE id IN (${owner}, ${sender})`;
    await sql.end();
  });
  await sql`INSERT INTO mobile_users(id, phone, display_name) VALUES (${owner}, ${owner}, 'Owner'), (${sender}, ${sender}, 'Sender')`;
  await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${sessionId}, ${owner}, now() + interval '1 day'), (${senderSession}, ${sender}, now() + interval '1 day')`;
  const ownerToken = await signToken({ sub: owner, sid: sessionId, name: 'Owner', email: '', roles: [], kind: 'mobile' });
  const senderToken = await signToken({ sub: sender, sid: senderSession, name: 'Sender', email: '', roles: [], kind: 'mobile' });
  const adminToken = await signToken({ sub: randomUUID(), name: 'Admin', email: '', roles: [], permissions: ['catalog.read', 'catalog.write'], kind: 'admin' });
  const app = new Hono().route('/v1/notifications', routes.notificationsMobileRoutes)
    .route('/v1/devices', routes.devicesMobileRoutes)
    .route('/admin/notifications', routes.notificationsAdminRoutes)
    .route('/webhooks/stream/chat', streamChatNotificationRoutes);

  const request = (token: string, path: string, method = 'GET', data?: object) =>
    app.request(path, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined,
    });
  for (const token of ['old-token', 'invalid-token']) {
    assert.equal((await request(ownerToken, '/v1/devices', 'POST', { token, platform: 'android' })).status, 200);
  }
  assert.equal((await request(ownerToken, '/v1/devices', 'POST', { token: 'good-token', previousToken: 'old-token', platform: 'android' })).status, 200);

  const event = JSON.stringify({
    type: 'message.new', cid: 'messaging:profile-test',
    message: { id: 'message-id', type: 'regular', user: { id: sender }, text: 'Private text' },
    members: [{ user_id: sender }, { user_id: owner }],
  });
  const signature = createHmac('sha256', process.env.STREAM_API_SECRET!).update(event).digest('hex');
  const webhook = (value: string) => app.request('/webhooks/stream/chat', {
    method: 'POST', headers: { 'X-Signature': value, 'X-Api-Key': process.env.STREAM_API_KEY! }, body: event,
  });
  assert.equal((await webhook('00'.repeat(32))).status, 401);
  assert.equal((await webhook(signature)).status, 200);
  assert.equal((await webhook(signature)).status, 200);
  assert.equal(cloudCalls.length, 1);
  assert.equal(cloudCalls[0].length, 2);
  assert.equal(cloudCalls[0][0].android?.notification?.channelId, 'messages');
  assert.equal(JSON.stringify(cloudCalls).includes('Private text'), false);
  assert.deepEqual(Object.keys(cloudCalls[0][0].data!).sort(), ['entityId', 'notificationId', 'type']);
  const id = cloudCalls[0][0].data!.notificationId;
  const count = async (token: string) => (await (await request(token, '/v1/notifications/unread-count')).json()).unreadCount;
  assert.equal(await count(ownerToken), 1);
  assert.equal(await count(senderToken), 0);
  assert.equal((await request(senderToken, `/v1/notifications/${id}`)).status, 404);
  const detail = await (await request(ownerToken, `/v1/notifications/${id}`)).json();
  assert.equal(detail.data.channelId, 'profile-test');
  assert.equal((await request(ownerToken, `/v1/notifications/${id}/read`, 'POST')).status, 200);
  assert.equal((await request(ownerToken, `/v1/notifications/${id}/read`, 'POST')).status, 200);
  assert.equal(await count(ownerToken), 0);
  const devices = await (await request(ownerToken, '/v1/devices')).json();
  assert.deepEqual(devices.tokens.map((device: { token: string }) => device.token), ['good-token']);
  const recent = await (await request(adminToken, `/admin/notifications/recent?userId=${owner}`)).json();
  assert.equal(recent.notifications[0].pushDelivery.status, 'partial');

  await sql`INSERT INTO notifications(mobile_user_id, type, title, body, created_at)
    VALUES (${owner}, 'system', 'One', '', '2026-01-01T00:00:00.123456Z'),
           (${owner}, 'system', 'Two', '', '2026-01-01T00:00:00.123456Z')`;
  const page = await (await request(ownerToken, '/v1/notifications?limit=2')).json();
  assert.equal(page.notifications.length, 2);
  const next = await (await request(ownerToken, '/v1/notifications?limit=2&cursor=' + encodeURIComponent(page.nextCursor))).json();
  assert.equal(next.notifications.length, 1);
  assert.notEqual(page.notifications[1].id, next.notifications[0].id);
  assert.equal((await (await request(ownerToken, '/v1/notifications/read-all', 'POST')).json()).count, 2);

  const { profileFollowService } = await import('../social/ProfileFollowService.js');
  await profileFollowService.updatePrivacy(owner, { id: owner, type: 'personal' }, { isPrivate: true });
  await profileFollowService.follow(sender, {
    followerProfileId: sender, followerProfileType: 'personal',
    followedProfileId: owner, followedProfileType: 'personal',
  });
  assert.equal(cloudCalls[1][0].data?.type, 'follow_request');
  assert.equal(cloudCalls[1][0].android?.notification?.channelId, 'activity');

  const { bookingService } = await import('../booking/BookingService.js');
  const bookingId = randomUUID();
  const providerId = randomUUID();
  await sql`INSERT INTO providers(id, mobile_user_id, name) VALUES (${providerId}, ${sender}, 'Test provider')`;
  await sql`INSERT INTO provider_memberships(provider_id, mobile_user_id, role) VALUES (${providerId}, ${sender}, 'owner')`;
  await sql`INSERT INTO bookings(id, mobile_user_id, provider_id, category, service_mode, starts_at, detail)
    VALUES (${bookingId}, ${owner}, ${providerId}, 'home', 'in_person', now() + interval '7 days', '{}')`;
  await bookingService.actOnProviderBooking(sender, providerId, bookingId, { action: 'accept' });
  assert.equal(cloudCalls[2][0].data?.type, 'booking_confirmed');
  assert.equal(cloudCalls[2][0].data?.entityId, bookingId);
  assert.equal(cloudCalls[2][0].android?.notification?.channelId, 'bookings');
  const bookingNotification = await (await request(ownerToken, `/v1/notifications/${cloudCalls[2][0].data?.notificationId}`)).json();
  assert.equal(bookingNotification.data.bookingId, bookingId);
  assert.equal(await count(ownerToken), 2);

  await revokeMobileSession(owner, sessionId);
  const sendTest = await (await request(adminToken, '/admin/notifications/send-test', 'POST', {
    userId: owner, title: 'Saved after logout', body: 'Test',
  })).json();
  assert.equal(sendTest.pushSent, false);
  assert.equal(cloudCalls.length, 3);
});
