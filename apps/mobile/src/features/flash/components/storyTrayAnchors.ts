import type { View } from 'react-native';
import type { StoryTrayAnchor } from '@/shared/navigation/types';

const rings = new Map<string, View>();

export function registerStoryRing(authorId: string, ring: View) {
  rings.set(authorId, ring);
  return () => {
    if (rings.get(authorId) === ring) rings.delete(authorId);
  };
}

export function measureStoryRing(
  ring: View | undefined | null,
  onMeasure: (anchor?: StoryTrayAnchor) => void,
) {
  if (!ring) {
    onMeasure();
    return;
  }

  // Native measurement can omit the callback if the view detaches.
  const fallback = setTimeout(() => finish(), 60);
  let finished = false;
  function finish(anchor?: StoryTrayAnchor) {
    if (finished) return;
    finished = true;
    clearTimeout(fallback);
    onMeasure(anchor);
  }

  ring.measureInWindow((x, y, width, height) => {
    finish(width > 0 && height > 0 ? { x, y, width, height } : undefined);
  });
}

export function measureStoryTrayAnchor(
  authorId: string,
  onMeasure: (anchor?: StoryTrayAnchor) => void,
) {
  measureStoryRing(rings.get(authorId), onMeasure);
}
