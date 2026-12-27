import assert from 'node:assert/strict';
import test from 'node:test';
import { selectInstagramTab } from './instagram-selection.js';

test('selects exactly one official profile for the reviewed Instagram account', () => {
  const page = (url: string) => ({ url: () => url });
  const profile = page('https://www.instagram.com/acallmehere/');
  assert.equal(selectInstagramTab([profile, page('https://www.instagram.com/other/')], '@acallmehere'), profile);
  assert.equal(selectInstagramTab([profile, profile], 'acallmehere'), null);
  assert.equal(selectInstagramTab([page('https://www.instagram.com.evil.test/acallmehere/')], 'acallmehere'), null);
  assert.equal(selectInstagramTab([page('https://www.instagram.com/acallmehere/p/post/')], 'acallmehere'), null);
  assert.equal(selectInstagramTab([profile], '../acallmehere'), null);
});
