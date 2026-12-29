export {};
let mockScriptURL: string | undefined;
let mockTurboScriptURL: string | undefined;
let mockPlatform = 'ios';
let mockBuildInfo: {staging: boolean; stagingApiOrigin?: string} | undefined;
jest.mock('react-native', () => ({
  NativeModules: {
    SourceCode: { get scriptURL() { return mockScriptURL; } },
    get KnockBuildInfo() { return mockBuildInfo; },
  },
  Platform: { get OS() { return mockPlatform; } },
  TurboModuleRegistry: {
    get: (name: string) => name === 'SourceCode'
      ? { getConstants: () => ({ scriptURL: mockTurboScriptURL }) }
      : null,
  },
}));
function load(
  debug: boolean,
  url?: string,
  platform = 'ios',
  buildInfo?: typeof mockBuildInfo,
  turboUrl?: string,
) {
  jest.resetModules();
  mockScriptURL = url;
  mockTurboScriptURL = turboUrl;
  mockPlatform = platform;
  mockBuildInfo = buildInfo;
  Object.defineProperty(global, '__DEV__', { value: debug, configurable: true, writable: true });
  return require('../api/config') as typeof import('../api/config');
}
afterEach(() => { Object.defineProperty(global, '__DEV__', { value: true, configurable: true, writable: true }); });
test('ordinary Metro launches use production API and retain production storage', () => {
  const config = load(true, 'http://localhost:8081/index.bundle?platform=ios&dev=true');
  expect(config.APP_ENVIRONMENT).toBe('production');
  expect(config.getApiBaseUrl()).toBe('https://api.anticlock.online');
  expect(config.scopedStorageId('anticlock-storage')).toBe('anticlock-storage');
});
test.each(['ios', 'android'])('%s development server selects Docker and isolated storage', platform => {
  const config = load(true, 'http://localhost:8082/index.bundle?dev=true', platform);
  expect(config.APP_ENVIRONMENT).toBe('development');
  expect(config.getApiBaseUrl()).toBe(platform === 'ios' ? 'http://localhost:4000' : 'http://10.0.2.2:4000');
  expect(config.scopedStorageId('anticlock-storage')).toBe('anticlock-storage.development');
  expect(config.scopedStorageId('deep-link-storage')).toBe('deep-link-storage.development');
});
test('release runtime always uses production, even with a development server URL', () => {
  const config = load(false, 'http://localhost:8082/index.bundle?dev=false');
  expect(config.getApiBaseUrl()).toBe('https://api.anticlock.online');
  expect(config.APP_ENVIRONMENT).toBe('production');
});
test('bridgeless Android resolves the Metro URL through the SourceCode TurboModule', () => {
  const config = load(
    true, undefined, 'android', undefined, 'http://127.0.0.1:8082/index.bundle?dev=true',
  );
  expect(config.APP_ENVIRONMENT).toBe('development');
  expect(config.getApiBaseUrl()).toBe('http://10.0.2.2:4000');
  expect(config.scopedStorageId('anticlock-storage')).toBe('anticlock-storage.development');
});
test('staging release uses the configured HTTPS origin and isolated storage', () => {
  const config = load(false, undefined, 'ios', {
    staging: true,
    stagingApiOrigin: 'https://staging-api.example.com/',
  });
  expect(config.APP_ENVIRONMENT).toBe('staging');
  expect(config.getApiBaseUrl()).toBe('https://staging-api.example.com');
  expect(config.scopedStorageId('anticlock-storage')).toBe('anticlock-storage.staging');
});
test.each([
  undefined,
  'https://api.anticlock.online',
  'https://API.ANTICLOCK.ONLINE.',
  'https://example.com/path',
])(
  'staging leaves the API disabled for an unusable origin (%s)',
  stagingApiOrigin => {
    const config = load(false, undefined, 'ios', { staging: true, stagingApiOrigin });
    expect(config.getApiBaseUrl()).toBe('');
  },
);
test('environment cannot drift within a running session when the native URL changes', () => {
  const config = load(true, 'http://localhost:8081/index.bundle');
  mockScriptURL = 'http://localhost:8082/index.bundle';
  expect(config.getApiBaseUrl()).toBe('https://api.anticlock.online');
  expect(config.scopedStorageId('anticlock-storage')).toBe('anticlock-storage');
});
