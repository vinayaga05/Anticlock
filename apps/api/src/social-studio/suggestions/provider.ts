import { z } from 'zod';
import { getModelCapabilities } from '../../assistant/ai/model-capabilities.js';
import { loadAiProviderConfig } from '../../config/ai-provider.config.js';
import { ApiError } from '../../lib/httpError.js';

const fieldNames = ['title', 'caption', 'description', 'keywords', 'hashtags'] as const;
type SuggestionField = (typeof fieldNames)[number];
type SuggestionInput = {
  instruction: string;
  context: string;
  image?: { dataUrl: string };
  fields: readonly SuggestionField[];
  signal?: AbortSignal;
};

const maxInputBytes = 48 * 1024;
const maxResponseBytes = 64 * 1024;
const maxImageUrlBytes = 1024 * 1024;
const imageDataUrl = /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/;
const completion = z.object({
  choices: z.tuple([
    z.object({
      finish_reason: z.literal('stop'),
      message: z.object({
        content: z.string().min(2),
        refusal: z.null().optional(),
        tool_calls: z.array(z.unknown()).max(0).nullish(),
        function_call: z.null().optional(),
      }),
    }),
  ]),
});

function configuredProvider(env: NodeJS.ProcessEnv) {
  if (env.SOCIAL_STUDIO_ENABLED !== 'true' || env.SOCIAL_STUDIO_AI_ENABLED !== 'true') return null;

  try {
    const config = loadAiProviderConfig({ ...env, AI_FALLBACK_PROVIDER: undefined });
    const provider = config.activeProvider;
    const settings = config[provider];
    const url = new URL(settings.baseURL);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (
      url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && loopback && env.NODE_ENV !== 'production')
    ) {
      return null;
    }
    if (url.username || url.password || url.search || url.hash) return null;
    url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions';
    const apiKey = settings.apiKey?.trim();
    if (!apiKey) return null;

    const model = env.SOCIAL_STUDIO_AI_MODEL?.trim() || settings.model;
    // The documented OpenAI Chat Completions vision models and their dated
    // snapshots can receive a still. Other model overrides get text only.
    const capabilityModel = model.replace(/-\d{4}-\d{2}-\d{2}$/, '');
    const imageModels = ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-nano', 'gpt-4o', 'gpt-4o-mini'];
    return {
      url,
      apiKey,
      provider,
      model,
      timeoutMs: Math.min(config.requestTimeoutMs, 30_000),
      includesMedia:
        provider === 'openai' &&
        env.SOCIAL_STUDIO_AI_VISION_ENABLED === 'true' &&
        imageModels.includes(capabilityModel),
      strictJson:
        provider === 'openai' &&
        (imageModels.includes(capabilityModel) || getModelCapabilities(capabilityModel).supportsJsonSchema),
    };
  } catch {
    return null;
  }
}

export function studioSuggestionProviderStatus(env = process.env) {
  const config = configuredProvider(env);
  return { enabled: config !== null, includesMedia: config?.includesMedia ?? false };
}

function unavailable() {
  return new ApiError(503, 'studio_ai_unavailable', 'AI suggestions are temporarily unavailable.');
}

function invalidOutput() {
  return new ApiError(503, 'studio_ai_invalid_output', 'The provider did not return usable suggestions.');
}

async function readCompletion(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw invalidOutput();

  let size = 0;
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) {
        void reader.cancel().catch(() => {});
        throw invalidOutput();
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  try {
    const result = completion.safeParse(JSON.parse(Buffer.concat(chunks, size).toString('utf8')));
    if (!result.success) throw invalidOutput();
    const suggestions: unknown = JSON.parse(result.data.choices[0].message.content);
    if (!suggestions || typeof suggestions !== 'object' || Array.isArray(suggestions)) {
      throw invalidOutput();
    }
    return suggestions;
  } catch {
    throw invalidOutput();
  }
}

export async function generateStudioSuggestion(input: SuggestionInput): Promise<unknown> {
  const config = configuredProvider(process.env);
  if (!config) throw unavailable();
  if (input.image && !config.includesMedia) {
    throw new ApiError(
      400,
      'studio_ai_media_unavailable',
      'Media analysis is unavailable with the selected AI provider.',
    );
  }
  const fields = [...new Set(input.fields)];
  if (
    !fields.length ||
    !fields.every((field) => fieldNames.includes(field)) ||
    Buffer.byteLength(input.instruction) + Buffer.byteLength(input.context) > maxInputBytes ||
    (input.image &&
      (input.image.dataUrl.length > maxImageUrlBytes || !imageDataUrl.test(input.image.dataUrl)))
  ) {
    throw new ApiError(
      400,
      'studio_ai_invalid_input',
      'The suggestion request has invalid fields or exceeds the size limit.',
    );
  }

  const format = {
    type: 'object',
    properties: Object.fromEntries(fields.map((field) => [field, { type: 'string' }])),
    additionalProperties: false,
    required: fields,
  };
  const system = [
    input.instruction,
    `Return only a JSON object matching this structure: ${JSON.stringify(format)}`,
  ].join('\n');
  const content = input.image
    ? [
        { type: 'text', text: input.context },
        { type: 'image_url', image_url: { url: input.image.dataUrl, detail: 'low' } },
      ]
    : input.context;
  const timeout = AbortSignal.timeout(config.timeoutMs);
  const signal = input.signal ? AbortSignal.any([timeout, input.signal]) : timeout;

  try {
    // A new call keeps assistant history, tools, traces, and stored provider
    // conversation state outside the suggestion workflow.
    const response = await fetch(config.url, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content },
        ],
        response_format: config.strictJson
          ? { type: 'json_schema', json_schema: { name: 'studio_suggestions', strict: true, schema: format } }
          : { type: 'json_object' },
        max_completion_tokens: 2048,
        ...(config.provider === 'openai' ? { store: false } : {}),
        ...(config.provider === 'groq' && /^openai\/gpt-oss-(20b|120b)$/.test(config.model)
          ? { reasoning_effort: 'low', include_reasoning: false }
          : {}),
      }),
      signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 429) {
        throw new ApiError(
          429,
          'studio_ai_rate_limited',
          'The AI provider is busy. Wait a moment and try again.',
        );
      }
      throw unavailable();
    }
    return await readCompletion(response);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw unavailable();
  }
}
