import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { ApiError } from '../../lib/httpError.js';
import { generateStudioSuggestion, studioSuggestionProviderStatus } from './provider.js';

const studio = {
  NODE_ENV: 'test',
  SOCIAL_STUDIO_ENABLED: 'true',
  SOCIAL_STUDIO_AI_ENABLED: 'true',
  SOCIAL_STUDIO_AI_VISION_ENABLED: undefined,
  SOCIAL_STUDIO_AI_MODEL: undefined,
  AI_PROVIDER: 'openai',
  AI_FALLBACK_PROVIDER: undefined,
  AI_REQUEST_TIMEOUT_MS: '8000',
  OPENAI_API_KEY: 'openai-test-key',
  OPENAI_BASE_URL: 'https://api.openai.com/v1/',
  OPENAI_MODEL: 'gpt-4.1-mini',
  GROQ_API_KEY: 'groq-test-key',
  GROQ_BASE_URL: 'https://api.groq.com/openai/v1',
  GROQ_MODEL: 'openai/gpt-oss-20b',
};

const request = {
  instruction: 'Generate a title in Tamil.',
  context: 'A new book arrives today.',
  fields: ['title'],
} as const;
const output = { title: 'புதிய புத்தகம் இன்று வந்தது' };
const still = { dataUrl: 'data:image/jpeg;base64,/9j/YWJj' };

function configure(t: TestContext, changes: NodeJS.ProcessEnv = {}) {
  const values = { ...studio, ...changes };
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function result(content: unknown = output) {
  return Response.json({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }],
  });
}

test('only activates with Studio flags and a valid selected provider configuration', async (t) => {
  configure(t, { SOCIAL_STUDIO_AI_ENABLED: 'false' });
  const fetch = t.mock.method(globalThis, 'fetch', () => result());
  assert.deepEqual(studioSuggestionProviderStatus(), { enabled: false, includesMedia: false });
  await assert.rejects(generateStudioSuggestion(request), { code: 'studio_ai_unavailable' });
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(studioSuggestionProviderStatus({ ...studio, OPENAI_API_KEY: '' }).enabled, false);
  assert.equal(
    studioSuggestionProviderStatus({
      ...studio,
      NODE_ENV: 'production',
      OPENAI_BASE_URL: 'http://localhost/v1',
    }).enabled,
    false,
  );
  assert.equal(
    studioSuggestionProviderStatus({ ...studio, OPENAI_BASE_URL: 'https://api.openai.com/v1?token=secret' })
      .enabled,
    false,
  );
  assert.equal(
    studioSuggestionProviderStatus({ ...studio, AI_FALLBACK_PROVIDER: 'groq', GROQ_API_KEY: '' }).enabled,
    true,
  );
});

test('OpenAI uses exact field schema, omits all tools and history, and opts out of storage', async (t) => {
  configure(t);
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), 'https://api.openai.com/v1/chat/completions');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer openai-test-key');
    assert.equal(options.signal.aborted, false);
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'gpt-4.1-mini');
    assert.equal(body.store, false);
    assert.equal(body.max_completion_tokens, 2048);
    assert.deepEqual(Object.keys(body).sort(), [
      'max_completion_tokens',
      'messages',
      'model',
      'response_format',
      'store',
    ]);
    assert.deepEqual(
      body.messages.map((message: { role: string }) => message.role),
      ['system', 'user'],
    );
    assert.equal(body.messages[1].content, request.context);
    assert.deepEqual(body.response_format, {
      type: 'json_schema',
      json_schema: {
        name: 'studio_suggestions',
        strict: true,
        schema: {
          type: 'object',
          properties: { title: { type: 'string' }, keywords: { type: 'string' } },
          additionalProperties: false,
          required: ['title', 'keywords'],
        },
      },
    });
    return result({ ...output, keywords: 'புத்தகம், வாசிப்பு' });
  });
  assert.deepEqual(await generateStudioSuggestion({ ...request, fields: ['title', 'keywords'] }), {
    ...output,
    keywords: 'புத்தகம், வாசிப்பு',
  });
  assert.equal(fetch.mock.callCount(), 1);
});

