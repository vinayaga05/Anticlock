import assert from 'node:assert/strict';
import test from 'node:test';
import { youtubeProcessingOutcome } from './youtube-processing.js';

const job = {
  id: 'job', business_id: 'business', connection_id: 'connection',
  channel_id: 'UC1NUWDamUD4IWFKbxkwKyzA', video_id: 'JL2pg0IogJU', visibility: 'private',
};
const video = {
  id: job.video_id,
  snippet: { channelId: job.channel_id },
  status: { uploadStatus: 'processed', privacyStatus: 'private' },
};

test('a processed video on the original channel retains the approved visibility', () => {
  const outcome = youtubeProcessingOutcome(job, [video]);
  assert.equal(outcome?.state, 'published');
  assert.equal(outcome?.url, 'https://www.youtube.com/watch?v=JL2pg0IogJU');
});

test('unconfirmed, mismatched or still processing uploads stay untouched', () => {
  assert.equal(youtubeProcessingOutcome(job, []), undefined);
  assert.equal(youtubeProcessingOutcome(job, [{ ...video, id: 'bL2pg0IogJU' }]), undefined);
  assert.equal(youtubeProcessingOutcome(job, [{ ...video, snippet: { channelId: 'different' } }]), undefined);
  assert.equal(youtubeProcessingOutcome(job, [{ ...video, status: { uploadStatus: 'uploaded' } }]), undefined);
});

test('explicit upload failures and unexpected visibility go to review', () => {
  for (const status of [
    { uploadStatus: 'rejected', privacyStatus: 'private' },
    { uploadStatus: 'processed', privacyStatus: 'public' },
  ]) {
    const outcome = youtubeProcessingOutcome(job, [{ ...video, status }]);
    assert.equal(outcome?.state, 'needs_verification');
    assert.equal(outcome?.url, null);
  }
});
