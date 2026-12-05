import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CallTypeResponse } from '@stream-io/node-sdk';
import { hasLiveProviderPolicy, KNOCK_LIVE_CALL_TYPE, liveProviderGrants } from '../live/liveProvider.js';

function makePolicy(): Pick<CallTypeResponse, 'name' | 'settings' | 'grants'> {
  return {
    name: KNOCK_LIVE_CALL_TYPE,
    grants: structuredClone(liveProviderGrants),
    settings: {
      backstage: { enabled: true },
      lifecycle: { mode: 'single_use' },
      broadcasting: { enabled: false },
      ingress: { enabled: false },
      audio: { mic_default_on: false },
      video: { camera_default_on: false },
      thumbnails: { enabled: false },
      recording: { mode: 'available' },
    } as CallTypeResponse['settings'],
  };
}

test('Knock Live allows only the dedicated backstage, membership-gated WebRTC policy', () => {
  const policy = makePolicy();
  assert.equal(hasLiveProviderPolicy(policy), true);
  delete policy.grants.knock_live_guest;
  assert.equal(hasLiveProviderPolicy(policy), true);
  policy.name = 'livestream';
  assert.equal(hasLiveProviderPolicy(policy), false);
});

test('Knock Live rejects open joins, viewer publishing, and client lifecycle control', () => {
  for (const [role, permission] of [
    ['user', 'join-call'], ['anonymous', 'read-call'], ['call_member', 'send-video'],
    ['host', 'update-call'], ['knock_live_guest', 'end-call'], ['unexpected', 'join-call'],
  ]) {
    const policy = makePolicy();
    (policy.grants[role] ??= []).push(permission);
    assert.equal(hasLiveProviderPolicy(policy), false, role + '/' + permission);
  }
});

test('Knock Live rejects raw media egress/ingress and reusable calls', () => {
  const hls = makePolicy();
  hls.settings.broadcasting.enabled = true;
  assert.equal(hasLiveProviderPolicy(hls), false);
  const rtmp = makePolicy();
  rtmp.settings.ingress!.enabled = true;
  assert.equal(hasLiveProviderPolicy(rtmp), false);
  const reopen = makePolicy();
  reopen.settings.lifecycle.mode = 'reusable';
  assert.equal(hasLiveProviderPolicy(reopen), false);
});
