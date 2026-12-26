import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Hono } from 'hono';
import {
  publishingPreview,
  studioPreview,
  initialStudioPlan,
  type StudioContent,
} from '@anticlock/contracts/social-studio';
import {
  applyStudioSuggestion,
  parseStudioSuggestion,
  studioSuggestionRequestSchema,
} from '@anticlock/contracts/social-studio-suggestions';

test('each suggestion changes only its own field and honors planned format limits', () => {
  const target = { platform: 'shared' } as const;
  const youtube = { platform: 'youtube', format: 'Video' } as const;
  const instagram = { platform: 'instagram', format: 'Post' } as const;
  let content: StudioContent = {
    title: 'Original title',
    text: 'Original caption #Knock',
    plans: [
      initialStudioPlan('instagram'),
      { ...youtube, madeForKids: false, visibility: 'private', tags: 'manual tags', category: '22' },
    ],
  };
  content = applyStudioSuggestion(content, target, 'description', 'திறப்பு விழா நாளை');
  assert.equal(content.title, 'Original title');
  assert.equal(content.text, 'Original caption #Knock');
  assert.equal(studioPreview(content, content.plans[1], []).text, 'திறப்பு விழா நாளை');
  content = applyStudioSuggestion(content, target, 'hashtags', '#knock #கடை #Knock');
  assert.equal(studioPreview(content, content.plans[0], []).text, 'Original caption #Knock\n\n#கடை');
  content = applyStudioSuggestion(content, target, 'keywords', 'fresh coffee, புதிய காபி');
  const draft = () => ({ id: 'preview', version: 1, updatedAt: '', content, assets: [] });
  assert.deepEqual(publishingPreview(draft(), 'youtube')!.tags, ['manual tags']);
  content = applyStudioSuggestion(content, youtube, 'keywords', 'தமிழ் காபி, coffee shop');
  assert.deepEqual(publishingPreview(draft(), 'youtube')!.tags, ['தமிழ் காபி', 'coffee shop']);
  content = applyStudioSuggestion(content, instagram, 'caption', 'உங்களுக்காக');
  assert.equal(content.text, 'Original caption #Knock');
  assert.equal(studioPreview(content, content.plans[0], []).text, 'உங்களுக்காக\n\n#knock #கடை');
  assert.equal(
    applyStudioSuggestion(content, { platform: 'instagram', format: 'Reel' }, 'caption', 'Wrong format'),
    content,
  );
  assert.equal(parseStudioSuggestion('caption', 'x'.repeat(281), { platform: 'x', format: 'Post' }), null);
  assert.equal(parseStudioSuggestion('description', 'அ'.repeat(1700), youtube), null);
  assert.equal(parseStudioSuggestion('hashtags', '#clean suspicious', target), null);
});

