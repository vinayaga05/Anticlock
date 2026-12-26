import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Hono } from 'hono';
import type { SocialInboxPage, SocialInboxSummary } from '@anticlock/contracts/social-inbox';

const database = process.env.TEST_DATABASE_URL;

test(
  'Social Inbox gates reads, visibility and receipts by current business membership',
  { skip: !database, timeout: 20_000 },
  async (t) => {
    Object.assign(process.env, {
      DATABASE_URL: database,
      MEDIA_STORAGE: 'local',
      SOCIAL_STUDIO_ENABLED: 'true',
      SOCIAL_STUDIO_INBOX_ENABLED: 'true',
      SOCIAL_STUDIO_FACEBOOK_INBOX_ENABLED: 'true',
      SOCIAL_STUDIO_FACEBOOK_ENABLED: 'true',
      SOCIAL_STUDIO_TOKEN_KEY: randomBytes(32).toString('hex'),
      SOCIAL_STUDIO_WEB_ORIGIN: 'https://studio.example',
      SOCIAL_STUDIO_META_APP_ID: '123',
      SOCIAL_STUDIO_META_APP_SECRET: 'fixture-app-secret',
      SOCIAL_STUDIO_FACEBOOK_CONFIG_ID: '111',
      SOCIAL_STUDIO_INSTAGRAM_CONFIG_ID: '112',
    });
    const { sql } = await import('../db/client.js');
    const { signToken } = await import('../lib/auth.js');
    const { oauthConfig } = await import('../social-studio/oauth/config.js');
    const { socialInboxRoutes } = await import('./social-inbox.js');
    const { canOpenSocialThread } = await import('../social-studio/inbox/read.js');
    const [owner, staff, outsider, business, unrelated, account, draft, revision, post, root, hiddenRoot] =
      Array.from({ length: 11 }, () => randomUUID());
    const members = [owner, staff, outsider];
    const tokens = new Map<string, string>();
    const app = new Hono().route('/v1/social-inbox', socialInboxRoutes);
    t.after(async () => {
      await sql`DELETE FROM providers WHERE id IN (${business}, ${unrelated})`;
      await sql`DELETE FROM mobile_users WHERE id IN ${sql(members)}`;
      await sql.end();
    });
    for (const member of members) {
      const session = randomUUID();
      await sql`INSERT INTO mobile_users (id, phone, display_name) VALUES (${member}, ${member}, 'Inbox tester')`;
      await sql`INSERT INTO mobile_auth_sessions (id, user_id, expires_at) VALUES (${session}, ${member}, now()+interval '1 hour')`;
      tokens.set(
        member,
        await signToken({ sub: member, sid: session, kind: 'mobile', email: '', name: '', roles: [] }),
      );
    }
    await sql`INSERT INTO providers(id, mobile_user_id, name) VALUES
      (${business}, ${owner}, 'Fixture business'), (${unrelated}, ${outsider}, 'Unrelated business')`;
    await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role) VALUES
      (${business},${owner},'owner'),(${business},${staff},'content_creator'),(${unrelated},${outsider},'owner')`;
    const externalAccount = String(Date.now());
    const externalPost = externalAccount + '_53';
    const config = oauthConfig('facebook')!;
    const scopes = [
      'pages_show_list',
      'pages_read_engagement',
      'pages_manage_metadata',
      'pages_read_user_content',
    ];
    const content = {
      title: 'Frozen title',
      text: 'Shared text',
      plans: [{ platform: 'facebook', format: 'Feed', text: 'Approved caption' }],
    };
    await sql`INSERT INTO social_studio_connections (
      id, business_id, provider, external_id, name, scopes, tasks, grant_fingerprint, credentials, config_id, connected_by
    ) VALUES (${account}, ${business}, 'facebook', ${externalAccount}, 'Fixture Page', ${scopes},
      ${['CREATE_CONTENT']}, 'fixture', 'not-read-by-api', ${config.binding}, ${owner})`;
    await sql`INSERT INTO social_studio_drafts (business_id,id,version,content) VALUES (
      ${business},${draft},1,${JSON.stringify(content)}::jsonb)`;
    await sql`INSERT INTO social_studio_revisions (business_id,id,draft_id,version,snapshot,request_hash,zone,schedule_consent,youtube_consent)
      VALUES (${business}, ${revision}, ${draft}, 1, ${JSON.stringify({
      content,
    })}::jsonb, 'fixture', 'UTC', false, false)`;
    await sql`INSERT INTO social_studio_targets (
      id,business_id,revision_id,draft_id,version,connection_id,provider,external_id,account_name,state,next_at,remote_id,native_url
    ) VALUES (${post},${business},${revision},${draft},1,${account},'facebook',${externalAccount},'Fixture Page',
      'published',now(),${externalPost},${'https://www.facebook.com/' + externalPost})`;
    await sql`INSERT INTO social_inbox_posts (id,business_id,connection_id,provider,account_id,external_id,sync_status,last_synced_at)
      VALUES (${post},${business},${account},'facebook',${externalAccount},${externalPost},'ready',now())`;
    await sql`INSERT INTO social_inbox_threads (id,post_id,root_external_id,revision) VALUES
      (${root},${post},'root-1',2),(${hiddenRoot},${post},'root-2',12)`;
    await sql`INSERT INTO social_inbox_comments
      (post_id,thread_id,external_id,parent_external_id,author_name,body,posted_at,updated_at,deleted) VALUES
      (${post},${root},'root-1',null,'Reader','First comment',now(),now(),false),
      (${post},${root},'reply-1','root-1','Older','First reply',now()-interval '5 minutes',now(),false),
      (${post},${root},'reply-2','root-1','Newer','Second reply',now()-interval '1 minute',now(),false),
      (${post},${hiddenRoot},'root-2',null,'Erased','Never show',now(),now(),true)`;
    const request = (member: string, path = '', method = 'GET', body?: object) =>
      app.request('/v1/social-inbox' + path, {
        method,
        headers: { authorization: 'Bearer ' + tokens.get(member), 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    const threads = '/businesses/' + business + '/threads';
    const detail = threads + '/' + root;
    assert.equal((await request(outsider, detail)).status, 403);
    assert.equal((await request(owner, '/businesses/' + unrelated + '/threads/' + root)).status, 403);
    assert.equal(await canOpenSocialThread(owner, business, root), true);
    assert.equal(await canOpenSocialThread(outsider, business, root), false);
    assert.equal(await canOpenSocialThread(owner, business, hiddenRoot), false);

    const response = await request(
      staff,
      threads + '?provider=facebook&accountId=' + account + '&unread=true',
    );
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const page = (await response.json()) as SocialInboxPage;
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].postPreview, 'Approved caption');
    assert.equal(page.items[0].readCursor, '2');
    const summaryResponse = await request(staff);
    assert.equal(summaryResponse.status, 200, await summaryResponse.clone().text());
    const summary = (await summaryResponse.json()) as SocialInboxSummary;
    assert.equal(summary.unreadCount, 1);
    assert.equal(summary.businesses[0].accounts[0].syncStatus, 'ready');

    const loaded = await request(staff, detail);
    assert.equal(loaded.status, 200, await loaded.clone().text());
    const thread = await loaded.json();
    assert.deepEqual(
      thread.replies.map((reply: { authorName: string }) => reply.authorName),
      ['Newer', 'Older'],
    );
    assert.equal(thread.replyCount, 2);
    const older = await (await request(staff, detail + '?repliesAfter=' + thread.replies[0].id)).json();
    assert.deepEqual(
      older.replies.map((reply: { authorName: string }) => reply.authorName),
      ['Older'],
    );

    for (const member of [owner, staff]) {
      for (const seen of ['1', '2', 'not-a-bigint']) {
        await sql`INSERT INTO notifications (mobile_user_id, type, title, body, data) VALUES
          (${member},'social_comment','New social comment','Open Knock Messages',
          ${JSON.stringify({ businessId: business, threadId: root, revision: seen })}::jsonb)`;
      }
    }
    assert.equal((await request(staff, detail + '/read', 'POST', { cursor: '3' })).status, 400);
    const read = await request(staff, detail + '/read', 'POST', { cursor: '2' });
    assert.equal(read.status, 200, await read.clone().text());
    assert.equal((await read.json()).readCursor, '2');
    const replay = await request(staff, detail + '/read', 'POST', { cursor: '1' });
    assert.equal((await replay.json()).readCursor, '2');
    assert.equal(((await (await request(staff)).json()) as SocialInboxSummary).unreadCount, 0);
    assert.equal(((await (await request(owner)).json()) as SocialInboxSummary).unreadCount, 1);
    const receipts = await sql`SELECT mobile_user_id, data->>'revision' AS cursor
      FROM notifications WHERE data->>'threadId'=${root} AND read_at IS NOT NULL ORDER BY cursor`;
    assert.deepEqual(
      receipts.map((row) => [row.mobile_user_id, row.cursor]),
      [
        [staff, '1'],
        [staff, '2'],
      ],
    );

    await sql`DELETE FROM provider_memberships WHERE provider_id=${business} AND mobile_user_id=${staff}`;
    assert.equal((await request(staff, detail)).status, 403);
    assert.equal(await canOpenSocialThread(staff, business, root), false);
    assert.deepEqual(await (await request(staff)).json(), { businesses: [], unreadCount: 0 });

    await sql`UPDATE social_inbox_posts SET sync_status='disabled' WHERE id=${post}`;
    assert.equal((await request(owner, detail)).status, 404);
    assert.equal(await canOpenSocialThread(owner, business, root), false);
    assert.equal(((await (await request(owner)).json()) as SocialInboxSummary).unreadCount, 0);

    await sql`UPDATE social_inbox_posts SET sync_status='ready' WHERE id=${post}`;
    await sql`UPDATE providers SET listing_review_status='pending_review' WHERE id=${business}`;
    assert.equal((await request(owner, detail)).status, 403);
    assert.equal((await request(owner, threads)).status, 403);
    assert.equal(await canOpenSocialThread(owner, business, root), false);
    assert.deepEqual(await (await request(owner)).json(), { businesses: [], unreadCount: 0 });

    process.env.SOCIAL_STUDIO_INBOX_ENABLED = 'false';
    assert.deepEqual(await (await request(owner)).json(), { businesses: [], unreadCount: 0 });
  },
);
