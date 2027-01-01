import { linking } from './linking';

test.each([
  ['settings', ['AccountSettings']],
  ['refer-and-earn', ['AccountSettings', 'ReferEarn']],
  ['rewards', ['AccountSettings', 'MyRewards']],
])('the %s link opens inside the Settings tab', (path, screens) => {
  const root = linking.getStateFromPath?.(path, linking.config);
  const main = root?.routes[0];
  const tab = main?.state?.routes[0];
  expect(main?.name).toBe('Main');
  expect(tab?.name).toBe('Settings');
  expect(tab?.state?.routes.map(route => route.name)).toEqual(screens);
  expect(tab?.state?.index ?? 0).toBe(screens.length - 1);
});

test('opens the standalone local directory from its link', () => {
  const state = linking.getStateFromPath?.('local-directory', linking.config);
  expect(state?.routes.at(-1)?.name).toBe('LocalDirectory');
});
