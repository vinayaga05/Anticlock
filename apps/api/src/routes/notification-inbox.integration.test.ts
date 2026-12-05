import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { NotificationListResponseSchema } from '@anticlock/contracts';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;
if (database) process.env.DATABASE_URL = database;

test('the activity inbox shows only current authorized follow request actions', { skip: !database }, async t => {
  process.env.STREAM_API_KEY = '';
  process.env.STREAM_API_SECRET = '';
  const [{ sql }, { signToken }, { notificationsMobileRoutes }, { profileFollowRoutes }, { mediaService }] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('./notifications.js'), import('./profile-follows.js'), import('../media/MediaService.js'),
  ]);

  const recipient = randomUUID();
  const sender = randomUUID();
  const actor = { id: sender, type: 'personal' } as const;
  const target = { id: recipient, type: 'personal' } as const;
  const oldRequest = randomUUID();
  const requestId = randomUUID();
  const actionNotice = randomUUID();
  const oldNotice = randomUUID();
  const photo = 'https://media.example.test/current-avatar.png';

  t.after(async () => {
    await sql`DELETE FROM profile_blocks WHERE (blocker_profile_id = ${recipient} AND blocked_profile_id = ${sender})
      OR (blocker_profile_id = ${sender} AND blocked_profile_id = ${recipient})`;
    await sql`DELETE FROM profile_follows WHERE follower_profile_id = ${sender} AND followed_profile_id = ${recipient}`;
    await sql`DELETE FROM mobile_users WHERE id IN (${recipient}, ${sender})`;
    await sql.end();
  });

  await sql`INSERT INTO mobile_users(id, phone, display_name, avatar_url, is_private)
    VALUES (${recipient}, ${recipient}, 'Recipient', null, true), (${sender}, ${sender}, 'Current name', ${photo}, true)`;
  const signIn = async (userId: string) => {
    const sid = randomUUID();
    await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${sid}, ${userId}, now() + interval '1 hour')`;
    return signToken({ sub: userId, sid, name: 'QA', email: '', roles: [], kind: 'mobile' });
  };
  const [recipientToken, senderToken] = await Promise.all([signIn(recipient), signIn(sender)]);
  const app = new Hono().route('/v1/notifications', notificationsMobileRoutes).route('/v1/profile-follows', profileFollowRoutes);
  const request = (token: string, path: string, body?: object) => app.request(path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const read = async (token = recipientToken) => {
    const response = await request(token, '/v1/notifications');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return NotificationListResponseSchema.parse(await response.json()).notifications;
  };
  const decide = (action: 'accept' | 'reject', id: string, token = recipientToken) =>
    request(token, `/v1/profile-follows/requests/personal/${recipient}/${action}`, { ...actor, requestId: id });

  await sql`INSERT INTO profile_follows(id, follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status)
    VALUES (${requestId}, ${sender}, 'personal', ${recipient}, 'personal', 'pending')`;
  const payload = (id: string) => JSON.stringify({ followerProfile: actor, followedProfile: target, followRequestId: id });
  await sql`INSERT INTO notifications(id, mobile_user_id, type, title, body, data, created_at)
    VALUES (${actionNotice}, ${recipient}, 'follow_request', 'Follow request', 'Old snapshot', ${payload(requestId)}::jsonb, now()),
           (${oldNotice}, ${recipient}, 'follow_request', 'Follow request', 'Old snapshot', ${payload(oldRequest)}::jsonb, now() - interval '1 day')`;

  const [current, older] = await read();
  assert.equal(current.actor?.displayName, 'Current name');
  assert.equal(current.actor?.avatarUrl, photo);
  assert.deepEqual(current.followRequest, { status: 'pending', id: requestId, target });
  assert.deepEqual(older.followRequest, { status: 'unavailable' });
  assert.deepEqual(await read(senderToken), []);
  assert.equal((await decide('accept', requestId, senderToken)).status, 403);
  assert.equal((await decide('accept', oldRequest)).status, 404);
  assert.equal((await decide('reject', oldRequest)).status, 404);

  await sql`INSERT INTO profile_blocks(blocker_profile_id, blocker_profile_type, blocked_profile_id, blocked_profile_type)
    VALUES (${recipient}, 'personal', ${sender}, 'personal')`;
  const [blocked] = await read();
  assert.equal(blocked.actor, null);
  assert.equal(blocked.followRequest, undefined);
  assert.equal(blocked.body.includes('Old snapshot'), false);
  await sql`DELETE FROM profile_blocks WHERE blocker_profile_id = ${recipient} AND blocked_profile_id = ${sender}`;

  assert.equal((await decide('accept', requestId)).status, 200);
  const [confirmed] = await read();
  assert.deepEqual(confirmed.followRequest, { status: 'accepted' });
  assert.equal((await decide('reject', requestId)).status, 404);

  // Merely listing an eligible action never contacts Stream.
  process.env.STREAM_API_KEY = 'test-key';
  process.env.STREAM_API_SECRET = 'test-secret';
  const [followAccepted] = await read(senderToken);
  assert.deepEqual(followAccepted.messagingViewer, actor);
  await sql`UPDATE mobile_users SET allow_messages = false WHERE id = ${recipient}`;
  const [messagesDisabled] = await read(senderToken);
  assert.equal(messagesDisabled.messagingViewer, undefined);
  process.env.STREAM_API_KEY = '';
  process.env.STREAM_API_SECRET = '';

  const postId = randomUUID();
  const likeNotice = randomUUID();
  const imageId = randomUUID();
  const liked = { kind: 'content_post_like', postId, format: 'flash', actorProfile: actor, recipientProfile: target, viewerProfile: target };
  const destination = { kind: 'content_post_like', postId, format: 'flash', viewerProfile: target };
  const thumbnail = 'https://media.example.test/approved-image.png';
  const preview = t.mock.method(mediaService, 'getAuthorizedContentDeliveryUrl', async () => thumbnail);
  await sql`INSERT INTO content_posts(id, created_by_mobile_user_id, author_mobile_user_id, format, media_type, media_ids, duplicate_cluster_id, visibility)
    VALUES (${postId}, ${recipient}, ${recipient}, 'flash', 'image', ${JSON.stringify([imageId])}::jsonb, ${postId}, 'followers')`;
  await sql`INSERT INTO notifications(id, mobile_user_id, type, title, body, data, created_at)
    VALUES (${likeNotice}, ${recipient}, 'content_post_like', 'Post like', 'Someone liked your post.', ${JSON.stringify(liked)}::jsonb, now())`;

  const like = async () => (await read()).find(row => row.id === likeNotice)!;
  const privateLike = await like();
  assert.deepEqual(privateLike.data, destination);
  assert.equal(privateLike.actor, undefined);
  assert.equal(privateLike.contentPreviewUrl, thumbnail);
  assert.deepEqual(preview.mock.calls[0]?.arguments, [imageId, 'image']);
  assert.equal((await request(senderToken, `/v1/notifications/${likeNotice}`)).status, 404);

  await sql`UPDATE mobile_users SET is_private = false WHERE id = ${sender}`;
  assert.equal((await like()).actor?.id, sender);
  const detail = await (await request(recipientToken, `/v1/notifications/${likeNotice}`)).json();
  assert.deepEqual(detail.data, destination);

  await sql`INSERT INTO profile_blocks(blocker_profile_id, blocker_profile_type, blocked_profile_id, blocked_profile_type)
    VALUES (${sender}, 'personal', ${recipient}, 'personal')`;
  const hidden = await like();
  assert.equal(hidden.data, null);
  assert.equal(hidden.actor, null);
  assert.equal(hidden.contentPreviewUrl, undefined);
  await sql`DELETE FROM profile_blocks WHERE blocker_profile_id = ${sender} AND blocked_profile_id = ${recipient}`;
  await sql`UPDATE content_posts SET status = 'removed' WHERE id = ${postId}`;
  assert.equal((await like()).data, null);
  const removed = await (await request(recipientToken, `/v1/notifications/${likeNotice}`)).json();
  assert.equal(removed.data, null);
  assert.equal(removed.contentPreviewUrl, undefined);
});
