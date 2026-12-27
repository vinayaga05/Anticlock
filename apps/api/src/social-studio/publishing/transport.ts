import { createHash } from 'node:crypto';
import type {
  DeliveryState,
  PublishingPreview,
  StudioAsset,
  StudioOAuthProvider,
} from '@anticlock/contracts/social-studio';
import type { Credentials } from '../oauth/providers.js';
import type { deliveryAsset } from '../assets.js';

export type Progress = {
  children?: string[];
  container?: string;
  child?: string;
  video?: string;
  session?: string;
  post?: string;
  photo?: string;
  transferred?: boolean;
  submitted?: boolean;
  reelUploadPath?: string;
  reelUploadFresh?: boolean;
};
export type Result = {
  state: DeliveryState;
  progress: Progress;
  delay?: number;
  detail?: string;
  url?: string;
};
export type Context = {
  id: string;
  provider: StudioOAuthProvider;
  external: string;
  credentials: Credentials;
  preview: PublishingPreview;
  assets: StudioAsset[];
  progress: Progress;
  uncertain: boolean;
  media: (asset: StudioAsset) => ReturnType<typeof deliveryAsset>;
  before: (final: boolean, progress?: Progress) => Promise<void>;
  requestId?: string;
};
export class DeliveryError extends Error {
  constructor(
    public kind: 'retry' | 'failed' | 'needs_reconnect' | 'review',
    message: string,
    public backoff = 0,
  ) {
    super(message);
  }
}
export function review(
  message = 'Confirmation unavailable. Check the provider before posting again.',
): never {
  throw new DeliveryError('review', message);
}
export function retry(message = 'Provider temporarily unavailable.'): never {
  throw new DeliveryError('retry', message);
}
export function remoteId(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(value)) review();
  return value;
}
export function retryAfter(response: Response) {
  const value = response.headers.get('retry-after')?.trim();
  if (!value) return;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
}
// The write fence is committed *before* any request capable of publishing.
// No provider error bodies, upload locations or signed asset URLs reach logs or clients.
export async function send(ctx: Context, url: URL | string, init: RequestInit, final = false, progress?: Progress) {
  if (init.method && init.method !== 'GET') await ctx.before(final, progress);
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(60000) });
  } catch {
    if (final) review();
    retry();
  }
  const trace = response.headers.get('x-fb-trace-id');
  const uploadTrace = response.headers.get('x-guploader-uploadid');
  if (ctx.provider !== 'youtube' && trace && /^[A-Za-z0-9_.-]{1,180}$/.test(trace)) ctx.requestId = trace;
  // Google can include the upload ID in diagnostics. Store only a correlation digest.
  if (ctx.provider === 'youtube' && uploadTrace && uploadTrace.length <= 512)
    ctx.requestId = createHash('sha256').update(uploadTrace).digest('hex');
  if (response.status === 308 && ctx.provider === 'youtube' && init.method === 'PUT') return response;
  if (response.ok) return response;
  if (response.status >= 500 || response.status === 408 || response.status < 400) {
    if (final) review();
    retry();
  }
  const data = (await response.json().catch(() => null)) as {
    error?: { code?: number; error_subcode?: number; is_transient?: boolean; errors?: { reason?: string }[] };
  } | null;
  const code = data?.error?.code;
  const subcode = data?.error?.error_subcode;
  const rateReasons = data?.error?.errors;
  const hasReason = (reason: string) =>
    Array.isArray(rateReasons) && rateReasons.some((error) => error?.reason === reason);
  if (hasReason('quotaExceeded') || (code === 9 && subcode === 2207042)) {
    throw new DeliveryError(
      'retry',
      'Provider publishing quota reached.',
      Math.max(3600, retryAfter(response) ?? 21600),
    );
  }
  if (
    subcode !== 2207051 &&
    (response.status === 429 ||
      [4, 17, 32, 613, 80001, 80002, 80004].includes(code ?? 0) ||
      hasReason('rateLimitExceeded') ||
      hasReason('userRateLimitExceeded'))
  ) {
    throw new DeliveryError(
      'retry',
      'Provider rate limit reached.',
      Math.max(60, retryAfter(response) ?? 300),
    );
  }
  if (ctx.provider === 'instagram' && code === 9007)
    throw new DeliveryError('retry', 'Instagram is still processing the container.', 60);
  if (
    response.status === 401 ||
    (ctx.provider !== 'youtube' && response.status === 403) ||
    hasReason('insufficientPermissions') ||
    [10, 102, 190, 200].includes(code ?? 0)
  )
    throw new DeliveryError('needs_reconnect', 'Verify account permissions and reconnect.');
  if (data?.error?.is_transient === true) {
    if (final) review();
    retry();
  }
  throw new DeliveryError(
    'failed',
    'Provider rejected this request (HTTP ' +
      response.status +
      (Number.isInteger(code) ? ', code ' + code : '') +
      '). Check the account and media.',
  );
}
export async function json(response: Response) {
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== 'object' || Array.isArray(result)) review();
  return result as Record<string, unknown>;
}
export function nativeLink(value: unknown, host: 'facebook.com' | 'instagram.com') {
  if (typeof value !== 'string' || !URL.canParse(value)) return;
  const url = new URL(value);
  if (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    (url.hostname === host || url.hostname.endsWith('.' + host))
  ) {
    for (const key of url.searchParams.keys()) {
      if (/token|secret|signature|upload_id/i.test(key)) return;
    }
    return url.href;
  }
}
