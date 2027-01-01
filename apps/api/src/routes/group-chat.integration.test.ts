import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { test } from 'node:test';
import {
  CHAT_VOICE_WAVEFORM_BARS,
  chatAttachmentSchema,
  decodeMessageReactionEmoji,
  encodeMessageReactionEmoji,
  groupMessageReactionSummarySchema,
  groupMessageReactionTypeSchema,
} from '@anticlock/contracts';
import { Hono } from 'hono';

const enabled = Boolean(process.env.TEST_DATABASE_URL);
if (enabled) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

function voiceFixture() {
  const sampleRate = 8_000;
  const samples = sampleRate * 2;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); // PCM
  bytes.writeUInt16LE(1, 22); // Mono
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  for (let sample = 0; sample < samples; sample++) {
    const amplitude = sample < sampleRate ? 2_000 : 12_000;
    bytes.writeInt16LE(sample % 20 < 10 ? amplitude : -amplitude, 44 + sample * 2);
  }
  return new File([bytes], 'voice-note.wav', { type: 'audio/wav' });
}

test('group reaction contracts accept legacy IDs and complete Unicode emoji sequences', () => {
  for (const emoji of ['🚀', '👍🏽', '🧑🏾‍🚀', '🏳️‍🌈', '🇮🇳', '#️⃣']) {
    const id = encodeMessageReactionEmoji(emoji);
    assert.equal(decodeMessageReactionEmoji(id), emoji);
    assert.deepEqual(groupMessageReactionSummarySchema.parse({
      counts: { love: 1, [id]: 2 }, viewerReaction: id,
    }), { counts: { love: 1, [id]: 2 }, viewerReaction: id });
  }

  for (const id of ['U+0041', 'U+1f680', 'U+01F680', 'U+D800', 'U+110000', 'U+1F680-U+1F680']) {
    assert.equal(groupMessageReactionTypeSchema.safeParse(id).success, false, id);
  }
});

