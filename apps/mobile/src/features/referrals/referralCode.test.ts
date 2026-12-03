import {
  formatCredits,
  normalizeReferralCode,
  referralCodeFromUrl,
} from './referralCode';

test('normalizes a code from a Knock universal link or scheme fallback', () => {
  expect(
    referralCodeFromUrl(
      'https://site.anticlock.online/r/knock7f?utm_source=message',
    ),
  ).toBe('KNOCK7F');
  expect(referralCodeFromUrl('anticlock://r/knock7f/')).toBe('KNOCK7F');
  expect(normalizeReferralCode('  knock7f  ')).toBe('KNOCK7F');
});

test.each([
  'https://site.anticlock.online.example.org/r/KNOCK7F',
  'https://site.anticlock.online@fake.example/r/KNOCK7F',
  'https://site.anticlock.online/r/BAD%2FCODE',
  'https://site.anticlock.online/r/%41%QQ',
  'https://site.anticlock.online/r/A12',
  'https://site.anticlock.online/r/KNOCK7F/extra',
])('ignores unsupported or malformed links %s', url => {
  expect(referralCodeFromUrl(url)).toBeNull();
});

test('formats campaign rewards from integer paise', () => {
  expect(formatCredits(2500)).toBe('₹25');
  expect(formatCredits(2505)).toBe('₹25.05');
});