test('Groq returns JSON Object suggestions in one call without falling through to OpenAI', async (t) => {
  configure(t, { AI_PROVIDER: 'groq', AI_FALLBACK_PROVIDER: 'openai' });
  let status = 200;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), 'https://api.groq.com/openai/v1/chat/completions');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'openai/gpt-oss-20b');
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.match(body.messages[0].content, /JSON object/);
    assert.equal(body.reasoning_effort, 'low');
    assert.equal(body.include_reasoning, false);
    assert.equal('tools' in body, false);
    assert.equal('store' in body, false);
    return status === 200 ? result() : new Response('private provider diagnostics', { status });
  });
  assert.deepEqual(await generateStudioSuggestion(request), output);
  status = 429;
  await assert.rejects(
    generateStudioSuggestion(request),
    (error) =>
      error instanceof ApiError &&
      error.status === 429 &&
      !error.message.includes('private provider diagnostics'),
  );
  status = 503;
  await assert.rejects(generateStudioSuggestion(request), { code: 'studio_ai_unavailable' });
  assert.equal(fetch.mock.callCount(), 3);
});

test('vision gates restrict provider and model and accept prepared inline stills only', async (t) => {
  configure(t, {
    SOCIAL_STUDIO_AI_VISION_ENABLED: 'true',
    SOCIAL_STUDIO_AI_MODEL: 'gpt-4.1-mini-2025-04-14',
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'gpt-4.1-mini-2025-04-14');
    assert.deepEqual(body.messages[1].content, [
      { type: 'text', text: request.context },
      { type: 'image_url', image_url: { url: still.dataUrl, detail: 'low' } },
    ]);
    return result();
  });
  assert.deepEqual(studioSuggestionProviderStatus(), { enabled: true, includesMedia: true });
  await assert.rejects(
    generateStudioSuggestion({ ...request, image: { dataUrl: 'https://private.example/photo' } }),
    {
      code: 'studio_ai_invalid_input',
    },
  );
  assert.deepEqual(await generateStudioSuggestion({ ...request, image: still }), output);
  process.env.AI_PROVIDER = 'groq';
  assert.deepEqual(studioSuggestionProviderStatus(), { enabled: true, includesMedia: false });
  await assert.rejects(generateStudioSuggestion({ ...request, image: still }), {
    code: 'studio_ai_media_unavailable',
  });
  process.env.AI_PROVIDER = 'openai';
  process.env.SOCIAL_STUDIO_AI_MODEL = 'custom-model';
  assert.equal(studioSuggestionProviderStatus().includesMedia, false);
  assert.equal(fetch.mock.callCount(), 1);
});

test('refuses truncated, oversized, tool-call, or invalid JSON responses using sanitized errors', async (t) => {
  configure(t);
  const errors = [
    Response.json({ choices: [{ finish_reason: 'length', message: { content: JSON.stringify(output) } }] }),
    Response.json({
      choices: [{ finish_reason: 'stop', message: { content: null, refusal: 'private diagnostics' } }],
    }),
    Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'private diagnostics' } }] }),
    Response.json({
      choices: [
        { finish_reason: 'stop', message: { content: JSON.stringify(output), tool_calls: [{ id: 'test' }] } },
      ],
    }),
    result({ title: 'x'.repeat(70_000) }),
    result([]),
  ];
  const count = errors.length;
  const fetch = t.mock.method(globalThis, 'fetch', async () => errors.shift()!);
  for (let i = 0; i < count; i += 1) {
    await assert.rejects(generateStudioSuggestion(request), { code: 'studio_ai_invalid_output' });
  }
  assert.equal(fetch.mock.callCount(), count);
});

test('bounds input before provider calls and propagates a caller abort without exposing diagnostics', async (t) => {
  configure(t);
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.signal.aborted, true);
    throw new Error('do not disclose provider details');
  });
  await assert.rejects(generateStudioSuggestion({ ...request, context: 'x'.repeat(50_000) }), {
    code: 'studio_ai_invalid_input',
  });
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(
    generateStudioSuggestion({ ...request, signal: abort.signal }),
    (error) =>
      error instanceof ApiError &&
      error.code === 'studio_ai_unavailable' &&
      !error.message.includes('provider details'),
  );
  assert.equal(fetch.mock.callCount(), 1);
});
