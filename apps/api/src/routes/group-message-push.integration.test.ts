import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;
if (database) process.env.DATABASE_URL = database;

test('queues group pushes and targets real-time events by current profile access', { skip: !database, timeout: 35_000 }, async t => {
  const [{ db, sql }, { signToken }, { notificationChatPreview, notificationService }, { deliverQueuedGroupMessagePushes, enqueueGroupMessagePush },
    { devicesMobileRoutes, notificationsMobileRoutes }, { groupEventForViewer, publishGroupChange },
    { contentMobileRoutes }, { publishContentEvent }] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('../notifications/NotificationService.js'),
    import('../notifications/groupMessagePush.js'), import('./notifications.js'), import('../realtime/groupEvents.js'),
    import('./content.js'), import('../realtime/contentEvents.js'),
  ]);
  assert.equal(notificationChatPreview('Photo'), 'Photo');
  assert.equal(notificationChatPreview('Shared live location'), 'Shared live location');
  assert.equal(notificationChatPreview('Photo: private caption'), undefined);
  assert.equal(notificationChatPreview('13.0827, 80.2707'), undefined);
  const owner = randomUUID();
  const recipient = randomUUID();
  const muted = randomUUID();
  const removed = randomUUID();
  const outsider = randomUUID();
  const groupId = randomUUID();
  const memberIds = [owner, recipient, muted, removed] as const;
  const accountIds = [...memberIds, outsider];
  t.after(async () => {
    await sql`DELETE FROM group_conversations WHERE id = ${groupId}`;
    await sql`DELETE FROM mobile_users WHERE id IN ${sql(accountIds)}`;
    await sql.end();
  });
  const personal = (id: string) => ({ id, type: 'personal' as const });
  await sql`INSERT INTO mobile_users ${sql(accountIds.map(id => ({ id, phone: id, display_name: 'Knock QA' })))}`;
  await sql`INSERT INTO group_conversations(id, creator_profile_id, creator_profile_type, request_id) VALUES (${groupId}, ${owner}, 'personal', ${randomUUID()})`;
  for (const userId of memberIds) {
    await sql`INSERT INTO group_memberships(group_id, user_id, profile_id, profile_type, profile, role, join_sequence, read_sequence, muted)
      VALUES (${groupId}, ${userId}, ${userId}, 'personal', ${JSON.stringify(personal(userId))}::jsonb, ${userId === owner ? 'admin' : 'member'}, 1, 0, ${userId === muted})`;
  }

  const messageId = randomUUID();
  const enqueue = () => db.transaction(tx => enqueueGroupMessagePush(tx, {
    groupId, messageId, sequence: 1, senderUserId: owner, senderProfileId: owner, senderProfileType: 'personal',
  }));
  await enqueue();
  await enqueue();
  const queued = () => sql<{ id: string; mobile_user_id: string; status: string }[]>`
    SELECT id, mobile_user_id, push_delivery->>'status' AS status FROM notifications WHERE data->>'conversationId' = ${groupId}`;
  const rows = await queued();
  assert.deepEqual(rows.map(row => row.mobile_user_id).sort(), [recipient, removed].sort());
  assert.ok(rows.every(row => row.status === 'queued'));
  const to = (userId: string) => rows.find(row => row.mobile_user_id === userId)!.id;

  const recipientSession = randomUUID();
  const makeToken = async (id: string, sessionId: string) => {
    await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${sessionId}, ${id}, now() + interval '1 hour')`;
    return signToken({ sub: id, sid: sessionId, name: 'QA', email: '', roles: [], kind: 'mobile' });
  };
  const [recipientToken, removedToken, outsiderToken] = await Promise.all([
    makeToken(recipient, recipientSession), makeToken(removed, randomUUID()), makeToken(outsider, randomUUID()),
  ]);
  const app = new Hono().route('/v1/notifications', notificationsMobileRoutes)
    .route('/v1/devices', devicesMobileRoutes).route('/v1/content', contentMobileRoutes);
  const request = (token: string, path: string, body?: object) => app.request(`/v1/${path}`, {
    method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const lookup = (token: string, id: string) => request(token, `notifications/${id}`);
  const visible = await lookup(recipientToken, to(recipient));
  assert.equal(visible.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual((await visible.json()).data, { kind: 'group_message', conversationId: groupId, viewerProfile: personal(recipient) });
  assert.equal((await lookup(outsiderToken, to(recipient))).status, 404);
  const unread = await request(recipientToken, 'notifications/unread-count');
  assert.deepEqual(await unread.json(), { unreadCount: 0, messageUnreadCount: 0, activityUnreadCount: 0 });
  assert.deepEqual((await (await request(recipientToken, 'notifications')).json()).notifications, []);

  await sql`UPDATE group_memberships SET read_sequence = 1 WHERE group_id = ${groupId} AND user_id = ${recipient}`;
  await sql`UPDATE group_memberships SET left_at = now(), leave_sequence = 1 WHERE group_id = ${groupId} AND user_id = ${removed}`;
  await deliverQueuedGroupMessagePushes();
  assert.deepEqual((await queued()).map(row => row.status), ['suppressed', 'suppressed']);
  assert.deepEqual((await (await lookup(removedToken, to(removed))).json()).data, { kind: 'group_unavailable' });

  const event = {
    accounts: [{ userId: recipient, profileId: recipient, profileType: 'personal' as const }],
    revoked: [{ userId: removed, profileId: removed, profileType: 'personal' as const, groupId }],
  };
  assert.equal(await groupEventForViewer(outsider, personal(outsider), event), null);
  assert.equal(await groupEventForViewer(outsider, personal(recipient), event), null);
  assert.deepEqual(await groupEventForViewer(recipient, personal(recipient), event), {
    type: 'group.changed', groupProfile: personal(recipient),
  });
  assert.deepEqual(await groupEventForViewer(removed, personal(removed), event), {
    type: 'group.changed', groupProfile: personal(removed), revokedGroupId: groupId,
  });

  const connect = async (token: string) => {
    const response = await request(token, 'content/stream');
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    const frame = async () => {
      while (!buffered.includes('\n\n')) {
        const { value, done } = await reader.read();
        assert.equal(done, false);
        buffered += decoder.decode(value, { stream: true });
      }
      const end = buffered.indexOf('\n\n');
      const next = buffered.slice(0, end);
      buffered = buffered.slice(end + 2);
      return next;
    };
    t.after(async () => { await reader.cancel(); });
    assert.match(await frame(), /event: ready/);
    return frame;
  };
  const [removedFrame, outsiderFrame] = await Promise.all([connect(removedToken), connect(outsiderToken)]);
  await publishGroupChange(event);
  await publishContentEvent({ type: 'social.changed', postId: 'qa', format: 'clip', publisherProfileType: 'personal', publisherProfileId: outsider, at: new Date().toISOString(), affectedUserIds: [outsider] });
  const rawRevocation = await removedFrame();
  assert.match(rawRevocation, /event: group.changed/);
  assert.match(rawRevocation, new RegExp(groupId));
  assert.match(await outsiderFrame(), /event: social.changed/);

  await sql`INSERT INTO group_memberships(group_id, user_id, profile_id, profile_type, profile, join_sequence, read_sequence)
      VALUES (${groupId}, ${removed}, ${removed}, 'personal', ${JSON.stringify(personal(removed))}::jsonb, 2, 1)`;
  assert.deepEqual((await (await lookup(removedToken, to(removed))).json()).data, { kind: 'group_unavailable' });
  assert.deepEqual(await groupEventForViewer(removed, personal(removed), event), {
    type: 'group.changed', groupProfile: personal(removed),
  });

  const freshMessage = { groupId, messageId: randomUUID(), sequence: 2, senderUserId: owner, senderProfileId: owner, senderProfileType: 'personal' as const };
  await assert.rejects(db.transaction(async tx => {
    await enqueueGroupMessagePush(tx, freshMessage);
    throw new Error('abort simulated send');
  }), /abort simulated send/);
  assert.equal((await queued()).length, 2);
  await db.transaction(tx => enqueueGroupMessagePush(tx, freshMessage));
  await deliverQueuedGroupMessagePushes();
  assert.deepEqual((await queued()).map(row => row.status).sort(), ['no_devices', 'no_devices', 'suppressed', 'suppressed']);

  // Legacy device credentials still receive direct pushes. Only an updated
  // app that advertises the capability can receive a group notification.
  const oldDevice = `qa-old-${randomUUID()}`;
  const newDevice = `qa-new-${randomUUID()}`;
  assert.equal((await request(recipientToken, 'devices', { token: oldDevice, platform: 'android' })).status, 200);
  assert.equal((await request(recipientToken, 'devices', { token: newDevice, platform: 'ios', supportsGroupChat: true })).status, 200);
  assert.equal((await notificationService.getUserDeviceTokens(recipient)).length, 2);
  assert.deepEqual((await notificationService.getUserDeviceTokens(recipient, true)).map(device => device.token), [newDevice]);
});
