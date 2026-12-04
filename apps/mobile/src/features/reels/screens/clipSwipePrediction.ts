/** Preview at most a fraction of the opening before handing audio to the page. */
export const CLIP_PREVIEW_SECONDS = 0.22;

const VISIBLE_DISTANCE = 8;
const FLICK_DISTANCE = 16;
const FLICK_SPEED = 0.65; // Scroll points per millisecond.
const MIN_PREVIEW_PROGRESS = 0.28;
const SLOW_DRAG_PROGRESS = 0.56;
const EARLY_PREVIEW_SPEED = 1.65;
const PROJECTED_COMMIT_PROGRESS = 0.6;
const PROJECTION_MS = 120;

type SwipeInput = {
  index: number;
  pageCount: number;
  pageHeight: number;
  offset: number;
};

function adjacent({ index, pageCount }: SwipeInput, direction: number) {
  const target = index + direction;
  return target >= 0 && target < pageCount ? target : index;
}

/** Record the adjacent row as soon as it has a meaningful area on screen. */
export function incomingClipPage(input: SwipeInput): number | null {
  const distance = input.offset - input.index * input.pageHeight;
  if (Math.abs(distance) < VISIBLE_DISTANCE) return null;
  const page = input.offset / input.pageHeight;
  const entering = distance > 0 ? Math.ceil(page) : Math.floor(page);
  const candidate = Math.max(0, Math.min(input.pageCount - 1, entering));
  return candidate !== input.index ? candidate : null;
}

/** Preview when the current movement is likely to carry the reel past halfway. */
export function movingClipPrediction(input: SwipeInput, velocity: number): number | null {
  const distance = input.offset - input.index * input.pageHeight;
  const progress = Math.abs(distance) / input.pageHeight;
  const speed = Math.abs(velocity);
  if (progress < MIN_PREVIEW_PROGRESS || Math.abs(distance) > input.pageHeight + VISIBLE_DISTANCE ||
      Math.sign(velocity) !== Math.sign(distance) || speed < FLICK_SPEED) return null;
  // Require a faster gesture to preview before halfway. A slow pull can
  // settle back or hold the incoming reel at its opening frame.
  if (progress < SLOW_DRAG_PROGRESS && speed < EARLY_PREVIEW_SPEED) return null;
  const projectedProgress = progress + speed * PROJECTION_MS / input.pageHeight;
  if (projectedProgress < PROJECTED_COMMIT_PROGRESS) return null;
  return incomingClipPage(input);
}

/** Release confirms a nearby page from displacement or a flick. */
export function releasedClipPage(input: SwipeInput, velocity: number): number {
  const distance = input.offset - input.index * input.pageHeight;
  if (isReverseClipRelease(input, velocity)) return input.index;
  if (Math.abs(distance) >= input.pageHeight / 2 ||
      (Math.abs(distance) >= FLICK_DISTANCE && Math.abs(velocity) >= FLICK_SPEED)) {
    return adjacent(input, Math.sign(distance));
  }
  return input.index;
}

export function isReverseClipRelease(input: SwipeInput, velocity: number): boolean {
  const distance = input.offset - input.index * input.pageHeight;
  return Math.abs(distance) >= FLICK_DISTANCE && Math.abs(velocity) >= FLICK_SPEED &&
    Math.sign(velocity) !== Math.sign(distance);
}
