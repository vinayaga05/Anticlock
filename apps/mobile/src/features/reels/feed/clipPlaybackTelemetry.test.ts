import { createClipPlaybackTelemetry, type ClipExposure } from './clipPlaybackTelemetry';

const clip = (clipId: string, pageKey = clipId): ClipExposure => ({
  clipId, pageKey, params: { entry_point: 'clips_feed', content_id: clipId },
});

function setup() {
  const reporter = { impression: jest.fn(), start: jest.fn(), complete: jest.fn(), summary: jest.fn() };
  return { ...reporter, tracker: createClipPlaybackTelemetry(reporter) };
}

it('counts first visible frame, one completion, and elapsed playing time over loops', () => {
  const { tracker, impression, start, complete, summary } = setup();
  const exposure = clip('a');
  tracker.expose(exposure, 0);
  tracker.expose(exposure, 0);
  tracker.firstFrame(exposure, 300, 0);
  tracker.firstFrame(exposure, 305, 0);
  for (let tick = 1; tick <= 10; tick++) tracker.progress(exposure, tick / 10, 300 + tick * 100);
  tracker.ended(exposure, 1, 1300);
  tracker.progress(exposure, 0, 1300);
  tracker.progress(exposure, 0.5, 1800);
  tracker.ended(exposure, 1, 2300);
  tracker.finish();
  tracker.finish();
  expect(impression).toHaveBeenCalledTimes(1);
  expect(start).toHaveBeenCalledWith({ ...exposure.params, time_to_first_frame_ms: 300 });
  expect(start).toHaveBeenCalledTimes(1);
  expect(complete).toHaveBeenCalledTimes(1);
  expect(summary.mock.calls).toEqual([[{ ...exposure.params, watch_ms: 2000 }]]);
});

it('ignores stale callbacks even when a reverse swipe returns to the same page', () => {
  const { tracker, impression, start, complete, summary } = setup();
  const original = clip('a');
  const middle = clip('b');
  const reversed = clip('a');
  tracker.expose(original, 0);
  tracker.expose(middle, 200);
  tracker.firstFrame(original, 250, 0);
  tracker.firstFrame(middle, 500, 0);
  tracker.progress(middle, 0.25, 750);
  tracker.expose(reversed, 750);
  tracker.firstFrame(original, 800, 0);
  tracker.ended(middle, 1, 1500);
  tracker.firstFrame(reversed, 1000, 0);
  tracker.finish();
  expect(impression).toHaveBeenCalledTimes(3);
  expect(start.mock.calls).toEqual([
    [{ ...middle.params, time_to_first_frame_ms: 300 }],
    [{ ...reversed.params, time_to_first_frame_ms: 250 }],
  ]);
  expect(complete).not.toHaveBeenCalled();
  expect(summary.mock.calls.map(([event]) => event.watch_ms)).toEqual([0, 250, 0]);
});

it('excludes pauses, buffering, background and seek jumps while counting resumed playback', () => {
  const { tracker, start, complete, summary } = setup();
  const exposure = clip('a');
  tracker.expose(exposure, 0);
  tracker.suspend(exposure, true);
  tracker.firstFrame(exposure, 5000, 0);
  tracker.progress(exposure, 0.5, 5500);
  tracker.suspend(exposure); // paused, buffering, or temporarily hidden
  tracker.progress(exposure, 0.5, 9000);
  tracker.progress(exposure, 1, 9500);
  tracker.seek(exposure);
  tracker.progress(exposure, 9.75, 9600);
  tracker.ended(exposure, 10, 9850);
  tracker.progress(exposure, 0, 9850);
  tracker.progress(exposure, 0.5, 10350);
  tracker.progress(exposure, 9, 10400); // unreported discontinuity
  tracker.progress(exposure, 9.5, 10900);
  tracker.finish();
  expect(start).toHaveBeenCalledWith(exposure.params);
  expect(complete).not.toHaveBeenCalled();
  expect(summary).toHaveBeenCalledWith({ ...exposure.params, watch_ms: 2000 });
});

it('requires natural arrival at the end and at least 95 percent of distinct timeline coverage', () => {
  const { tracker, complete } = setup();
  const exposure = clip('a');
  tracker.expose(exposure);
  tracker.firstFrame(exposure, 0, 0);
  for (let tick = 1; tick <= 19; tick++) tracker.progress(exposure, tick / 2, tick * 500);
  expect(complete).not.toHaveBeenCalled();
  tracker.seek(exposure);
  tracker.ended(exposure, 10, 9501);
  expect(complete).not.toHaveBeenCalled();
  tracker.progress(exposure, 9.5, 10000);
  tracker.progress(exposure, 9.75, 10250);
  tracker.ended(exposure, 10, 10500);
  expect(complete).toHaveBeenCalledTimes(1);
});

it.each(['paused', 'repeated'])('includes the last short-clip interval when the native player has already %s', mode => {
  const { tracker, complete, summary } = setup();
  const exposure = clip('a');
  tracker.expose(exposure);
  tracker.firstFrame(exposure, 100, undefined);
  // Native isPlaying arrives after display readiness and supplies the start
  // position before the first periodic progress updates.
  tracker.progress(exposure, 0, 105);
  tracker.progress(exposure, 0.92, 1025);
  if (mode === 'paused') tracker.nativeStopped(exposure, 1105);
  else tracker.progress(exposure, 0, 1105);
  tracker.ended(exposure, 1, 1108);
  tracker.finish();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(summary).toHaveBeenCalledWith({ ...exposure.params, watch_ms: 1000 });
});
