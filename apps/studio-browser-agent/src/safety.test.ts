import assert from 'node:assert/strict';
import test from 'node:test';
import { actionDecision, resumeDecision } from './safety.js';

const allowed = { platform: 'facebook' as const, url: 'https://business.facebook.com/latest/', action: 'upload' as const,
  permissionVerified: true, pairedDeviceActive: true, draftRevisionCurrent: true, accountMatches: true, crossPostDisabled: true };
test('only approved official tabs, live devices and matching destinations may upload', () => {
  assert.equal(actionDecision(allowed).allowed, true);
  for (const change of [
    { url: 'https://business.facebook.com.evil.example/' }, { url: 'http://business.facebook.com/' },
    { permissionVerified: false }, { pairedDeviceActive: false }, { draftRevisionCurrent: false },
    { accountMatches: false }, { crossPostDisabled: false },
  ]) assert.equal(actionDecision({ ...allowed, ...change }).allowed, false);
});
test('an interrupted upload or submit is never retried without reconciliation', () => {
  assert.equal(resumeDecision('not_started').allowed, true);
  assert.deepEqual(resumeDecision('upload_started').allowed, false);
  assert.deepEqual(resumeDecision('submit_started').allowed, false);
  assert.equal((resumeDecision('submit_started') as { status: string }).status, 'needs_verification');
});
