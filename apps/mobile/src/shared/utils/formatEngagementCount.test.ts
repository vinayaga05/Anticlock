import { formatEngagementCount } from './formatEngagementCount';

it.each([
  [0, '0'],
  [9, '9'],
  [999, '999'],
  [1_050, '1.1K'],
  [999_949, '999.9K'],
  [999_950, '1M'],
  [123_456_789, '123.5M'],
  [2_300_000_000, '2.3B'],
  [-1, '0'],
  [Infinity, '0'],
])('formats the engagement count %s as %s', (value, expected) => {
  expect(formatEngagementCount(value)).toBe(expected);
});
