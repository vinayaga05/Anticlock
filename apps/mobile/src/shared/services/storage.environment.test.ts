export {};
let mockEnvironment = 'production';
let mockOrigin = 'https://api.anticlock.online';
const mockStores = new Map<string, Map<string, string>>();
jest.mock('@/shared/config/runtimeEnvironment', () => ({
  get API_ORIGIN() {
    return mockOrigin;
  },
  scopedStorageId: (base: string) =>
    mockEnvironment === 'production' ? base : `${base}.development`,
}));
jest.mock('react-native-mmkv', () => ({
  createMMKV: ({ id }: { id: string }) => {
    if (!mockStores.has(id)) mockStores.set(id, new Map());
    const store = mockStores.get(id)!;
    return {
      getString: (key: string) => store.get(key),
      set: (key: string, value: string) => store.set(key, value),
      remove: (key: string) => store.delete(key),
    };
  },
}));
function load(environment: string) {
  mockEnvironment = environment;
  mockOrigin =
    environment === 'production'
      ? 'https://api.anticlock.online'
      : 'http://localhost:4000';
  jest.resetModules();
  return require('./storage') as typeof import('./storage');
}
const session = (token: string) => ({
  token,
  user: { id: token, phone: '+919999999999', displayName: 'Test' },
  expiresAt: '2099-01-01T00:00:00Z',
});
beforeEach(() => mockStores.clear());
test('switching environments preserves separate logins and drafts, and development logout cannot clear production', () => {
  const production = load('production');
  production.setStoredSession(session('production-token'));
  production.storage.set('clip_composer_draft', 'production draft');
  const development = load('development');
  expect(development.getStoredSession()).toBeNull();
  expect(development.storage.getString('clip_composer_draft')).toBeUndefined();
  development.setStoredSession(session('development-token'));
  development.storage.set('clip_composer_draft', 'development draft');
  const restored = load('production');
  expect(restored.getStoredSession()?.token).toBe('production-token');
  expect(restored.storage.getString('clip_composer_draft')).toBe(
    'production draft',
  );
  load('development').clearStoredSession();
  expect(load('production').getStoredSession()?.token).toBe('production-token');
});
test('does not reuse an accidentally copied login for another API origin', () => {
  const production = load('production');
  production.setStoredSession(session('production-token'));
  mockStores.set(
    'anticlock-storage.development',
    new Map(mockStores.get('anticlock-storage')),
  );
  expect(load('development').getStoredSession()).toBeNull();
  expect(load('production').getStoredSession()?.token).toBe('production-token');
});
test('keeps legacy production sessions available for server revalidation', () => {
  mockStores.set(
    'anticlock-storage',
    new Map([['auth_session', JSON.stringify(session('legacy-production'))]]),
  );
  expect(load('production').getStoredSession()?.token).toBe(
    'legacy-production',
  );
  expect(load('development').getStoredSession()).toBeNull();
});
