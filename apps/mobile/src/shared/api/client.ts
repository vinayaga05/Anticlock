import { PERSONAL_PLAY_EDITION, PLAY_EDITION_HEADER } from '@anticlock/contracts/play-edition';
import { isHealthRequest, isHealthRecord, healthFeaturesEnabled, releaseResponse } from '@/shared/config/releaseFeatures';
import { getApiBaseUrl, isApiEnabled } from './config';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let bearerToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setApiToken(token: string | null) {
  bearerToken = token;
}

export function getApiToken() {
  return bearerToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;

function consumeSseLines(
  chunk: string,
  carry: string,
  onEvent: (payload: string) => void,
): string {
  const combined = carry + chunk;
  const parts = combined.split('\n');
  const rest = parts.pop() ?? '';
  for (const line of parts) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload) continue;
    onEvent(payload);
  }
  return rest;
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<T> {
  return requestJson<T>(path, init, timeoutMs, true);
}

async function requestJson<T>(
  path: string,
  init: RequestInit,
  timeoutMs: number,
  canRetrySearch: boolean,
): Promise<T> {
  if (!isApiEnabled) {
    throw new ApiError(0, 'api_disabled', 'API_BASE_URL is not configured');
  }

  let requestBody: unknown;
  if (typeof init.body === 'string') {
    try { requestBody = JSON.parse(init.body); } catch { /* not JSON */ }
  }
  if (isHealthRequest(path, requestBody)) {
    throw new ApiError(403, 'feature_unavailable', 'This service is not available in this version of Knock.');
  }

  const requestToken = bearerToken;
  const headers = new Headers(init.headers);
  if (!healthFeaturesEnabled) headers.set(PLAY_EDITION_HEADER, PERSONAL_PLAY_EDITION);
  if (!headers.has('Content-Type') && !(init.body instanceof ArrayBuffer) && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (requestToken) headers.set('Authorization', `Bearer ${requestToken}`);

  const controller = new AbortController();
  const cancelRequest = () => controller.abort();
  if (init.signal?.aborted) cancelRequest();
  else init.signal?.addEventListener('abort', cancelRequest, { once: true });
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${getApiBaseUrl()}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiError(
        0,
        'request_timeout',
        'Request timed out. Check your network or API server.',
      );
    }
    throw new ApiError(
      0,
      'network_error',
      'Could not reach the server. Check your network or API URL.',
    );
  } finally {
    clearTimeout(timeout);
    init.signal?.removeEventListener('abort', cancelRequest);
  }

  if (!res.ok) {
    let code = 'request_failed';
    let message = res.statusText;
    let retryAfterSeconds: number | undefined;
    try {
      const body = (await res.json()) as {
        error?: { code?: string; message?: string; retryAfterSeconds?: number };
      };
      code = body.error?.code ?? code;
      message = body.error?.message ?? message;
      const retry = body.error?.retryAfterSeconds;
      if (typeof retry === 'number' && Number.isFinite(retry) && retry > 0) retryAfterSeconds = Math.ceil(retry);
    } catch {
      /* ignore */
    }
    // A delayed response from an old account must not sign out a new session.
    if (res.status === 401 && requestToken && bearerToken === requestToken) {
      // Provider discovery is a read. Confirm the session before signing out
      // the whole app, and only replay with the same authenticated viewer.
      if (path === '/v1/marketplace/providers/search' && init.method === 'POST') {
        if (canRetrySearch && !init.signal?.aborted) {
          const me = await apiRequest<{ user: { id: string } }>(
            '/auth/mobile/me', { signal: init.signal }, timeoutMs,
          );
          if (me?.user?.id && bearerToken === requestToken && !init.signal?.aborted) {
            return requestJson<T>(path, init, timeoutMs, false);
          }
        }
      } else {
        onUnauthorized?.();
      }
    }
    throw new ApiError(res.status, code, message, retryAfterSeconds);
  }

  const data: unknown = await res.json();
  // A direct detail link must fail rather than display a health provider.
  if (!healthFeaturesEnabled && (isHealthRecord(data) ||
    (data && typeof data === 'object' && !Array.isArray(data) && Object.values(data).some(isHealthRecord)))) {
    throw new ApiError(403, 'feature_unavailable', 'This service is not available in this version of Knock.');
  }
  return releaseResponse(data) as T;
}

/** Thin POST/GET helper used by messages/Stream Chat (matches apiRequest JSON body). */
export const apiClient = {
  post<T>(path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
    return apiRequest<T>(path, {
      ...init,
      method: 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  },
  get<T>(path: string, init: RequestInit = {}): Promise<T> {
    return apiRequest<T>(path, {
      ...init,
      method: 'GET',
    });
  },
};

/**
 * SSE client for Genie. React Native's fetch often has no ReadableStream
 * (`response.body.getReader`), so we use XMLHttpRequest which supports
 * incremental `onprogress` text responses.
 */
export async function apiStream<TEvent>(
  path: string,
  body: unknown,
  onEvent: (event: TEvent) => void,
  init: { signal?: AbortSignal } = {},
): Promise<void> {
  if (isHealthRequest(path, body)) {
    throw new ApiError(403, 'feature_unavailable', 'This feature is not available in this version of Knock.');
  }
  const requestToken = bearerToken;
  if (!isApiEnabled) {
    throw new ApiError(0, 'api_disabled', 'API_BASE_URL is not configured');
  }

  const emit = (payload: string) => {
    try {
      onEvent(JSON.parse(payload) as TEvent);
    } catch {
      /* ignore malformed chunks */
    }
  };

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let seen = 0;
    let carry = '';
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    const ingest = () => {
      const text = xhr.responseText ?? '';
      if (text.length <= seen) return;
      const chunk = text.slice(seen);
      seen = text.length;
      carry = consumeSseLines(chunk, carry, emit);
    };

    xhr.open('POST', `${getApiBaseUrl()}${path}`);
    xhr.setRequestHeader('Content-Type', 'application/json');
    if (!healthFeaturesEnabled) xhr.setRequestHeader(PLAY_EDITION_HEADER, PERSONAL_PLAY_EDITION);
    xhr.setRequestHeader('Accept', 'text/event-stream');
    if (requestToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${requestToken}`);
    }
    xhr.responseType = 'text';

    xhr.onprogress = ingest;
    xhr.onload = () => {
      ingest();
      if (carry.trim().startsWith('data:')) {
        emit(carry.trim().slice(5).trim());
        carry = '';
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        succeed();
        return;
      }

      if (xhr.status === 401 && requestToken && bearerToken === requestToken) {
        onUnauthorized?.();
      }

      let code = 'stream_failed';
      let message = xhr.statusText || `Request failed (${xhr.status})`;
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          error?: { code?: string; message?: string };
        };
        code = parsed.error?.code ?? code;
        message = parsed.error?.message ?? message;
      } catch {
        /* keep defaults */
      }
      fail(new ApiError(xhr.status, code, message));
    };

    xhr.onerror = () => {
      fail(
        new ApiError(
          0,
          'network_error',
          'Could not reach the server. Check your network or API URL.',
        ),
      );
    };

    xhr.onabort = () => {
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      fail(abortErr);
    };

    if (init.signal) {
      if (init.signal.aborted) {
        xhr.abort();
        return;
      }
      init.signal.addEventListener(
        'abort',
        () => {
          xhr.abort();
        },
        { once: true },
      );
    }

    try {
      xhr.send(JSON.stringify(body));
    } catch (err) {
      fail(
        err instanceof Error
          ? err
          : new ApiError(0, 'network_error', 'Could not start stream request'),
      );
    }
  });
}
