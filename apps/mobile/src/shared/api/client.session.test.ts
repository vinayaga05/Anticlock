import { apiRequest, apiStream, setApiToken, setUnauthorizedHandler } from './client';
jest.mock('./config', () => ({ isApiEnabled: true, getApiBaseUrl: () => 'https://api.example.test' }));
const originalFetch = global.fetch; const originalXhr = global.XMLHttpRequest;
const unauthorized = jest.fn();
beforeEach(() => { unauthorized.mockClear(); setApiToken('old-session'); setUnauthorizedHandler(unauthorized); });
afterEach(() => { global.fetch = originalFetch; global.XMLHttpRequest = originalXhr; setApiToken(null); setUnauthorizedHandler(null); });

test.each([false, true])('JSON unauthorized response only expires its own session (switched=%s)', async switched => {
  let finish!: (value: unknown) => void;
  global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 401, statusText: 'Unauthorized', json: () => new Promise(resolve => { finish = resolve; }) });
  const request = apiRequest('/business'); const rejected = expect(request).rejects.toMatchObject({ status: 401 });
  await Promise.resolve();
  if (switched) setApiToken('new-session');
  finish({ error: { code: 'unauthorized', message: 'Expired' } }); await rejected;
  expect(unauthorized).toHaveBeenCalledTimes(switched ? 0 : 1);
});
test('an anonymous request cannot expire a session established while it was pending', async () => {
  setApiToken(null); let finish!: (value: unknown) => void;
  global.fetch = jest.fn().mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const request = apiRequest('/business'); const rejected = expect(request).rejects.toMatchObject({ status: 401 });
  setApiToken('new-session'); finish({ ok: false, status: 401, statusText: 'Unauthorized', json: async () => ({}) }); await rejected;
  expect(unauthorized).not.toHaveBeenCalled();
});
test.each([false, true])('stream unauthorized response only expires its own session (switched=%s)', async switched => {
  let xhr: any;
  global.XMLHttpRequest = class {
    status = 401; statusText = 'Unauthorized'; responseText = '{}';
    onload!: () => void; onprogress!: () => void; onerror!: () => void; onabort!: () => void;
    constructor() { xhr = this; }
    open() {} setRequestHeader() {} send() {} abort() { this.onabort?.(); }
  } as any;
  const request = apiStream('/stream', {}, () => {}); const rejected = expect(request).rejects.toMatchObject({ status: 401 });
  if (switched) setApiToken('new-session'); xhr.onload(); await rejected;
  expect(unauthorized).toHaveBeenCalledTimes(switched ? 0 : 1);
});

const searchPath = '/v1/marketplace/providers/search';
const search = () => apiRequest(searchPath, { method: 'POST', body: JSON.stringify({ categoryId: 'rooms.hotel' }) });
const reply = (status: number, data: unknown) => ({ ok: status === 200, status, json: async () => data });
const denied = reply(401, { error: { code: 'unauthorized' } });

test('provider search checks the session and retries once as the same viewer', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(denied)
    .mockResolvedValueOnce(reply(200, { user: { id: 'viewer' } }))
    .mockResolvedValueOnce(reply(200, { data: [] }));
  global.fetch = fetch;
  await expect(search()).resolves.toEqual({ data: [] });
  expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([searchPath, '/auth/mobile/me', searchPath]);
  expect(fetch.mock.calls.every(([, init]) => init.headers.get('Authorization') === 'Bearer old-session')).toBe(true);
  expect(unauthorized).not.toHaveBeenCalled();
});

test.each([401, 503])('session confirmation status %s never retries the search anonymously', async status => {
  const fetch = jest.fn().mockResolvedValueOnce(denied).mockResolvedValueOnce(reply(status, {}));
  global.fetch = fetch;
  await expect(search()).rejects.toMatchObject({ status });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(unauthorized).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
});

test('repeated provider rejection cannot sign out a confirmed session', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(denied)
    .mockResolvedValueOnce(reply(200, { user: { id: 'viewer' } })).mockResolvedValueOnce(denied);
  global.fetch = fetch;
  await expect(search()).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(unauthorized).not.toHaveBeenCalled();
});

test('account change during provider revalidation prevents replay', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(denied).mockImplementationOnce(async () => {
    setApiToken('new-session');
    return reply(200, { user: { id: 'viewer' } });
  });
  global.fetch = fetch;
  await expect(search()).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(unauthorized).not.toHaveBeenCalled();
});