const database = process.env.TEST_DATABASE_URL;
test(
  'Studio routes isolate suggestion data and enforce an atomic per-business budget',
  { skip: !database, timeout: 20000 },
  async (t) => {
    Object.assign(process.env, {
      DATABASE_URL: database,
      MEDIA_STORAGE: 'local',
      SOCIAL_STUDIO_ENABLED: 'true',
      SOCIAL_STUDIO_AI_ENABLED: 'false',
      SOCIAL_STUDIO_AI_VISION_ENABLED: 'false',
      SOCIAL_STUDIO_AI_MODEL: '',
      SOCIAL_STUDIO_AI_DAILY_LIMIT: '20',
      AI_PROVIDER: 'openai',
      AI_FALLBACK_PROVIDER: '',
      OPENAI_MODEL: 'gpt-4.1-mini',
      OPENAI_BASE_URL: 'https://api.openai.com/v1',
      OPENAI_API_KEY: 'test-server-key',
    });
    const { sql } = await import('../db/client.js');
    const { signToken } = await import('../lib/auth.js');
    const { socialStudioRoutes } = await import('./social-studio.js');
    const app = new Hono().route('/v1/social-studio', socialStudioRoutes);
    const [
      business,
      other,
      owner,
      creator,
      analyst,
      stranger,
      connection,
      draft,
      revision,
      post,
      thread,
      comment,
    ] = Array.from({ length: 12 }, () => randomUUID());
    const tokens = new Map<string, string>();
    t.after(async () => {
      await sql`DELETE FROM providers WHERE id IN (${business},${other})`;
      await sql`DELETE FROM mobile_users WHERE id IN (${owner},${creator},${analyst},${stranger})`;
      await sql.end();
    });
    for (const id of [owner, creator, analyst, stranger]) {
      const sid = randomUUID();
      await sql`INSERT INTO mobile_users(id,phone,display_name) VALUES (${id},${id},'Private membership name')`;
      await sql`INSERT INTO mobile_auth_sessions(id,user_id,expires_at) VALUES (${sid},${id},now()+interval '1 hour')`;
      tokens.set(id, await signToken({ sub: id, sid, kind: 'mobile', name: '', email: '', roles: [] }));
    }
    await sql`INSERT INTO providers(id,mobile_user_id,name) VALUES (${business},${owner},'Private business name'),
    (${other},${stranger},'Another business')`;
    await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role) VALUES
    (${business},${owner},'owner'),(${business},${creator},'content_creator'),
    (${business},${analyst},'analyst'),(${other},${stranger},'owner')`;

    const storedDraft = { title: 'Unsubmitted draft title', text: 'Unsubmitted draft text', plans: [] };
    await sql`INSERT INTO social_studio_drafts(business_id,id,version,content)
    VALUES (${business},${draft},1,${JSON.stringify(storedDraft)}::jsonb)`;
    await sql`INSERT INTO social_studio_connections(id,business_id,provider,external_id,name,scopes,tasks,
    grant_fingerprint,credentials,config_id,connected_by)
    VALUES (${connection},${business},'youtube','UCmetadata2026','Unsent account name','{}','{}',
      'fixture','fixture-unread-credentials','fixture',${owner})`;
    await sql`INSERT INTO social_studio_revisions(business_id,id,draft_id,version,request_hash,snapshot,approved_by,zone,schedule_consent,youtube_consent)
    VALUES (${business},${revision},${draft},1,'fixture',${JSON.stringify({
      content: storedDraft,
      assets: [],
    })}::jsonb,${owner},'UTC',false,true)`;
    await sql`INSERT INTO social_studio_targets(id,business_id,revision_id,draft_id,version,connection_id,provider,external_id,
    account_name,state,next_at,remote_id) VALUES (${post},${business},${revision},${draft},1,${connection},'youtube','UCmetadata2026',
    'Unsent account name','published',now(),'video-fixture')`;
    await sql`INSERT INTO social_inbox_posts(id,business_id,connection_id,provider,account_id,external_id)
    VALUES (${post},${business},${connection},'youtube','UCmetadata2026','video-fixture')`;
    await sql`INSERT INTO social_inbox_threads(id,post_id,root_external_id) VALUES (${thread},${post},'fixture-comment')`;
    await sql`INSERT INTO social_inbox_comments(id,post_id,thread_id,external_id,author_name,body,posted_at,updated_at)
    VALUES (${comment},${post},${thread},'fixture-comment','Private customer author','Private Inbox customer order',now(),now())`;

    const request = (method: string, payload?: unknown, who = owner, biz = business) =>
      app.request('/v1/social-studio/businesses/' + biz + '/suggestions', {
        method,
        headers: { authorization: 'Bearer ' + tokens.get(who), 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
    const english = {
      language: 'en',
      target: { platform: 'shared' },
      fields: ['title', 'caption', 'description', 'keywords', 'hashtags'],
      title: 'Coffee weekend',
      text: 'A fresh batch of light roast coffee.',
      details: 'Locally roasted coffee beans',
      tone: 'Warm',
      market: 'Chennai',
    };
    const tamil = {
      ...english,
      language: 'ta',
      target: { platform: 'youtube', format: 'Video' },
      fields: ['description'],
      details: 'புதிய வறுத்த காபி',
    };
    const results = {
      title: 'A Weekend for Coffee',
      caption: 'Meet our light roast.',
      description: 'Explore a fresh batch of locally roasted coffee.',
      keywords: 'light roast coffee, Chennai',
      hashtags: '#Coffee #Chennai',
    };
    const outbound: { url: string; body: Record<string, any> }[] = [];
    let outcome: 'normal' | 'exception' | 'junk' | 'partial' = 'normal';
    t.mock.method(globalThis, 'fetch', async (input: string | URL, init: RequestInit = {}) => {
      const body = JSON.parse(String(init.body));
      outbound.push({ url: String(input), body });
      if (outcome === 'exception') throw new Error('fixture sensitive provider error');
      const context = JSON.parse(body.messages[1].content);
      const requested = Object.keys(context.limits);
      const response =
        outcome === 'junk'
          ? { caption: 'Good', customerId: 'inbox-leak' }
          : outcome === 'partial'
          ? { title: 'Valid title', caption: [] }
          : context.language.includes('Tamil')
          ? { description: 'சென்னையில் புதிதாக வறுத்த காபியைப் பற்றி அறிந்துகொள்ளுங்கள்.' }
          : Object.fromEntries(requested.map((field) => [field, results[field as keyof typeof results]]));
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(response) } }],
      });
    });

    await t.test('disabled, unauthorized and malformed requests never reach the provider', async () => {
      assert.deepEqual(await (await request('GET')).json(), { enabled: false, includesMedia: false });
      assert.equal((await request('POST', english)).status, 503);
      process.env.SOCIAL_STUDIO_AI_ENABLED = 'true';
      assert.equal((await request('POST', english, analyst)).status, 403);
      assert.equal((await request('POST', english, stranger)).status, 403);
      assert.equal(
        (await request('POST', { ...english, comments: ['Private Inbox customer order'] })).status,
        400,
      );
      assert.equal(
        (await request('POST', { ...english, target: { platform: 'facebook', format: 'invalid' } })).status,
        400,
      );
      assert.equal((await request('POST', { ...english, mediaId: randomUUID() })).status, 409);
      assert.equal(outbound.length, 0);
      assert.equal(
        studioSuggestionRequestSchema.safeParse({ ...english, fields: ['caption', 'caption'] }).success,
        false,
      );
    });

    await t.test('English and Tamil use only explicitly submitted composer inputs', async () => {
      const en = await request('POST', english, creator);
      assert.equal(en.status, 200, await en.clone().text());
      assert.match(en.headers.get('cache-control') ?? '', /no-store/);
      const { suggestions, expiresAt } = await en.json();
      assert.deepEqual(suggestions, results);
      assert.ok(Date.parse(expiresAt) > Date.now());
      const ta = await request('POST', tamil);
      assert.equal(ta.status, 200, await ta.clone().text());
      assert.match((await ta.json()).suggestions.description, /காபி/);
      for (const { url, body } of outbound) {
        assert.equal(url, 'https://api.openai.com/v1/chat/completions');
        assert.deepEqual(
          body.messages.map((message: { role: string }) => message.role),
          ['system', 'user'],
        );
        assert.equal(body.store, false);
        assert.equal(Object.hasOwn(body, 'tools'), false);
        const context = body.messages[1].content as string;
        assert.doesNotMatch(
          context,
          /Private Inbox customer order|Private customer author|Private business name|Private membership name|Unsent account name|Unsubmitted draft|fixture-unread-credentials/,
        );
        for (const id of [business, owner, connection, draft, thread, comment])
          assert.ok(!context.includes(id));
      }
      assert.equal(JSON.parse(outbound[0].body.messages[1].content).draftCopy, english.text);
      const [row] =
        await sql`SELECT version,content FROM social_studio_drafts WHERE business_id=${business} AND id=${draft}`;
      assert.equal(row.version, 1);
      assert.deepEqual(row.content, storedDraft);
    });

    await t.test('malformed output is safe and only valid requested fields are returned', async () => {
      outcome = 'exception';
      const failure = await request('POST', english);
      assert.equal(failure.status, 503);
      assert.doesNotMatch(await failure.text(), /fixture sensitive provider error/);
      outcome = 'junk';
      const unrequested = await request('POST', { ...english, fields: ['caption'] });
      assert.equal(unrequested.status, 503);
      assert.doesNotMatch(await unrequested.text(), /inbox-leak/);
      outcome = 'partial';
      const partial = await request('POST', { ...english, fields: ['title', 'caption'] });
      assert.equal(partial.status, 200);
      assert.deepEqual((await partial.json()).suggestions, { title: 'Valid title' });
      outcome = 'normal';
    });

    await t.test('concurrent requests share one daily budget across creators and owners', async () => {
      process.env.SOCIAL_STUDIO_AI_DAILY_LIMIT = '1';
      await sql`DELETE FROM social_studio_ai_usage WHERE business_id=${business}`;
      const calls = outbound.length;
      const responses = await Promise.all([
        request('POST', english, owner),
        request('POST', english, creator),
      ]);
      assert.deepEqual(responses.map((response) => response.status).sort(), [200, 429]);
      assert.equal(outbound.length, calls + 1);
      assert.equal((await request('POST', english, stranger, other)).status, 200);
      const counters =
        await sql`SELECT used FROM social_studio_ai_usage WHERE business_id IN (${business},${other})`;
      assert.deepEqual(
        counters.map((row) => row.used),
        [1, 1],
      );
    });
  },
);
