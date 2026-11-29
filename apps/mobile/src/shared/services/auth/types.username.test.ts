import { needsUsernameSetup } from './types';

test('existing accounts honor the server exemption even without a username', () => {
  expect(needsUsernameSetup({ handle: null, needsUsername: false })).toBe(false);
});

test('new accounts still need setup and older servers retain the handle fallback', () => {
  expect(needsUsernameSetup({ handle: null, needsUsername: true })).toBe(true);
  expect(needsUsernameSetup({ handle: null })).toBe(true);
  expect(needsUsernameSetup({ handle: 'vinay' })).toBe(false);
});
