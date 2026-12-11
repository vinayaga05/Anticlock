import {
  developmentApiOrigin,
  environmentStorageId,
  PRODUCTION_API_ORIGIN,
  resolveAppEnvironment,
} from './appEnvironment';

test.each([
  undefined,
  'file:///main.jsbundle',
  'http://localhost:8081/index.bundle',
  'http://10.1.0.20:8081/index.bundle',
  'bad-url',
])('defaults to production for %s', url => {
  expect(resolveAppEnvironment(true, url)).toBe('production');
});
test.each([
  'http://localhost:8082/index.bundle',
  'http://192.168.1.20:8082/index.bundle',
  'http://[::1]:8082/index.bundle',
])('uses local development only on its dedicated debug server: %s', url => {
  expect(resolveAppEnvironment(true, url)).toBe('development');
  expect(resolveAppEnvironment(false, url)).toBe('production');
});
test('release builds cannot opt into development even with a development bundle URL', () => {
  expect(
    resolveAppEnvironment(
      false,
      'http://localhost:8082/index.bundle?dev=false',
    ),
  ).toBe('production');
  expect(PRODUCTION_API_ORIGIN).toBe('https://api.anticlock.online');
});
test('uses host localhost for iOS and the host alias for Android', () => {
  expect(
    developmentApiOrigin('ios', 'http://localhost:8082/index.bundle'),
  ).toBe('http://localhost:4000');
  expect(
    developmentApiOrigin('android', 'http://localhost:8082/index.bundle'),
  ).toBe('http://10.0.2.2:4000');
  expect(
    developmentApiOrigin('ios', 'http://192.168.1.20:8082/index.bundle'),
  ).toBe('http://192.168.1.20:4000');
});
test('preserves production stores and isolates development sessions, drafts and links', () => {
  for (const store of ['anticlock-storage', 'deep-link-storage']) {
    expect(environmentStorageId(store, 'production')).toBe(store);
    expect(environmentStorageId(store, 'development')).toBe(
      `${store}.development`,
    );
  }
});
