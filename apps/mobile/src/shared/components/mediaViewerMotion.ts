import { ReduceMotion } from 'react-native-reanimated';
import type { StoryTrayAnchor } from '@/shared/navigation/types';

/** Shared timing for photo and story dismissal. */
export const MEDIA_VIEWER_TRANSITION = {
  duration: 240,
  reduceMotion: ReduceMotion.System,
};

export function shouldDismissMediaViewer(
  translationY: number,
  velocityY: number,
) {
  'worklet';
  return translationY > 90 || (translationY > 28 && velocityY > 800);
}

export function minimizingMediaStyle(
  openness: number,
  drag: number,
  width: number,
  height: number,
  anchor?: StoryTrayAnchor,
) {
  'worklet';
  const fraction = 1 - openness;
  const pull = Math.min(1, drag / Math.max(height * 0.65, 1));
  const anchorOnScreen =
    anchor &&
    anchor.x + anchor.width > 0 &&
    anchor.x < width &&
    anchor.y >= 0 &&
    anchor.y < height;
  const endScale = anchorOnScreen ? Math.min(0.26, anchor.width / width) : 0.62;
  const endX = anchorOnScreen ? anchor.x + anchor.width / 2 - width / 2 : 0;
  const endY = anchorOnScreen
    ? anchor.y + anchor.height / 2 - height / 2
    : height * 0.42;
  return {
    opacity: 1 - Math.max(0, (fraction - 0.63) / 0.37),
    borderRadius: Math.min(32, pull * 130 + fraction * 125),
    transform: [
      { translateX: endX * fraction },
      { translateY: drag * openness + endY * fraction },
      {
        scale: (1 - pull * 0.22 * openness) * (1 - (1 - endScale) * fraction),
      },
    ],
  };
}
