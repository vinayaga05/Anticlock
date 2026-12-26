import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;
test(
  'signed webhook and YouTube polling import the published destination through the shared queue',
  { skip: !database, timeout: 20000 },
  async (t) => {
    const secret = 'social-inbox-fixture';
    Object.assign(process.env, {
      DATABASE_URL: database,
      MEDIA_STORAGE: 'local',
      SOCIAL_STUDIO_ENABLED: 'true',
      SOCIAL_STUDIO_INBOX_ENABLED: 'true',
      SOCIAL_STUDIO_FACEBOOK_ENABLED: 'true',
      SOCIAL_STUDIO_FACEBOOK_INBOX_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_INBOX_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_COMMENT_SCOPE: 'true',
      SOCIAL_STUDIO_YOUTUBE_INBOX_DAILY_QUOTA: '2',
      SOCIAL_STUDIO_WEB_ORIGIN: 'https://studio.example',
      SOCIAL_STUDIO_TOKEN_KEY: randomBytes(32).toString('hex'),
      SOCIAL_STUDIO_META_APP_ID: '123',
      SOCIAL_STUDIO_META_APP_SECRET: secret,
      SOCIAL_STUDIO_FACEBOOK_CONFIG_ID: '987',
      SOCIAL_STUDIO_GOOGLE_CLIENT_ID: 'inbox-fixture.apps.googleusercontent.com',
      SOCIAL_STUDIO_GOOGLE_CLIENT_SECRET: 'fixture',
    });
    const { sql } = await import('../../db/client.js');
    const { configured, seal } = await import('../oauth/config.js');
    const { createMetaWebhookRoutes } = await import('./meta-webhook.js');
    const { enqueueMetaEvents, mapPublishedPosts } = await import('./store.js');
    const { processMetaEvent, pollInboxPost } = await import('./sync.js');
    const { deliverSocialInboxPushes, socialNotificationDataForViewer } = await import('./push.js');
    const { notificationService } = await import('../../notifications/NotificationService.js');
    const { socialInboxSummary, listSocialThreads } = await import('./read.js');
    const { viewerEventPayload } = await import('../../routes/content.js');
    const app = new Hono().route('/webhooks/studio/meta', createMetaWebhookRoutes(enqueueMetaEvents));
    const business = randomUUID(),
      owner = randomUUID(),
      outsider = randomUUID();
    const facebook = {
      platform: 'facebook' as const,
      account: '913811',
      post: '913811_442',
      alias: '442',
      scopes: [
        'pages_show_list',
        'pages_read_engagement',
        'pages_manage_metadata',
        'pages_read_user_content',
      ],
    };
    const youtube = {
      platform: 'youtube' as const,
      account: 'UCfixture9123456789',
      post: 'Z4_inbox9k2',
      alias: null,
      scopes: [
        'openid',
        'https://www.googleapis.com/auth/youtube.readonly',
        'https://www.googleapis.com/auth/youtube.force-ssl',
      ],
    };
    let fbComment = 'First Meta text';
    let videosCalls = 0;
    let allowVideoRequests = true;
    const now = Date.now(),
      postedAt = new Date(now - 120000).toISOString();
    t.after(async () => {
      await sql`DELETE FROM social_inbox_events WHERE account_id IN (${facebook.account},'100000')`;
      await sql`DELETE FROM providers WHERE id=${business}`;
      await sql`DELETE FROM mobile_users WHERE id IN (${owner},${outsider})`;
      await sql`DELETE FROM social_inbox_quota WHERE quota_day=(now() AT TIME ZONE 'America/Los_Angeles')::date`;
      await sql.end();
    });
    await sql`INSERT INTO mobile_users(id,phone,display_name) VALUES (${owner},${owner},'Owner'),(${outsider},${outsider},'Other')`;
    await sql`INSERT INTO providers(id,mobile_user_id,name,listing_review_status) VALUES (${business},${owner},'Cafe','approved')`;
    await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role) VALUES (${business},${owner},'owner')`;

    async function seed(source: typeof facebook | typeof youtube) {
      const id = randomUUID(),
        draft = randomUUID(),
        revision = randomUUID(),
        connection = randomUUID();
      const config = configured(source.platform);
      const data = seal(['connection', business, connection, config.binding, source.account].join('/'), {
        access: 'access',
        pageAccess: 'page-token',
        refresh: 'refresh',
        principal: source.platform === 'facebook' ? '6534' : 'sub',
      });
      await sql`INSERT INTO social_studio_connections(id,business_id,provider,external_id,name,scopes,tasks,
      grant_fingerprint,credentials,config_id,connected_by) VALUES
      (${connection},${business},${source.platform},${source.account},'Connected cafe',${source.scopes},${[
        'MODERATE',
      ]},'fixture',${data},${config.binding},${owner})`;
      const content = { title: 'Cafe opening', text: 'Opening at noon', plans: [] };
      await sql`INSERT INTO social_studio_drafts(business_id,id,version,content) VALUES (${business},${draft},1,${JSON.stringify(
        content,
      )}::jsonb)`;
      await sql`INSERT INTO social_studio_revisions(business_id,id,draft_id,version,request_hash,snapshot,approved_by,zone,schedule_consent,youtube_consent)
      VALUES (${business},${revision},${draft},1,'fixture',${JSON.stringify({
        content,
        assets: [],
      })}::jsonb,${owner},'UTC',false,false)`;
      await sql`INSERT INTO social_studio_targets(id,business_id,revision_id,draft_id,version,connection_id,provider,external_id,
      account_name,state,next_at,progress,remote_id) VALUES (${id},${business},${revision},${draft},1,${connection},${
        source.platform
      },${source.account},
        'Connected cafe','published',now(),${JSON.stringify({
          post: source.post,
          photo: source.alias,
        })}::jsonb,${source.post})`;
      return { id, connection };
    }

    t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
      const url = new URL(input);
      const edge = url.pathname.split('/').at(-1);
      if (url.hostname === 'graph.facebook.com') {
        if (edge === 'debug_token')
          return Response.json({
            data: { app_id: '123', user_id: '6534', is_valid: true, scopes: facebook.scopes },
          });
        if (edge === 'accounts')
          return Response.json({
            data: [
              {
                id: facebook.account,
                name: 'Connected cafe',
                tasks: ['MODERATE'],
                access_token: 'page-token',
              },
            ],
          });
        if (edge === '786_111')
          return Response.json({
            id: '786_111',
            from: { id: '5533', name: 'Visitor' },
            message: fbComment,
            created_time: postedAt,
          });
      }
      if (url.hostname === 'oauth2.googleapis.com' && edge === 'token')
        return Response.json({ access_token: 'refresh-result', expires_in: 3600 });
      if (url.hostname === 'openidconnect.googleapis.com' && edge === 'userinfo')
        return Response.json({ sub: 'sub' });
      if (url.hostname === 'youtube.googleapis.com') {
        videosCalls++;
        if (!allowVideoRequests) throw new Error('Exceeded test quota');
        if (edge === 'channels')
          return Response.json({ items: [{ id: youtube.account, snippet: { title: 'Cafe channel' } }] });
        if (edge === 'commentThreads')
          return Response.json({
            items: [
              {
                id: 'thread_fxt',
                snippet: {
                  videoId: youtube.post,
                  channelId: youtube.account,
                  isPublic: true,
                  totalReplyCount: 0,
                  topLevelComment: {
                    id: 'yt_root_1',
                    snippet: {
                      videoId: youtube.post,
                      authorDisplayName: 'Video visitor',
                      authorChannelId: { value: 'UCanother' },
                      textOriginal: 'YouTube comment',
                      textDisplay: 'YouTube comment',
                      publishedAt: postedAt,
                      updatedAt: postedAt,
                      moderationStatus: 'published',
                    },
                  },
                },
              },
            ],
          });
      }
      throw new Error('Unexpected provider request');
    });

    const payload = (account: string, verb: string, time: number) =>
      JSON.stringify({
        object: 'page',
        entry: [
          {
            id: account,
            time,
            changes: [
              {
                field: 'feed',
                value: {
                  item: 'comment',
                  verb,
                  post_id: facebook.alias,
                  comment_id: '786_111',
                  parent_id: facebook.alias,
                  message: 'untrusted webhook body',
                },
              },
            ],
          },
        ],
      });
    const send = (body: string) =>
      app.request('/webhooks/studio/meta', {
        method: 'POST',
        headers: {
          'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'),
        },
        body,
      });
    const stamp = Math.floor(now / 1000);
    const created = payload(facebook.account, 'add', stamp - 20);
    for (const body of [created, created, payload('100000', 'add', stamp - 20)])
      assert.equal((await send(body)).status, 200);
    const receipts =
      await sql`SELECT * FROM social_inbox_events WHERE account_id IN (${facebook.account},'100000')`;
    assert.equal(receipts.length, 2);
    assert.doesNotMatch(JSON.stringify(receipts), /untrusted webhook body/);
    assert.equal(await processMetaEvent(), true);
    const fb = await seed(facebook);
    const yt = await seed(youtube);
    await mapPublishedPosts(business);
    await sql`UPDATE social_inbox_events SET next_at=now() WHERE account_id=${facebook.account}`;
    for (let pass = 0; pass < 3; pass++) await processMetaEvent();
    const inbox = () => listSocialThreads(owner, business, {});
    const [root] = (await inbox()).items;
    assert.equal(root?.text, 'First Meta text');
    assert.equal(root.postPreview, 'Opening at noon');
    const [notice] =
      await sql`SELECT id,data,title,body FROM notifications WHERE mobile_user_id=${owner} AND type='social_comment'`;
    assert.doesNotMatch(JSON.stringify(notice), /First Meta text|Visitor/);
    assert.deepEqual(await socialNotificationDataForViewer(owner, notice.data), {
      kind: 'social-inbox-thread',
      businessId: business,
      threadId: root.id,
    });
    assert.deepEqual(await socialNotificationDataForViewer(outsider, notice.data), {
      kind: 'social-unavailable',
    });
    const delivered = t.mock.method(
      notificationService,
      'deliverSocialCommentPush',
      async (id: string, user: string, mayDeliver: () => Promise<boolean>) => {
        assert.equal(id, notice.id);
        assert.equal(user, owner);
        assert.equal(await mayDeliver(), true);
        return { notificationId: id, pushSent: true };
      },
    );
    assert.equal(await deliverSocialInboxPushes(), true);
    assert.equal(delivered.mock.callCount(), 1);
    assert.deepEqual(
      await viewerEventPayload(owner, undefined, { type: 'social-inbox.changed', businessId: business }),
      { type: 'social-inbox.changed' },
    );
    assert.equal(
      await viewerEventPayload(outsider, undefined, { type: 'social-inbox.changed', businessId: business }),
      null,
    );

    fbComment = 'Updated Meta text';
    assert.equal((await send(payload(facebook.account, 'edited', stamp - 10))).status, 200);
    await processMetaEvent();
    assert.equal((await inbox()).items[0]?.text, 'Updated Meta text');
    assert.equal((await inbox()).items[0]?.readCursor, root.readCursor);
    fbComment = 'Stale data';
    assert.equal((await send(payload(facebook.account, 'edit', stamp - 15))).status, 200);
    await processMetaEvent();
    assert.equal((await inbox()).items[0]?.text, 'Updated Meta text');
    assert.equal((await send(payload(facebook.account, 'remove', stamp))).status, 200);
    await processMetaEvent();
    assert.equal((await inbox()).items.length, 0);

    assert.equal(await pollInboxPost('youtube', business), true);
    const page = await inbox();
    assert.deepEqual(
      page.items.map((item) => [item.provider, item.text]),
      [['youtube', 'YouTube comment']],
    );
    assert.equal((await socialInboxSummary(owner)).unreadCount, 1);
    assert.equal(videosCalls, 2);
    const [checkpoint] = await sql`SELECT cursor,lease,sync_status FROM social_inbox_posts WHERE id=${yt.id}`;
    assert.ok(checkpoint.cursor);
    assert.equal(checkpoint.lease, null);
    // The adapter saves the recent comments before deferring the next scan.
    assert.equal(checkpoint.sync_status, 'delayed');
    allowVideoRequests = false;
    await sql`UPDATE social_inbox_posts SET due_at=now() WHERE id=${yt.id}`;
    assert.equal(await pollInboxPost('youtube', business), true);
    assert.equal(videosCalls, 2);
    assert.equal((await inbox()).items.length, 1);
    await sql`DELETE FROM social_studio_connections WHERE id IN (${yt.connection},${fb.connection})`;
    assert.equal((await inbox()).items.length, 0);
    const [remaining] =
      await sql`SELECT count(*)::int AS n FROM social_inbox_comments WHERE post_id IN (${yt.id},${fb.id})`;
    assert.equal(remaining.n, 0);
  },
);
