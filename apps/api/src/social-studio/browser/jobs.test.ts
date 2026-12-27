import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { browserJobInput, browserPermittedActions } from './jobs.js';

const input = () => ({ id: randomUUID(), draftId: randomUUID(), version: 1, confirmed: true, target: {
  platform: 'youtube', account: 'Knock', accountId: 'UC1NUWDamUD4IWFKbxkwKyzA', format: 'video', caption: 'Example', title: 'Example',
  visibility: 'unlisted', madeForKids: false, scheduledAt: null, zone: null,
} });
test('browser job requires explicit destination and YouTube visibility', () => {
  assert.equal(browserJobInput.safeParse(input()).success, true);
  const missingVisibility = input(); missingVisibility.target.visibility = null as never;
  assert.equal(browserJobInput.safeParse(missingVisibility).success, false);
  const missingChannelId = input(); missingChannelId.target.accountId = '';
  assert.equal(browserJobInput.safeParse(missingChannelId).success, false);
  const missingAudience = input(); missingAudience.target.madeForKids = null as never;
  assert.equal(browserJobInput.safeParse(missingAudience).success, false);
  const missingAccount = input(); missingAccount.target.account = ' ';
  assert.equal(browserJobInput.safeParse(missingAccount).success, false);
  const wrongFormat = input(); wrongFormat.target.format = 'reel';
  assert.equal(browserJobInput.safeParse(wrongFormat).success, false);
  const facebookReel = input(); Object.assign(facebookReel.target,{platform:'facebook',accountId:null,format:'reel',visibility:null,madeForKids:null});
  assert.equal(browserJobInput.safeParse(facebookReel).success, true);
  const missingZone = input(); missingZone.target.scheduledAt = '2027-03-01T12:00:00Z' as never;
  assert.equal(browserJobInput.safeParse(missingZone).success, false);
  const nativeWithoutDate = input(); Object.assign(nativeWithoutDate.target, {scheduleMode:'native'});
  assert.equal(browserJobInput.safeParse(nativeWithoutDate).success, false);
  const native = input(); Object.assign(native.target, {scheduleMode:'native', scheduledAt:'2030-03-01T12:00:00Z', zone:'UTC'});
  assert.equal(browserJobInput.safeParse(native).success, true);
});
test('browser permissions are disabled by default and scoped to a platform and format', () => {
  assert.deepEqual(browserPermittedActions({}), []);
  assert.deepEqual(browserPermittedActions({ SOCIAL_STUDIO_BROWSER_FACEBOOK_PHOTO_PERMISSION_VERIFIED:'true' }), []);
  assert.deepEqual(browserPermittedActions({ SOCIAL_STUDIO_BROWSER_JOBS_ENABLED:'true', SOCIAL_STUDIO_BROWSER_FACEBOOK_PHOTO_PERMISSION_VERIFIED:'true' }), ['facebook:photo']);
  assert.deepEqual(browserPermittedActions({ SOCIAL_STUDIO_BROWSER_JOBS_ENABLED:'true', SOCIAL_STUDIO_BROWSER_FACEBOOK_REEL_PERMISSION_VERIFIED:'true' }), ['facebook:reel']);
});
