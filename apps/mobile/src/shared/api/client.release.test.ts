import { apiRequest } from './client';
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('./config', () => ({ isApiEnabled: true, getApiBaseUrl: () => 'https://api.example.test' }));
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test('Android sends restored health service requests and stops advertising the restricted edition', async () => {
  const request = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  global.fetch = request;
  await apiRequest('/v1/fitness/assessment', { method: 'POST', body: '{}' });
  await apiRequest('/v1/bookings', { method: 'POST', body: JSON.stringify({ categoryId: 'health.doctors' }) });
  expect(request).toHaveBeenCalledTimes(2);
  for (const [, init] of request.mock.calls) expect(new Headers(init.headers).has('X-Knock-Edition')).toBe(false);
});

test('Android preserves health search results and opens direct health provider responses', async () => {
  const medical = { id: 'provider-1', categoryIds: ['health.doctors'] };
  const plumber = { id: 'provider-2', categoryIds: ['home.plumber'] };
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [medical, plumber] }) });
  await expect(apiRequest('/v1/marketplace/providers')).resolves.toEqual({ data: [medical, plumber] });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ profile: medical }) });
  await expect(apiRequest('/v1/businesses/provider-1')).resolves.toEqual({ profile: medical });
});
