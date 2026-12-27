import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Hono } from 'hono';
import { StreamChat } from 'stream-chat';

const database = process.env.TEST_DATABASE_URL;
test(
  'Social Inbox approves two independent audiences and rechecks them at delivery',
  { skip: !database, timeout: 25000 },
  async (t) => {
    Object.assign(process.env, {
      DATABASE_URL: database,
      MEDIA_STORAGE: 'local',
      REDIS_URL: '',
      SOCIAL_STUDIO_ENABLED: 'true',
      SOCIAL_STUDIO_INBOX_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_INBOX_ENABLED: 'true',
      SOCIAL_STUDIO_PRIVATE_REPLY_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_REPLY_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_COMMENT_SCOPE: 'true',
      SOCIAL_STUDIO_YOUTUBE_CONTACT_ENABLED: 'true',
      SOCIAL_STUDIO_WEB_ORIGIN: 'https://studio.example',
      SOCIAL_STUDIO_TOKEN_KEY: randomBytes(32).toString('hex'),
      SOCIAL_STUDIO_GOOGLE_CLIENT_ID: 'business.apps.googleusercontent.com',
      SOCIAL_STUDIO_GOOGLE_CLIENT_SECRET: 'fixture',
      SOCIAL_STUDIO_CONTACT_GOOGLE_CLIENT_ID: 'customer.apps.googleusercontent.com',
      SOCIAL_STUDIO_CONTACT_GOOGLE_CLIENT_SECRET: 'fixture',
      STREAM_API_KEY: 'fake-key',
      STREAM_API_SECRET: 'fake-secret',
    });
    const { sql } = await import('../../db/client.js');
    const { signToken } = await import('../../lib/auth.js');
    const { seal, configured } = await import('../oauth/config.js');
    const { socialInboxRoutes } = await import('../../routes/social-inbox.js');
    const { runReplyDelivery } = await import('./worker.js');
    const { youtubeAuthorFingerprint } = await import('./identity-proof.js');
    const { profileChannelId } = await import('../../messages/StreamChatService.js');
    const business = randomUUID(),
      owner = randomUUID(),
      creator = randomUUID(),
      customer = randomUUID();
    const [connection, post, draft, revision, thread, comment] = Array.from({ length: 6 }, () =>
      randomUUID(),
    );
    const channel = 'UCabcdef1234567890123456',
      authorChannel = 'UC6543210987654321abcdef';
    const video = 'vid_fixture',
      externalComment = 'UgxExactRoot',
      externalThread = 'thread_fixture';
    const auth = new Map<string, string>();
    t.after(async () => {
      await sql`DELETE FROM profile_follows WHERE followed_profile_id=${business}`;
      await sql`DELETE FROM audit_logs WHERE actor_id=${owner}`;
      await sql`DELETE FROM providers WHERE id=${business}`;
      await sql`DELETE FROM mobile_users WHERE id IN (${owner},${customer},${creator})`;
      await sql`DELETE FROM social_reply_youtube_quota WHERE day=(now() AT TIME ZONE 'America/Los_Angeles')::date`;
      await sql.end();
    });

    for (const [id, name] of [
      [owner, 'Staff'],
      [customer, 'Verified customer'],
      [creator, 'Creator'],
    ]) {
      const sid = randomUUID();
      await sql`INSERT INTO mobile_users(id,phone,display_name) VALUES (${id},${id},${name})`;
      await sql`INSERT INTO mobile_auth_sessions(id,user_id,expires_at) VALUES (${sid},${id},now()+interval '1 day')`;
      auth.set(id, await signToken({ sub: id, sid, kind: 'mobile', name, email: '', roles: [] }));
    }
    await sql`INSERT INTO providers(id,mobile_user_id,name,listing_review_status) VALUES (${business},${owner},'Cafe Knock','approved')`;
    await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role)
    VALUES (${business},${owner},'owner'),(${business},${creator},'content_creator')`;
    await sql`INSERT INTO profile_follows(follower_profile_id,follower_profile_type,followed_profile_id,followed_profile_type,status)
    VALUES (${customer},'personal',${business},'business','accepted')`;
    const config = configured('youtube');
    const credentials = seal(['connection', business, connection, config.binding, channel].join('/'), {
      access: 'old',
      refresh: 'business-refresh',
      principal: 'business-subject',
    });
    await sql`INSERT INTO social_studio_connections(id,business_id,provider,external_id,name,scopes,tasks,
    grant_fingerprint,credentials,config_id,connected_by) VALUES
    (${connection},${business},'youtube',${channel},'Cafe YouTube',${config.scopes},'{}','fixture',${credentials},${config.binding},${owner})`;
    const content = { title: 'Cafe video', text: 'Opening today', plans: [] };
    await sql`INSERT INTO social_studio_drafts(business_id,id,version,content)
    VALUES (${business},${draft},1,${JSON.stringify(content)}::jsonb)`;
    await sql`INSERT INTO social_studio_revisions(business_id,id,draft_id,version,request_hash,snapshot,approved_by,zone,schedule_consent,youtube_consent)
    VALUES (${business},${revision},${draft},1,'hash',${JSON.stringify({
      content,
      assets: [],
    })}::jsonb,${owner},'UTC',false,true)`;
    await sql`INSERT INTO social_studio_targets(id,business_id,revision_id,draft_id,version,connection_id,provider,external_id,
    account_name,state,next_at,remote_id) VALUES (${post},${business},${revision},${draft},1,${connection},'youtube',${channel},
      'Cafe YouTube','published',now(),${video})`;
    await sql`INSERT INTO social_inbox_posts(id,business_id,connection_id,provider,account_id,external_id,sync_status)
    VALUES (${post},${business},${connection},'youtube',${channel},${video},'ready')`;
    await sql`INSERT INTO social_inbox_threads(id,post_id,root_external_id,revision) VALUES (${thread},${post},${externalComment},1)`;
    const fingerprint = youtubeAuthorFingerprint(business, connection, authorChannel);
    assert.ok(fingerprint);
    await sql`INSERT INTO social_inbox_comments(id,post_id,thread_id,external_id,author_name,body,posted_at,updated_at,author_fingerprint)
    VALUES (${comment},${post},${thread},${externalComment},'Video visitor','When do you open?',now(),now(),${fingerprint})`;
    const grant =
      async () => sql`INSERT INTO social_reply_contact_consents(business_id,connection_id,customer_id,author_fingerprint,verified_at,expires_at)
    VALUES (${business},${connection},${customer},${fingerprint},now(),now()+interval '1 day')`;
    await grant();

    const publicWrites: string[] = [];
    const privateWrites: string[] = [];
    let publicAmbiguous = false,
      publicAllowed = true,
      privateRejected = true;
    let liveAuthor = authorChannel;
    const sourceComment = () => ({
      id: externalComment,
      snippet: {
        videoId: video,
        channelId: channel,
        authorChannelId: { value: liveAuthor },
        moderationStatus: 'published',
        textOriginal: 'When do you open?',
      },
    });
    t.mock.method(globalThis, 'fetch', async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(input),
        edge = url.pathname.split('/').at(-1);
      if (url.hostname === 'oauth2.googleapis.com' && edge === 'token')
        return Response.json({ access_token: 'refresh-result', expires_in: 3600 });
      if (url.hostname === 'openidconnect.googleapis.com' && edge === 'userinfo')
        return Response.json({ sub: 'business-subject' });
      if (url.hostname === 'youtube.googleapis.com' || url.hostname === 'www.googleapis.com') {
        if (edge === 'channels')
          return Response.json({ items: [{ id: channel, snippet: { title: 'Cafe YouTube' } }] });
        if (edge === 'commentThreads')
          return Response.json({
            items: [
              {
                id: externalThread,
                snippet: {
                  videoId: video,
                  channelId: channel,
                  canReply: publicAllowed,
                  isPublic: true,
                  topLevelComment: sourceComment(),
                },
              },
            ],
          });
        if (edge === 'comments' && init.method === 'POST') {
          const request = JSON.parse(String(init.body)).snippet;
          assert.equal(request.parentId, externalComment);
          assert.equal(new Headers(init.headers).get('authorization'), 'Bearer refresh-result');
          publicWrites.push(request.textOriginal);
          if (publicAmbiguous) throw new Error('Provider lost the reply response');
          return Response.json({
            id: externalComment + '.reply_' + publicWrites.length,
            snippet: {
              parentId: externalComment,
              videoId: video,
              channelId: channel,
              authorChannelId: { value: channel },
              moderationStatus: 'published',
            },
          });
        }
        if (edge === 'comments') return Response.json({ items: [sourceComment()] });
      }
      throw new Error('Unexpected request in fixture');
    });
    const directId = profileChannelId({ type: 'business', id: business }, { type: 'personal', id: customer });
    const streamChannel = {
      id: directId,
      data: {
        frozen: false,
        profile_members: [
          { user_id: owner, profile_type: 'business', profile_id: business },
          { user_id: customer, profile_type: 'personal', profile_id: customer },
        ],
      },
      state: { members: { [owner]: {}, [customer]: {} } },
      async sendMessage(message: { id: string; text: string; user_id: string }) {
        assert.equal(message.user_id, owner);
        assert.match(message.id, /^social-reply-/);
        privateWrites.push(message.text);
        if (privateRejected) throw Object.assign(new Error('Rejected'), { status: 403 });
        return { message: { id: message.id } };
      },
    };
    t.mock.method(StreamChat, 'getInstance', () => ({
      queryChannels: async () => [streamChannel],
      getMessage: async () => {
        throw Object.assign(new Error('Missing'), { status: 404 });
      },
    }));
    const app = new Hono().route('/v1/social-inbox', socialInboxRoutes);
    const base = '/v1/social-inbox/businesses/' + business + '/threads/' + thread;
    const request = (path: string, method = 'GET', body?: unknown, viewer = owner) =>
      app.request(base + path, {
        method,
        headers: { authorization: 'Bearer ' + auth.get(viewer), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const commentQuery = '?commentId=' + comment;
    async function options() {
      const response = await request('/reply-options' + commentQuery);
      assert.equal(response.status, 200, await response.clone().text());
      return response.json();
    }
    async function submit(publicText?: string, privateText?: string) {
      const choice = await options();
      const body = {
        id: randomUUID(),
        commentId: comment,
        confirmed: true,
        approvalToken: choice.approvalToken,
        publicText,
        privateText,
      };
      const response = await request('/replies', 'POST', body);
      assert.equal(response.status, 202, await response.clone().text());
      return { body, job: await response.json() };
    }
    const jobs = async () => (await (await request('/reply-jobs' + commentQuery)).json()).jobs;
    async function pump() {
      for (let n = 0; n < 4; n++) if (!(await runReplyDelivery(business))) break;
    }

    await t.test('both routes pin distinct text and retry only the rejected private delivery', async () => {
      assert.equal((await request('/reply-options' + commentQuery, 'GET', undefined, creator)).status, 403);
      const choice = await options();
      assert.equal(choice.public.eligible, true, JSON.stringify(choice.public));
      assert.equal(choice.private.eligible, true, JSON.stringify(choice.private));
      assert.equal(choice.private.recipient, 'Verified customer');
      const { job, body } = await submit('Public: We open at noon.', 'Private: Here is your reservation.');
      const replay = await request('/replies', 'POST', body);
      assert.equal(replay.status, 202);
      assert.equal((await replay.json()).id, job.id);
      const [stored] =
        await sql`SELECT string_agg(payload,',') AS ciphertext FROM social_reply_deliveries WHERE job_id=${job.id}`;
      assert.doesNotMatch(stored.ciphertext, /Private:|Public:|reservation|open at noon/);
      await pump();
      const [initial] = await jobs();
      assert.equal(initial.public.state, 'sent', JSON.stringify(initial));
      assert.equal(initial.private.state, 'failed', JSON.stringify(initial));
      assert.equal(initial.private.canRetry, true);
      assert.deepEqual(publicWrites, ['Public: We open at noon.']);
      assert.deepEqual(privateWrites, ['Private: Here is your reservation.']);
      privateRejected = false;
      assert.equal((await request('/replies/' + job.id + '/private/retry', 'POST', {})).status, 202);
      await pump();
      const [completed] = await jobs();
      assert.equal(completed.private.state, 'sent', JSON.stringify(completed));
      assert.equal(completed.public.state, 'sent');
      assert.equal(publicWrites.length, 1);
      assert.equal(privateWrites.length, 2);
    });

    await t.test('revoked opt-in cancels the private lane while public still sends', async () => {
      const { job } = await submit('Public hours update', 'Private reservation update');
      await sql`DELETE FROM social_reply_contact_consents WHERE business_id=${business}`;
      await pump();
      const delivery = (await jobs()).find((row: { id: string }) => row.id === job.id);
      assert.equal(delivery.public.state, 'sent', JSON.stringify(delivery));
      assert.equal(delivery.private.state, 'canceled', JSON.stringify(delivery));
      assert.equal(publicWrites.length, 2);
      assert.equal(privateWrites.length, 2);
      await grant();
    });

    await t.test('private-only requires the same live author even when public is unavailable', async () => {
      publicAllowed = false;
      const choice = await options();
      assert.equal(choice.public.eligible, false);
      assert.equal(choice.private.eligible, true);
      const { job } = await submit(undefined, 'Private-only update');
      liveAuthor = 'UC0123456789abcdefghijkl';
      await pump();
      assert.equal((await jobs()).find((row: { id: string }) => row.id === job.id).private.state, 'canceled');
      assert.equal(privateWrites.length, 2);
      liveAuthor = authorChannel;
      publicAllowed = true;
    });

    await t.test('a verified opt-in does not bypass current Knock chat privacy', async () => {
      const { job } = await submit(undefined, 'Private update requiring chat access');
      await sql`UPDATE mobile_users SET allow_messages=false WHERE id=${customer}`;
      try {
        await pump();
        const delivered = (await jobs()).find((row: { id: string }) => row.id === job.id);
        assert.equal(delivered.private.state, 'failed', JSON.stringify(delivered));
        assert.equal(privateWrites.length, 2);
        assert.equal((await options()).private.eligible, false);
      } finally {
        await sql`UPDATE mobile_users SET allow_messages=true WHERE id=${customer}`;
      }
    });

    await t.test(
      'changed comments require review and a lost provider receipt cannot be retried',
      async () => {
        const choice = await options();
        await sql`UPDATE social_inbox_comments SET body='I edited this' WHERE id=${comment}`;
        assert.equal(
          (
            await request('/replies', 'POST', {
              id: randomUUID(),
              commentId: comment,
              confirmed: true,
              approvalToken: choice.approvalToken,
              publicText: 'No longer reviewed',
            })
          ).status,
          409,
        );
        const { job } = await submit('Ambiguous publish');
        publicAmbiguous = true;
        await pump();
        const delivery = (await jobs()).find((row: { id: string }) => row.id === job.id);
        assert.equal(delivery.public.state, 'needs_review', JSON.stringify(delivery));
        assert.equal(delivery.public.canRetry, false);
        assert.equal((await request('/replies/' + job.id + '/public/retry', 'POST', {})).status, 404);
        assert.equal(publicWrites.length, 3);
        publicAmbiguous = false;
      },
    );
    await t.test('private success remains sent when the provider later allows public retry', async () => {
      const { job } = await submit('Public eligibility changed', 'Private channel still available');
      const previousPublic = publicWrites.length;
      const previousPrivate = privateWrites.length;
      publicAllowed = false;
      await pump();
      const partial = (await jobs()).find((row: { id: string }) => row.id === job.id);
      assert.equal(partial.public.state, 'failed', JSON.stringify(partial));
      assert.equal(partial.private.state, 'sent', JSON.stringify(partial));
      publicAllowed = true;
      assert.equal((await request('/replies/' + job.id + '/public/retry', 'POST', {})).status, 202);
      await pump();
      assert.equal(publicWrites.length, previousPublic + 1);
      assert.equal(privateWrites.length, previousPrivate + 1);
    });
    await t.test('a frozen existing conversation stays closed after approval', async () => {
      const { job } = await submit(undefined, 'The conversation cannot be reopened here');
      const previous = privateWrites.length;
      streamChannel.data.frozen = true;
      try {
        await pump();
        const delivery = (await jobs()).find((row: { id: string }) => row.id === job.id);
        assert.equal(delivery.private.state, 'canceled', JSON.stringify(delivery));
        assert.equal(privateWrites.length, previous);
        assert.equal((await options()).private.eligible, false);
      } finally {
        streamChannel.data.frozen = false;
      }
    });
    await t.test('staff can select a Knock recipient without social identity or opt-in', async () => {
      await sql`DELETE FROM social_reply_contact_consents WHERE business_id=${business}`;
      const search = await request('/recipients' + commentQuery + '&q=Verified');
      assert.equal(search.status, 200);
      assert.ok((await search.json()).users.some((user: { id: string }) => user.id === customer));
      const response = await request('/reply-options' + commentQuery + '&recipientId=' + customer);
      const choice = await response.json();
      assert.equal(choice.private.eligible, true, JSON.stringify(choice.private));
      const jobId = randomUUID();
      assert.equal((await request('/replies', 'POST', { id: jobId, commentId: comment, confirmed: true, approvalToken: choice.approvalToken, publicText: 'Public staging reply', privateText: 'Direct staging message' })).status, 202);
      const previous = privateWrites.length;
      liveAuthor = 'UC0123456789abcdefghijkl';
      await pump();
      assert.equal((await jobs()).find((row: { id: string }) => row.id === jobId).private.state, 'sent');
      assert.equal((await jobs()).find((row: { id: string }) => row.id === jobId).public.state, 'sent');
      assert.equal(privateWrites.length, previous + 1);
    });
  },
);
