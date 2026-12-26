export class StudioError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

export async function studioRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const file = body instanceof File;
  const response = await fetch('/api/studio/' + path, {
    method,
    cache: 'no-store',
    headers: {
      'X-Knock-Studio': '1',
      ...(body ? { 'Content-Type': file ? body.type : 'application/json' } : {}),
    },
    body: file ? body : JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    if (response.status === 401 && !path.startsWith('otp/'))
      window.dispatchEvent(new Event('studio-expired'));
    throw new StudioError(
      result?.error?.message ?? 'Knock could not complete this request.',
      response.status,
      result?.error?.code,
    );
  }
  return result;
}

export function errorText(error: unknown) {
  if (error instanceof StudioError) {
    if (error.code === 'USERNAME_REQUIRED') return 'Finish setting up your username in Knock and try again.';
    return error.message;
  }
  return 'Connection interrupted. Check your connection and try again.';
}
