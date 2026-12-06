const COMMIT_DISTANCE = 0.3;
const MIN_FLICK_DISTANCE = 22;
const MIN_FLICK_VELOCITY = 650;

export const TAB_BAR_INNER_PADDING = 4;
export const TAB_SELECTION_DURATION = 230;

export function tabPositionAtTouch(x: number, width: number, tabCount: number, fallback: number) {
  'worklet';
  const innerWidth = width - TAB_BAR_INNER_PADDING * 2;
  if (innerWidth <= 0 || tabCount < 1) return fallback;
  const slotWidth = innerWidth / tabCount;
  return Math.min(tabCount - 1, Math.max(0, (x - TAB_BAR_INNER_PADDING) / slotWidth - 0.5));
}

export function mainTabDragPosition(
  startIndex: number,
  lastIndex: number,
  translationX: number,
  width: number,
): number {
  'worklet';
  if (width <= 0) return startIndex;

  const minIndex = Math.max(0, startIndex - 1);
  const maxIndex = Math.min(lastIndex, startIndex + 1);
  return Math.min(maxIndex, Math.max(minIndex, startIndex - translationX / width));
}

export function resolveMainTabSwipe(
  startIndex: number,
  lastIndex: number,
  translationX: number,
  velocityX: number,
  width: number,
): number {
  'worklet';
  if (width <= 0) return startIndex;

  const distance = Math.abs(translationX);
  const direction = Math.sign(translationX);
  const isFlick = distance >= MIN_FLICK_DISTANCE && velocityX * direction >= MIN_FLICK_VELOCITY;

  if (distance < width * COMMIT_DISTANCE && !isFlick) return startIndex;

  return Math.min(lastIndex, Math.max(0, startIndex - direction));
}
