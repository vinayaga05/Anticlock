import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { graphVersion, oauthConfig } from '../oauth/config.js';
import type { Credentials } from '../oauth/providers.js';

export type PublicReplySource = {
  provider: 'facebook' | 'instagram' | 'youtube';
  accountId: string;
  postId: string;
  commentId: string;
  parentId: string | null;
  credentials: Credentials;
  postAliases?: readonly string[];
  youtubeThreadId?: string;
  takeYoutubeQuota?: (units: number) => Promise<boolean>;
};

type FailureKind = 'blocked' | 'needs_reconnect' | 'retry' | 'needs_review';

export class PublicReplyError extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string,
    readonly retryAfterSeconds?: number,
    readonly remoteId?: string,
  ) {
    super(message);
    this.name = 'PublicReplyError';
  }
}

export const providerId = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,179}$/);
export function safeReplyId(value: string) {
  if (!providerId.safeParse(value).success) {
    throw new PublicReplyError('blocked', 'This comment has an unsupported provider ID.');
  }
  return value;
}

const providerError = z.object({
  error: z.object({
    code: z.number().optional(),
    error_subcode: z.number().optional(),
    is_transient: z.boolean().optional(),
    status: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().max(100) })).optional(),
  }),
});

function retryDelay(response: Response, fallback: number) {
  const raw = response.headers.get('retry-after')?.trim() ?? '';
  const seconds = /^\d+$/.test(raw) ? Number(raw) : Math.ceil((Date.parse(raw) - Date.now()) / 1000);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 86400) : fallback;
}

function unavailable(writing: boolean, remoteId?: string) {
  return writing
    ? new PublicReplyError(
        'needs_review',
        'The provider did not confirm the reply. Check the original conversation before sending again.',
        undefined,
        remoteId,
      )
    : new PublicReplyError('retry', 'The provider could not check this comment. Try again shortly.');
}

async function limitedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let content = '';
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 512 * 1024) return null;
      content += decoder.decode(value, { stream: true });
    }
    return JSON.parse(content + decoder.decode()) as unknown;
  } catch {
    return null;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function reject(response: Response, payload: unknown, writing: boolean): never {
  const parsed = providerError.safeParse(payload);
  const error = parsed.success ? parsed.data.error : undefined;
  const code = error?.code ?? 0;
  const reasons = error?.errors?.map((entry) => entry.reason) ?? [];
  const has = (...values: string[]) => values.some((reason) => reasons.includes(reason));
  const status = response.status;
  if (status >= 500 || status === 408) throw unavailable(writing);
  if (has('quotaExceeded', 'dailyLimitExceeded', 'dailyLimitExceededUnreg')) {
    throw new PublicReplyError('retry', 'The provider reply quota is exhausted.', retryDelay(response, 3600));
  }
  if (
    status === 429 ||
    [4, 17, 32, 613, 80001, 80004].includes(code) ||
    error?.status === 'RESOURCE_EXHAUSTED' ||
    has('rateLimitExceeded', 'userRateLimitExceeded', 'commentRateLimitExceeded')
  ) {
    throw new PublicReplyError(
      'retry',
      'The provider is limiting reply requests.',
      retryDelay(response, 300),
    );
  }
  if (
    status === 404 ||
    (code === 100 && error?.error_subcode === 33) ||
    has(
      'commentsDisabled',
      'operationNotSupported',
      'commentNotFound',
      'parentCommentNotFound',
      'videoNotFound',
    )
  ) {
    throw new PublicReplyError('blocked', 'The provider no longer allows replies to this comment.');
  }
  if (
    status === 401 ||
    [10, 102, 190, 200, 283, 459].includes(code) ||
    has('accountDelegationForbidden', 'ineligibleAccount', 'insufficientPermissions')
  ) {
    throw new PublicReplyError('needs_reconnect', 'Reconnect the provider account with permission to reply.');
  }
  if (error?.is_transient || has('processingFailure', 'backendError')) {
    throw unavailable(writing);
  }
  if (status === 403 && (code === 368 || has('forbidden', 'commentDisabled'))) {
    throw new PublicReplyError('blocked', 'The provider has restricted replies from this account.');
  }
  if (status === 403) {
    throw new PublicReplyError('needs_reconnect', 'Reconnect the provider account with permission to reply.');
  }
  if (status >= 400 && status < 500) {
    throw new PublicReplyError(
      'blocked',
      'The provider rejected this reply. Check the comment and reply text.',
    );
  }
  throw unavailable(writing);
}

const getSchema = z.object({}).passthrough();

/**
 * Never retain provider error bodies. Only explicit provider rejections are
 * safe to retry after a write request.
 */
async function request<T>(
  url: URL,
  accessToken: string,
  schema: z.ZodType<T>,
  options: { body?: URLSearchParams | string; json?: boolean; allowMissing?: boolean } = {},
): Promise<T | null> {
  const writing = options.body !== undefined;
  let response: Response;
  try {
    response = await fetch(url, {
      method: writing ? 'POST' : 'GET',
      headers: {
        authorization: 'Bearer ' + accessToken,
        ...(options.json ? { 'content-type': 'application/json' } : {}),
      },
      body: options.body,
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw unavailable(writing);
  }
  if (options.allowMissing && !writing && response.status === 404) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const payload = await limitedJson(response);
  if (!response.ok) reject(response, payload, writing);
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    const possibleId = getSchema.safeParse(payload);
    const knownId = providerId.safeParse(possibleId.success ? possibleId.data.id : undefined);
    throw unavailable(writing, knownId.success ? knownId.data : undefined);
  }
  return parsed.data;
}

export async function metaReplyRequest<T>(
  source: PublicReplySource,
  object: string,
  schema: z.ZodType<T>,
  options: { fields: string } | { edge: 'comments' | 'replies'; message: string },
) {
  const id = safeReplyId(object);
  const config = oauthConfig(source.provider);
  const accessToken =
    source.provider === 'facebook' ? source.credentials.pageAccess : source.credentials.access;
  if (!config || !accessToken) {
    throw new PublicReplyError('needs_reconnect', 'Reconnect the provider account with permission to reply.');
  }
  const proof = createHmac('sha256', config.secret).update(accessToken).digest('hex');
  const url = new URL(
    'https://graph.facebook.com/' + graphVersion + '/' + id + ('edge' in options ? '/' + options.edge : ''),
  );
  if ('edge' in options) {
    return request(url, accessToken, schema, {
      body: new URLSearchParams({ message: options.message, appsecret_proof: proof }),
    });
  }
  url.search = new URLSearchParams({ fields: options.fields, appsecret_proof: proof }).toString();
  return request(url, accessToken, schema);
}

export async function youtubeReplyRequest<T>(
  source: PublicReplySource,
  route: 'comments' | 'commentThreads',
  query: Record<string, string>,
  schema: z.ZodType<T>,
  options: { body?: Record<string, unknown>; allowMissing?: boolean } = {},
) {
  const token = source.credentials.access;
  if (!token) {
    throw new PublicReplyError('needs_reconnect', 'Reconnect the YouTube channel with permission to reply.');
  }
  const units = options.body ? 50 : 1;
  if (source.takeYoutubeQuota && !(await source.takeYoutubeQuota(units))) {
    throw new PublicReplyError('retry', 'The daily YouTube reply budget is exhausted.', 3600);
  }
  const url = new URL('https://youtube.googleapis.com/youtube/v3/' + route);
  url.search = new URLSearchParams(query).toString();
  return request(url, token, schema, {
    body: options.body ? JSON.stringify(options.body) : undefined,
    json: options.body !== undefined,
    allowMissing: options.allowMissing,
  });
}
