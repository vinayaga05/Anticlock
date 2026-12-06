import { flashImageDeliveryUrl } from './flashImageDelivery';

const now = Date.UTC(2026, 11, 6, 12);
function signed(path: string, date: string, signature: string, extra = '') {
  return `https://media.test/${path}?X-Amz-Date=${date}&X-Amz-Expires=900&X-Amz-Signature=${signature}&X-Amz-Credential=scope${extra}`;
}

test('keeps the same authorized URL when a refresh only changes its signature', () => {
  const first = signed('one.jpg', '20261206T120000Z', 'first');
  const next = signed('one.jpg', '20261206T120100Z', 'next');
  expect(flashImageDeliveryUrl(first, now)).toBe(first);
  expect(flashImageDeliveryUrl(next, now + 60_000)).toBe(first);
  expect(flashImageDeliveryUrl(next, now + 14 * 60_000)).toBe(next);
});

test('keeps token scope, object versions, and transforms independent', () => {
  const first = signed('two.jpg', '20261206T120000Z', 'first', '&versionId=one');
  const next = signed('two.jpg', '20261206T120100Z', 'next', '&versionId=two');
  flashImageDeliveryUrl(first, now);
  expect(flashImageDeliveryUrl(next, now)).toBe(next);
  const token = signed('two.jpg', '20261206T120100Z', 'new', '&versionId=one&X-Amz-Security-Token=other');
  expect(flashImageDeliveryUrl(token, now)).toBe(token);
});

test('leaves ordinary, local, invalid, and expired URLs alone', () => {
  for (const url of ['https://media.test/normal.jpg', 'file:///photo.jpg', signed('old.jpg', '20261205T120000Z', 'old')]) {
    expect(flashImageDeliveryUrl(url, now)).toBe(url);
  }
});
