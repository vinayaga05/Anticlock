const MAX_SAMPLE_GAP_MS = 1000;
const SAMPLE_JITTER_MS = 100;
const END_NOTIFICATION_GRACE_MS = 250;

type ClipParams = {
  content_id?: string;
  entry_point: 'clips_feed' | 'flash' | 'profile' | 'search' | 'share' | 'other';
};

export type ClipExposure = { clipId: string; pageKey: string; params: ClipParams };

type Reporter = {
  impression: (params: ClipParams) => void;
  start: (params: ClipParams & { time_to_first_frame_ms?: number }) => void;
  complete: (params: ClipParams) => void;
  summary: (params: ClipParams & { watch_ms: number }) => void;
};

type Sample = { position: number; at: number };
type Range = { start: number; end: number };
type Impression = {
  exposure: ClipExposure;
  swipeAt: number | undefined;
  started: boolean;
  completed: boolean;
  awaitingPlaybackAfterSeek: boolean;
  watched: number;
  sample: Sample | undefined;
  tail: { sample: Sample; at: number } | undefined;
  ranges: Range[];
};

/** One measurement per committed page, independent of recycled decoders and view counters. */
export function createClipPlaybackTelemetry(reporter: Reporter) {
  let current: Impression | undefined;

  function finish() {
    const previous = current;
    current = undefined;
    if (previous) reporter.summary({ ...previous.exposure.params, watch_ms: Math.round(previous.watched) });
  }

  function discard() {
    current = undefined;
  }

  function expose(exposure: ClipExposure, swipeAt?: number) {
    if (current?.exposure === exposure) return;
    finish();
    current = {
      exposure, swipeAt, started: false, completed: false, awaitingPlaybackAfterSeek: false,
      watched: 0, sample: undefined, tail: undefined, ranges: [],
    };
    reporter.impression(exposure.params);
  }

  function suspend(exposure?: ClipExposure, interrupted = false) {
    if (!current || (exposure && current.exposure !== exposure)) return;
    current.sample = undefined;
    current.tail = undefined;
    if (interrupted) current.swipeAt = undefined;
  }

  function firstFrame(exposure: ClipExposure, at: number, positionSeconds: number | undefined) {
    if (current?.exposure !== exposure || current.started) return;
    current.started = true;
    if (positionSeconds !== undefined) current.sample = { position: positionSeconds * 1000, at };
    const latency = current.swipeAt === undefined ? -1 : at - current.swipeAt;
    reporter.start({
      ...exposure.params,
      ...(latency >= 0 ? { time_to_first_frame_ms: Math.round(latency) } : {}),
    });
  }

  function seek(exposure: ClipExposure) {
    if (current?.exposure !== exposure) return;
    suspend(exposure);
    current.awaitingPlaybackAfterSeek = true;
  }

  function nativeStopped(exposure: ClipExposure, at: number) {
    if (current?.exposure !== exposure || !current.sample) return;
    current.tail ??= { sample: current.sample, at };
    current.sample = undefined;
  }

  function progress(exposure: ClipExposure, positionSeconds: number, at: number) {
    if (current?.exposure !== exposure || !current.started || !Number.isFinite(positionSeconds) || positionSeconds < 0) return;
    const position = positionSeconds * 1000;
    const previous = current.sample;
    current.sample = { position, at };
    if (!previous) return;

    const elapsed = at - previous.at;
    const advanced = position - previous.position;
    // A repeating decoder can publish position zero before publishing end.
    current.tail = advanced < 0 ? { sample: previous, at } : undefined;
    if (elapsed <= 0 || elapsed > MAX_SAMPLE_GAP_MS || advanced <= 0 || advanced > elapsed + SAMPLE_JITTER_MS) return;
    current.awaitingPlaybackAfterSeek = false;
    current.watched += Math.min(elapsed, advanced);
    if (current.completed) return;

    // Merge the actual played segments. Replaying a section adds watch time
    // but cannot fill an unplayed portion of the media timeline.
    const ranges = current.ranges;
    let start = previous.position;
    let end = position;
    const found = ranges.findIndex(range => range.end >= start);
    const index = found === -1 ? ranges.length : found;
    let next = index;
    while (next < ranges.length && ranges[next].start <= end) {
      start = Math.min(start, ranges[next].start);
      end = Math.max(end, ranges[next].end);
      next++;
    }
    ranges.splice(index, next - index, { start, end });
  }

  function ended(exposure: ClipExposure, durationSeconds: number, at: number) {
    if (current?.exposure !== exposure || !current.started || current.awaitingPlaybackAfterSeek ||
      !Number.isFinite(durationSeconds) || durationSeconds <= 0) return;
    const duration = durationSeconds * 1000;
    const tail = current.tail;
    let nextSample: Sample | undefined;
    if (tail && at >= tail.at && at - tail.at <= END_NOTIFICATION_GRACE_MS) {
      if (current.sample && current.sample.position < tail.sample.position) nextSample = current.sample;
      current.sample = tail.sample;
      at = tail.at;
    }
    // The native end event can arrive between progress samples. Accept its
    // final interval under the same continuity check as every other sample.
    progress(exposure, durationSeconds, at);
    current.sample = nextSample;
    current.tail = undefined;
    if (current.completed) return;
    const played = current.ranges.reduce((sum, range) => sum + Math.max(0, Math.min(duration, range.end) - range.start), 0);
    if (played >= duration * 0.95) {
      current.completed = true;
      reporter.complete(exposure.params);
    }
  }

  return { expose, finish, discard, suspend, firstFrame, progress, seek, nativeStopped, ended };
}