test('private group lifecycle, membership boundaries, concurrency, attachments, and push records', { skip: !enabled, timeout: 60_000 }, async t => {
  const storage = await mkdtemp(joinPath(tmpdir(), 'knock-group-chat-test-'));
  process.env.MEDIA_STORAGE = 'local';
  process.env.MEDIA_LOCAL_DIR = storage;
  t.after(() => rm(storage, { recursive: true, force: true }));
  const [{ sql }, { signToken }, { groupChatRoutes }, { subscribeContentEvents }, { groupNotificationDataForViewer }, { chatSharingRoutes }] = await Promise.all([
    import('../db/client.js'),
    import('../lib/auth.js'),
    import('./group-chat.js'),
    import('../realtime/contentEvents.js'),
    import('../notifications/groupMessagePush.js'),
    import('./chat-sharing.js'),
  ]);
  const app = new Hono().route('/v1/messages/groups', groupChatRoutes).route('/v1/messages/sharing', chatSharingRoutes);
  const [owner, peer, invitee, outsider, extra] = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];
  const ids = [owner, peer, invitee, outsider, extra];
  const businessId = randomUUID();
  const groupPrefix = '/v1/messages/groups';
  const oldLimit = process.env.KNOCK_GROUP_CHAT_MEMBER_LIMIT;
  const oldCreation = process.env.KNOCK_GROUP_CHAT_CREATE_ENABLED;
  const oldAllowlist = process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST;
  delete process.env.KNOCK_GROUP_CHAT_CREATE_ENABLED;
  process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST = owner;
  process.env.KNOCK_GROUP_CHAT_MEMBER_LIMIT = '4';
  const events: Parameters<Parameters<typeof subscribeContentEvents>[0]>[0][] = [];
  const unsubscribe = subscribeContentEvents(event => events.push(event));

  t.after(async () => {
    unsubscribe();
    for (const [key, value] of Object.entries({
      KNOCK_GROUP_CHAT_CREATE_ENABLED: oldCreation,
      KNOCK_GROUP_CHAT_CREATE_ALLOWLIST: oldAllowlist,
      KNOCK_GROUP_CHAT_MEMBER_LIMIT: oldLimit,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await sql`DELETE FROM group_conversations WHERE creator_profile_id IN ${sql([...ids, businessId])}`;
    await sql`DELETE FROM group_attachments WHERE owner_user_id IN ${sql(ids)}`;
    await sql`DELETE FROM profile_follows WHERE follower_profile_id IN ${sql([...ids, businessId])} OR followed_profile_id IN ${sql([...ids, businessId])}`;
    await sql`DELETE FROM profile_blocks WHERE blocker_profile_id IN ${sql(ids)} OR blocked_profile_id IN ${sql(ids)}`;
    await sql`DELETE FROM mobile_users WHERE id IN ${sql(ids)}`;
    await sql.end();
  });

  const profile = (id: string, type: 'personal' | 'business' = 'personal') => ({ id, type });
  const business = profile(businessId, 'business');
  const tokens = new Map<string, string>();
  for (const [index, id] of ids.entries()) {
    const session = randomUUID();
    await sql`INSERT INTO mobile_users(id, phone, display_name) VALUES (${id}, ${id}, ${`Knock test ${index}`})`;
    await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${session}, ${id}, now() + interval '1 hour')`;
    tokens.set(id, await signToken({ sub: id, sid: session, name: 'Knock QA', email: '', roles: [], kind: 'mobile' }));
  }
  const peerAvatarUrl = 'https://example.test/reader.png';
  await sql`UPDATE mobile_users SET avatar_url = ${peerAvatarUrl} WHERE id = ${peer}`;
  await sql`INSERT INTO providers(id, mobile_user_id, name) VALUES (${business.id}, ${owner}, 'Knock QA Store')`;
  await sql`INSERT INTO provider_memberships(provider_id, mobile_user_id, role) VALUES (${business.id}, ${owner}, 'owner'), (${business.id}, ${outsider}, 'content_creator')`;
  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at)
    VALUES (${owner}, 'personal', ${peer}, 'personal', 'accepted', now()), (${business.id}, 'business', ${peer}, 'personal', 'accepted', now())`;

  const auth = (id: string) => ({ Authorization: `Bearer ${tokens.get(id)}` });
  const get = (id: string, path = '', ref = profile(id), query = '') =>
    app.request(`${groupPrefix}${path}?profileId=${ref.id}&profileType=${ref.type}${query}`, { headers: auth(id) });
  const post = (id: string, path: string, input: object, ref = profile(id)) => app.request(groupPrefix + path, {
    method: 'POST', headers: { ...auth(id), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, viewerProfile: ref }),
  });
  const react = (actor: string, groupPath: string, messageId: string, reaction: string | null, ref = profile(actor)) =>
    app.request(`${groupPrefix}${groupPath}/messages/${messageId}/reaction`, {
      method: 'PUT', headers: { ...auth(actor), 'Content-Type': 'application/json' },
      body: JSON.stringify({ reaction, viewerProfile: ref }),
    });
  const data = async (request: Promise<Response>, status = 200) => {
    const response = await request;
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return payload;
  };
  const draft = (name: string) => ({
    requestId: randomUUID(), participants: [profile(peer), profile(invitee)],
    name, message: { clientMessageId: randomUUID(), text: 'Private first message' },
  });
  const upload = async (id: string, file: File) => {
    const form = new FormData();
    form.set('profileId', id); form.set('profileType', 'personal'); form.set('file', file);
    return (await data(app.request(groupPrefix + '/uploads', { method: 'POST', body: form, headers: auth(id) }), 201)).attachment;
  };

  assert.equal((await data(get(owner))).canCreate, true);
  assert.equal((await data(get(outsider))).canCreate, false);
  await data(post(outsider, '', draft('Denied')), 403);
  await data(get(outsider, '', profile(owner)), 403);
  await sql`INSERT INTO profile_blocks(blocker_profile_id, blocker_profile_type, blocked_profile_id, blocked_profile_type) VALUES (${invitee}, 'personal', ${owner}, 'personal')`;
  await data(post(owner, '', draft('Blocked')), 403);
  await sql`DELETE FROM profile_blocks WHERE blocker_profile_id = ${invitee} AND blocked_profile_id = ${owner}`;
  await sql`INSERT INTO mobile_user_blocks(blocker_mobile_user_id, blocked_mobile_user_id) VALUES (${invitee}, ${peer})`;
  await data(post(owner, '', draft('Cannot add a blocked pair')), 403);
  await sql`DELETE FROM mobile_user_blocks WHERE blocker_mobile_user_id = ${invitee} AND blocked_mobile_user_id = ${peer}`;
  await sql`UPDATE mobile_users SET allow_follow_requests = false WHERE id = ${invitee}`;
  await data(post(owner, '', draft('Requests disabled')), 403);
  await sql`UPDATE mobile_users SET allow_follow_requests = true WHERE id = ${invitee}`;
  assert.deepEqual((await data(get(owner))).groups, []);

  const photo = await upload(owner, new File([
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII=', 'base64'),
  ], 'group.png', { type: 'image/png' }));
  const attachment = await upload(owner, new File(['private attachment'], 'private.txt', { type: 'text/plain' }));
  const albumFile = new File([
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII=', 'base64'),
  ], 'album.png', { type: 'image/png' });
  const albumRequest = { uploadId: randomUUID(), viewerProfile: profile(owner), name: albumFile.name, mimeType: albumFile.type, size: albumFile.size, kind: 'image' };
  const allocateUpload = (input = albumRequest) => data(app.request('/v1/messages/sharing/uploads', {
    method: 'POST', headers: { ...auth(owner), 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }));
  const albumUpload = await allocateUpload();
  assert.deepEqual(await allocateUpload(), albumUpload, 'retry reserves the same staged file');
  assert.equal(albumUpload.attachment, null);
  const uploadBody = new FormData();
  uploadBody.set('file', albumFile);
  const uploadPath = `/v1/messages/sharing/uploads/${albumUpload.id}/content?profileId=${owner}&profileType=personal`;
  await data(app.request(uploadPath, { method: 'PUT', headers: auth(outsider), body: uploadBody }), 403);
  const albumPart = (await data(app.request(uploadPath, { method: 'PUT', headers: auth(owner), body: uploadBody }))).attachment;
  assert.equal((await allocateUpload()).attachment.id, albumPart.id, 'finalized upload can be recovered without transferring bytes again');
  const voiceFile = voiceFixture();
  const voiceUpload = await allocateUpload({
    ...albumRequest, uploadId: randomUUID(), name: voiceFile.name,
    mimeType: voiceFile.type, size: voiceFile.size, kind: 'voice_note',
  });
  const voiceBody = new FormData();
  voiceBody.set('file', voiceFile);
  const voicePart = chatAttachmentSchema.parse((await data(app.request(
    `/v1/messages/sharing/uploads/${voiceUpload.id}/content?profileId=${owner}&profileType=personal`,
    { method: 'PUT', headers: auth(owner), body: voiceBody },
  ))).attachment);
  assert.equal(voicePart.kind, 'voice_note');
  const waveform = voicePart.waveform;
  assert.ok(waveform && waveform.length <= CHAT_VOICE_WAVEFORM_BARS, 'upload returns a bounded waveform');
  const split = Math.floor(waveform.length / 2);
  assert.ok(split > 0 && Math.max(...waveform.slice(0, split)) < Math.min(...waveform.slice(split)),
    'the louder half of the real sample produces taller waveform bars');
  const creation = draft('Private workshop');
  Object.assign(creation.message, {
    attachmentIds: [albumPart.id, attachment.id, voicePart.id], attachmentCaptions: { [albumPart.id]: 'First group photo' },
  });
  const createPayload = { ...creation, photoId: photo.id };
  const [first, retry] = await Promise.all([data(post(owner, '', createPayload)), data(post(owner, '', createPayload))]);
  assert.equal(retry.group.id, first.group.id);
  assert.equal(retry.message.id, first.message.id);
  assert.equal(first.group.role, 'admin');
  assert.equal(first.group.members.length, 2);
  assert.equal(first.group.pendingInvites.length, 1);
  assert.equal(first.group.photo.id, photo.id);
  assert.deepEqual(first.message.attachments.map((file: { id: string }) => file.id), [albumPart.id, attachment.id, voicePart.id]);
  assert.equal(first.message.attachments[0].caption, 'First group photo');
  const id = '/' + first.group.id;
  const groupId = first.group.id as string;
  const readerPath = (messageId: string) => id + '/messages/' + messageId + '/readers';
  const peerReader = { ...profile(peer), displayName: 'Knock test 1', handle: null, avatarUrl: peerAvatarUrl };
  const inviteeReader = { ...profile(invitee), displayName: 'Knock test 2', handle: null, avatarUrl: null };
  assert.deepEqual(await data(get(owner, readerPath(first.message.id))), { readers: [] });
  await data(get(peer, readerPath(first.message.id)), 404);
  await data(get(invitee, readerPath(first.message.id)), 404);
  await data(get(outsider, readerPath(first.message.id), profile(owner)), 403);
  const notifications = await sql`SELECT mobile_user_id, data FROM notifications WHERE data->>'conversationId' = ${groupId}`;
  assert.deepEqual(notifications.map(row => row.mobile_user_id), [peer], 'only the active non-sender is queued');
  const memberMessage = (await data(get(peer, id + '/messages'))).messages[0];
  assert.equal(memberMessage.id, first.message.id);
  assert.deepEqual(chatAttachmentSchema.parse(memberMessage.attachments[2]).waveform, waveform,
    'the stored waveform is returned unchanged to another authorized member');
  assert.equal((await data(get(peer, id + '/shared'))).items[0].attachments[0].id, albumPart.id);
  await data(get(invitee, id + '/shared'), 404);
  const albumBytes = await get(peer, id + '/media/' + albumPart.id);
  assert.equal(albumBytes.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await albumBytes.arrayBuffer()), Buffer.from(await albumFile.arrayBuffer()));
  await data(get(outsider, id + '/media/' + albumPart.id), 404);
  assert.equal((await data(get(peer, '/unread'))).unreadCount, 1);
  await data(get(invitee, id + '/messages'), 404);
  await data(get(outsider, id), 404);
  const reactionQuery = '&messageId=' + first.message.id;
  const noReactions = { counts: {}, viewerReaction: null };
  assert.deepEqual((await data(get(peer, id + '/reactions', profile(peer), reactionQuery))).reactions[first.message.id], noReactions);
  await data(react(outsider, id, first.message.id, 'love'), 404);
  await data(react(outsider, id, first.message.id, 'love', profile(peer)), 403);
  await data(get(invitee, id + '/reactions', profile(invitee), reactionQuery), 404);
  await data(react(peer, id, first.message.id, 'unsupported'), 400);
  await data(react(peer, id, first.message.id, 'U+0041'), 400);
  const astronaut = encodeMessageReactionEmoji('🧑🏾‍🚀');
  await data(react(outsider, id, first.message.id, astronaut), 404);

  const [peerReaction, retriedReaction] = await Promise.all([
    data(react(peer, id, first.message.id, 'love')),
    data(react(peer, id, first.message.id, 'love')),
  ]);
  assert.deepEqual(peerReaction, { reaction: { counts: { love: 1 }, viewerReaction: 'love' } });
  assert.deepEqual(retriedReaction, peerReaction, 'duplicate writes do not increment the count');
  assert.deepEqual((await data(get(owner, id + '/messages'))).messages[0].reactions, {
    counts: { love: 1 }, viewerReaction: null,
  });
  assert.deepEqual(await data(react(owner, id, first.message.id, 'love')), {
    reaction: { counts: { love: 2 }, viewerReaction: 'love' },
  });
  assert.deepEqual(await data(react(peer, id, first.message.id, 'laugh')), {
    reaction: { counts: { love: 1, laugh: 1 }, viewerReaction: 'laugh' },
  });
  assert.deepEqual(await data(react(peer, id, first.message.id, astronaut)), {
    reaction: { counts: { love: 1, [astronaut]: 1 }, viewerReaction: astronaut },
  });
  assert.deepEqual((await data(get(owner, id + '/messages'))).messages[0].reactions, {
    counts: { love: 1, [astronaut]: 1 }, viewerReaction: 'love',
  });
  assert.deepEqual(await data(react(peer, id, first.message.id, null)), {
    reaction: { counts: { love: 1 }, viewerReaction: null },
  });
  assert.deepEqual(await data(react(owner, id, first.message.id, null)), { reaction: noReactions });
  assert.deepEqual((await data(get(peer, id + '/reactions', profile(peer), reactionQuery))).reactions[first.message.id], noReactions);
  assert.equal((await data(get(peer, '/unread'))).unreadCount, 1, 'reactions do not count as messages');
  assert.equal((await get(peer, id + '/media/' + attachment.id)).headers.get('Cache-Control'), 'private, no-store');
  assert.equal(await (await get(peer, id + '/media/' + attachment.id)).text(), 'private attachment');
  assert.equal((await get(invitee, id + '/media/' + photo.id)).status, 404);
  assert.equal((await get(outsider, id + '/media/' + attachment.id)).status, 404);
  assert.equal((await data(get(owner, '', business))).groups.length, 0, 'personal conversation is hidden when switched to a business profile');

  const [request] = (await data(get(invitee))).requests;
  assert.equal(request.groupId, groupId);
  const management = (actor: string, input: object) => post(actor, id + '/manage', input);
  const join = async (actor: string, invitationId: string, action: 'accept' | 'decline') => data(post(actor, '/requests/' + invitationId, { action }));
  await data(management(peer, { action: 'edit', name: 'Unauthorized' }), 403);
  const concurrentInvites = await Promise.all([
    management(owner, { action: 'invite', participants: [profile(outsider)] }),
    management(owner, { action: 'invite', participants: [profile(extra)] }),
  ]);
  assert.deepEqual(concurrentInvites.map(result => result.status).sort(), [200, 409]);
  const winner = concurrentInvites[0]!.status === 200 ? outsider : extra;
  const loser = winner === outsider ? extra : outsider;
  const [reserved] = (await data(get(winner))).requests;
  assert.ok(reserved);
  assert.deepEqual((await data(get(loser))).requests, []);

  const accepted = await join(invitee, request.id, 'accept');
  assert.equal(accepted.group.joinedSequence, 2);
  assert.equal((await join(invitee, request.id, 'accept')).group.joinedSequence, 2);
  const joined = await data(get(invitee, id + '/messages', profile(invitee), '&after=0'));
  assert.deepEqual(joined.messages.map((message: { kind: string }) => message.kind), ['system']);
  assert.equal(joined.joinedSequence, 2);
  await data(react(invitee, id, first.message.id, 'like'), 404);
  await data(react(invitee, id, joined.messages[0].id, 'like'), 404);
  await data(get(invitee, readerPath(joined.messages[0].id)), 404);
  assert.deepEqual((await data(get(invitee, id + '/reactions', profile(invitee), reactionQuery + '&messageId=' + joined.messages[0].id))).reactions, {});
  assert.equal((await get(invitee, id + '/media/' + photo.id)).status, 200);
  assert.equal((await get(invitee, id + '/media/' + attachment.id)).status, 404);
  await join(winner, reserved.id, 'decline');
  assert.deepEqual((await data(get(winner))).requests, []);

  const send = (actor: string, text: string, clientMessageId = randomUUID(), replyToId?: string) =>
    data(post(actor, id + '/messages', { text, clientMessageId, replyToId }));
  await data(management(invitee, { action: 'mute', muted: true }));
  const clientId = randomUUID();
  const [sent, resent] = await Promise.all([send(owner, 'Reply', clientId, first.message.id), send(owner, 'Reply', clientId, first.message.id)]);
  assert.equal(sent.message.id, resent.message.id);
  assert.equal(sent.message.replyTo.id, first.message.id);
  assert.equal((await data(get(invitee, id + '/messages'))).messages.at(-1).replyTo, null, 'join boundary also applies to reply previews');
  assert.equal((await data(get(invitee, '/unread'))).unreadCount, 1, 'mute preserves unread');
  let queued = await sql`SELECT mobile_user_id FROM notifications WHERE data->>'conversationId' = ${groupId} AND (data->>'sequence')::int = ${sent.message.sequence}`;
  assert.deepEqual(queued.map(row => row.mobile_user_id), [peer], 'muted members are skipped by the queue');
  const recent = await data(get(peer, id + '/messages', profile(peer), '&limit=1'));
  assert.equal(recent.hasMore, true);
  assert.equal(recent.messages[0].id, sent.message.id);
  assert.equal((await data(get(peer, id + '/messages', profile(peer), '&before=' + sent.message.sequence))).messages.length, 2);

  const second = await data(post(owner, '', draft('Other group, same people')));
  assert.notEqual(second.group.id, first.group.id);
  await data(get(owner, readerPath(second.message.id)), 404);
  await data(react(peer, id, second.message.id, 'wow'), 404);
  assert.deepEqual((await data(get(peer, id + '/reactions', profile(peer), '&messageId=' + second.message.id))).reactions, {});
  const newer = await send(owner, 'Newer message');
  assert.equal((await data(post(peer, id + '/read', { sequence: first.message.sequence }))).unreadCount, 2);
  const receipt = get(owner, readerPath(first.message.id));
  assert.equal((await receipt).headers.get('Cache-Control'), 'private, no-store');
  const firstReadAt = (await data(receipt)).readers[0].readAt;
  assert.equal(new Date(firstReadAt).toISOString(), firstReadAt);
  const firstReader = { ...peerReader, readAt: firstReadAt };
  assert.deepEqual(await data(get(owner, readerPath(sent.message.id))), { readers: [] });
  assert.equal((await data(post(peer, id + '/read', { sequence: sent.message.sequence }))).unreadCount, 1);
  const sentReaders = (await data(get(owner, readerPath(sent.message.id)))).readers;
  const sentReadAt = sentReaders[0].readAt;
  assert.equal(new Date(sentReadAt).toISOString(), sentReadAt);
  assert.deepEqual(sentReaders, [{ ...peerReader, readAt: sentReadAt }]);
  assert.ok(Date.parse(sentReadAt) >= Date.parse(firstReadAt));
  assert.deepEqual(await data(get(owner, readerPath(newer.message.id))), { readers: [] });
  await data(post(invitee, id + '/read', { sequence: newer.message.sequence }));
  assert.deepEqual(await data(get(owner, readerPath(first.message.id))), { readers: [firstReader] },
    'reading later messages does not expose a receipt outside the reader’s membership interval');
  await sql`INSERT INTO profile_blocks(blocker_profile_id, blocker_profile_type, blocked_profile_id, blocked_profile_type)
    VALUES (${peer}, 'personal', ${owner}, 'personal')`;
  assert.deepEqual(await data(get(owner, readerPath(first.message.id))), { readers: [] });
  await sql`DELETE FROM profile_blocks WHERE blocker_profile_id = ${peer} AND blocked_profile_id = ${owner}`;
  await data(post(peer, id + '/read', { sequence: newer.message.sequence + 1 }), 409);
  assert.equal((await data(get(peer, '/unread'))).unreadCount, 2, 'the concurrent later message and the other group remain unread');

  const [obsoleteNotification] = await sql`SELECT data FROM notifications WHERE mobile_user_id = ${peer} AND data->>'conversationId' = ${groupId} LIMIT 1`;
  assert.equal((await groupNotificationDataForViewer(peer, obsoleteNotification!.data)).kind, 'group_message');
  const remove = management(owner, { action: 'remove', profile: profile(peer) });
  const racingSend = post(peer, id + '/messages', { clientMessageId: randomUUID(), text: 'Racing removal' });
  const [removed, raced] = await Promise.all([data(remove), racingSend]);
  assert.ok([200, 404].includes(raced.status));
  assert.ok(!removed.group.members.some((item: { profile: { id: string } }) => item.profile.id === peer));
  const [latestInterval] = await sql`SELECT leave_sequence FROM group_memberships WHERE group_id = ${groupId} AND profile_id = ${peer}`;
  const racingSequence = raced.status === 200 ? (await raced.json()).message.sequence : null;
  if (racingSequence !== null) assert.ok(racingSequence <= latestInterval!.leave_sequence);
  assert.equal((await data(get(peer, '/unread'))).unreadCount, 1);
  assert.deepEqual(await data(get(owner, readerPath(first.message.id))), { readers: [firstReader] },
    'receipts from the original audience are retained after someone leaves');
  await data(get(peer, id + '/messages'), 404);
  await data(react(peer, id, sent.message.id, 'thanks'), 404);
  assert.equal((await get(peer, id + '/media/' + attachment.id)).status, 404);
  assert.deepEqual(await groupNotificationDataForViewer(peer, obsoleteNotification!.data), { kind: 'group_unavailable' });
  if (!process.env.REDIS_URL) assert.ok(events.some(event => event.type === 'group.changed' && event.revoked?.some(target => target.userId === peer && target.groupId === groupId)));

  await data(management(owner, { action: 'invite', participants: [profile(peer)] }));
  const rejoined = await data(get(peer, id + '/messages', profile(peer), '&after=0'));
  assert.ok(rejoined.joinedSequence > newer.message.sequence);
  assert.ok(rejoined.messages.every((message: { sequence: number }) => message.sequence >= rejoined.joinedSequence));
  assert.deepEqual(await data(get(owner, readerPath(first.message.id))), { readers: [firstReader] },
    'a reader who rejoins is only listed once for an earlier message');
  const newerReaders = (await data(get(owner, readerPath(newer.message.id)))).readers;
  assert.equal(new Date(newerReaders[0].readAt).toISOString(), newerReaders[0].readAt);
  assert.deepEqual(newerReaders.map(({ readAt, ...profile }: typeof inviteeReader & { readAt?: string }) => profile), [inviteeReader],
    'the initial read cursor of a new membership does not make an older message read');
  assert.equal((await get(peer, id + '/media/' + attachment.id)).status, 404);
  assert.deepEqual(await groupNotificationDataForViewer(peer, obsoleteNotification!.data), { kind: 'group_unavailable' });
  await data(management(peer, { action: 'report', reason: 'spam' }));
  const [report] = await sql`SELECT conversation_type, reason FROM direct_message_reports WHERE channel_id = ${groupId} AND reporter_user_id = ${peer}`;
  assert.equal(report!.conversation_type, 'group');
  assert.equal(report!.reason, 'spam');
  await data(management(owner, { action: 'invite', participants: [profile(winner)] }));
  assert.equal((await data(management(owner, { action: 'leave' }))).group, null);
  const asPeer = (await data(get(peer, id))).group;
  const asInvitee = (await data(get(invitee, id))).group;
  assert.equal([asPeer.role, asInvitee.role].filter(role => role === 'admin').length, 1);
  await data(management(peer, { action: 'leave' }));
  await data(management(invitee, { action: 'leave' }));
  await data(get(owner, id), 404);
  await data(get(owner, readerPath(first.message.id)), 404);
  assert.deepEqual((await data(get(winner))).requests, []);
  const [archived] = await sql`SELECT status FROM group_conversations WHERE id = ${groupId}`;
  assert.equal(archived!.status, 'archived');

  const businessCreated = await data(post(owner, '', draft('Business group'), business));
  const businessGroupId = businessCreated.group.id as string;
  await data(get(outsider, '/' + businessGroupId), 404);
  assert.equal((await data(get(outsider, '/' + businessGroupId, business))).group.role, 'admin');
  await data(post(outsider, '/' + businessGroupId + '/messages', { clientMessageId: randomUUID(), text: 'Sent for business' }, business));
  queued = await sql`SELECT mobile_user_id FROM notifications WHERE data->>'conversationId' = ${businessGroupId}`;
  assert.deepEqual(queued.map(row => row.mobile_user_id), [peer, peer], 'business owner and delegated sender are excluded from pushes');

  delete process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST;
  assert.equal((await data(get(owner))).canCreate, true, 'creation is available without rollout configuration');
  process.env.KNOCK_GROUP_CHAT_CREATE_ENABLED = 'false';
  assert.equal((await data(get(owner))).canCreate, false, 'the rollout can be disabled explicitly');
  delete process.env.KNOCK_GROUP_CHAT_CREATE_ENABLED;

  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at)
    VALUES (${invitee}, 'personal', ${owner}, 'personal', 'accepted', now())`;
  const named = {
    name: 'Planning team', requestId: randomUUID(), participants: [profile(peer), profile(invitee)],
  };
  await data(post(owner, '', { ...named, name: '  ' }), 400);
  await data(post(owner, '', { ...named, participants: [profile(peer), profile(peer)] }), 400);
  const [created, recovered] = await Promise.all([data(post(owner, '', named)), data(post(owner, '', named))]);
  assert.equal(created.group.id, recovered.group.id, 'retry after a lost response recovers the same group');
  assert.equal(created.message, null);
  assert.equal(recovered.message, null);
  assert.equal(created.group.role, 'admin');
  assert.deepEqual(new Set(created.group.members.map((member: { profile: { id: string } }) => member.profile.id)), new Set([owner, peer, invitee]));
  assert.equal(created.group.latestMessage, null);
  assert.deepEqual(created.group.pendingInvites, []);
  const namedPath = '/' + created.group.id;
  assert.deepEqual((await data(get(peer, namedPath + '/messages'))).messages, []);
  for (const account of [owner, peer, invitee]) {
    assert.equal((await data(get(account))).groups[0].id, created.group.id);
  }
  await data(get(outsider, namedPath), 404);
  await data(post(outsider, namedPath + '/messages', { clientMessageId: randomUUID(), text: 'Cannot send' }), 404);
  const otherGroup = await data(post(owner, '', { ...named, requestId: randomUUID(), name: 'Another team' }));
  assert.equal((await data(get(owner))).groups[0].id, otherGroup.group.id);
  const firstNamedMessage = await data(post(peer, namedPath + '/messages', { clientMessageId: randomUUID(), text: 'Plan for Friday' }));
  assert.equal(firstNamedMessage.message.sequence, 1);
  const inbox = await data(get(owner));
  assert.equal(inbox.groups[0].id, created.group.id);
  assert.equal(inbox.groups[0].latestMessage.sender.id, peer);
  assert.equal(inbox.groups[0].latestMessage.sender.displayName, 'Knock test 1');
  assert.equal(inbox.groups[0].latestMessage.text, 'Plan for Friday');
  assert.equal(inbox.groups[0].unreadCount, 1);
  assert.equal((await data(get(invitee, namedPath))).group.unreadCount, 1);
  await data(post(owner, namedPath + '/read', { sequence: firstNamedMessage.message.sequence }));
  assert.equal((await data(get(owner))).groups[0].unreadCount, 0);
  const reply = await data(post(owner, namedPath + '/messages', { clientMessageId: randomUUID(), text: 'Friday works' }));
  assert.equal((await data(get(peer, namedPath + '/messages'))).messages.at(-1).id, reply.message.id);
  assert.equal((await data(post(owner, '', named))).message, null, 'a retry never turns a later message into the original create response');
});
