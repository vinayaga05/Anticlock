import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeScheduleFields } from './native-schedule.js';

test('formats a reviewed UTC instant only in the verified platform zone',()=>{
  assert.deepEqual(nativeScheduleFields('2026-12-27T12:30:00Z','Asia/Kolkata','Asia/Calcutta'),
    {date:'27 Dec 2026',time:'18:00',zone:new Intl.DateTimeFormat('en',{timeZone:'Asia/Kolkata'}).resolvedOptions().timeZone});
  assert.equal(nativeScheduleFields('2026-03-08T07:30:00Z','America/New_York','America/New_York').time,'03:30');
  assert.throws(()=>nativeScheduleFields('2026-11-01T05:30:00Z','America/New_York','America/New_York'), /Ambiguous/);
  assert.throws(()=>nativeScheduleFields('2026-11-01T06:30:00Z','America/New_York','America/New_York'), /Ambiguous/);
  assert.equal(nativeScheduleFields('2026-12-31T18:15:00Z','Asia/Kathmandu','Asia/Kathmandu').date,'01 Jan 2027');
  assert.equal(nativeScheduleFields('2026-12-31T18:15:00Z','Asia/Kathmandu','Asia/Kathmandu').time,'00:00');
  assert.throws(()=>nativeScheduleFields('2026-12-27T12:30:00Z','Asia/Kolkata','UTC'));
  assert.throws(()=>nativeScheduleFields('2026-12-27T12:30:30Z','UTC','UTC'));
  assert.throws(()=>nativeScheduleFields('2026-02-30T12:30:00Z','UTC','UTC'));
  assert.throws(()=>nativeScheduleFields('2026-12-27T12:30:00','UTC','UTC'));
  assert.throws(()=>nativeScheduleFields('2026-12-27T12:30:00Z','not-a-zone','UTC'));
});
