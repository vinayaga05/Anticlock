import {
  DEFAULT_UPDATE_POLICY,
  openPlayStore,
  playStoreUrl,
  requiresUpdate,
} from './updatePolicy';
const policy = { enabled: true, minimumVersionCode: 25, storeUrl: '' };
const packageName = 'com.anticlock.app';
const listing = `https://play.google.com/store/apps/details?id=${packageName}`;

it.each([
  [24, true],
  [25, false],
  [26, false],
])('build %i requires update: %s', (build, blocked) => {
  expect(requiresUpdate(build, policy)).toBe(blocked);
});
it('allows any build when enforcement is off or no policy exists', () => {
  expect(requiresUpdate(24, { ...policy, enabled: false })).toBe(false);
  expect(requiresUpdate(24, DEFAULT_UPDATE_POLICY)).toBe(false);
});
it.each([
  '',
  'invalid',
  'javascript:alert(1)',
  'https://example.com',
  'https://play.google.com.evil.test/store/apps/details?id=com.anticlock.app',
  'https://play.google.com/store/apps/details?id=wrong.app',
])('falls back for %s', value => {
  expect(playStoreUrl(value, packageName)).toBe(listing);
});
it('retains a valid configured listing', () => {
  expect(playStoreUrl(`${listing}&hl=en`, packageName)).toBe(
    `${listing}&hl=en`,
  );
});
it('opens Play and falls back to HTTPS if unavailable', async () => {
  const open = jest
    .fn()
    .mockRejectedValueOnce(new Error('No Play'))
    .mockResolvedValueOnce(undefined);
  await openPlayStore('', packageName, open);
  expect(open.mock.calls).toEqual([
    [`market://details?id=${packageName}`],
    [listing],
  ]);
});
it('does not open browser after Play succeeds', async () => {
  const open = jest.fn().mockResolvedValue(undefined);
  await openPlayStore('', packageName, open);
  expect(open).toHaveBeenCalledTimes(1);
});
