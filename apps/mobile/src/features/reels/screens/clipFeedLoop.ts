import type { ReelItem } from '@/shared/types';

/**
 * Temporary product behavior: recycle the currently loaded Clip feed.
 * TODO: replace this with recommendation ranking, fresh-content prioritization,
 * and personalized feed logic when the final feed algorithm is ready.
 */
export const loopCompleteClipsFeedWhenExhausted = true;

export type LoopedClipFeedEntry = {
  reel: ReelItem;
  key: string;
  sourceIndex: number;
  loopSentinel: boolean;
};

export type ClipFeedPages = {
  entries: readonly LoopedClipFeedEntry[];
  count: number;
};

export function clipFeedPageAt(pages: ClipFeedPages, index: number): LoopedClipFeedEntry | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= pages.count || !pages.entries.length) return undefined;
  const entry = pages.entries[index % pages.entries.length];
  const cycle = Math.floor(index / pages.entries.length);
  // One stable native player per page, even when the same reel starts a new cycle.
  return cycle === 0 ? entry : { ...entry, key: `${entry.key}:cycle:${cycle}` };
}

/** Keep only the active player and one speculative decoder. */
export function clipPlayerWindowState(
  index: number,
  currentIndex: number,
  preloadIndex?: number,
): 'active' | 'preload' | null {
  if (index === currentIndex) return 'active';
  return index === preloadIndex ? 'preload' : null;
}

export function adjacentClipPreloadIndex(
  entries: ReadonlyArray<LoopedClipFeedEntry>,
  currentIndex: number,
  direction: 1 | -1,
): number | undefined {
  const preferred = currentIndex + direction;
  const candidate = entries[preferred] ? preferred : currentIndex - direction;
  if (!entries[candidate]) return undefined;
  // The sentinel jumps back to the pinned first row. Prepare that decoder so
  // the jump promotes the same native player rather than loading twice.
  return entries[candidate].loopSentinel ? 0 : candidate;
}

/** Ignore viewability callbacks from rows removed/reordered by a feed update. */
export function visibleClipFeedPage(
  entries: ReadonlyArray<LoopedClipFeedEntry> | ((index: number) => LoopedClipFeedEntry | undefined),
  tokens: ReadonlyArray<{
    index: number | null;
    key: string;
    isViewable?: boolean;
  }>,
): { index: number; key: string } | null {
  for (const token of tokens) {
    if (token.isViewable === false || token.index == null) continue;
    const entry = typeof entries === 'function' ? entries(token.index) : entries[token.index];
    if (entry?.key === token.key) {
      return { index: token.index, key: entry.key };
    }
  }
  return null;
}

export function mergeLoadedReelPages(pages: ReadonlyArray<ReadonlyArray<ReelItem>>): ReelItem[] {
  const byId = new Map<string, ReelItem>();
  for (const page of pages) {
    for (const reel of page) {
      if (!byId.has(reel.id)) byId.set(reel.id, reel);
    }
  }
  return [...byId.values()];
}

export function selectFlashVideo(reel: ReelItem, videoId?: string): ReelItem {
  const first = reel.flashVideos?.[0];
  if (!first || (reel.flashVideos?.length ?? 0) < 2) return reel;
  const chosen = reel.flashVideos?.find(video => video.id === videoId);
  if (!chosen || chosen.id === first.id) {
    return { ...reel, activeFlashVideoId: first.id };
  }
  return {
    ...reel,
    activeFlashVideoId: chosen.id,
    videoUrl: chosen.videoUrl,
    posterUrl: chosen.posterUrl,
    playback: chosen.playback,
  };
}

export function buildLoopedClipFeed(
  reels: ReelItem[],
  hasReachedEndOfServerFeed = true,
  pageId = (reel: ReelItem) => reel.id,
): LoopedClipFeedEntry[] {
  const loaded = reels.map((reel, sourceIndex) => ({
    reel,
    key: `clip:${pageId(reel)}`,
    sourceIndex,
    loopSentinel: false,
  }));
  if (
    !loopCompleteClipsFeedWhenExhausted ||
    !hasReachedEndOfServerFeed ||
    reels.length <= 1
  ) return loaded;
  return [
    ...loaded,
    {
      reel: reels[0],
      key: `clip:${reels[0].id}:loop-sentinel`,
      sourceIndex: 0,
      loopSentinel: true,
    },
  ];
}

export function nextClipFeedIndex(currentIndex: number, loadedClipCount: number): number {
  if (loadedClipCount <= 1) return 0;
  return (Math.max(0, currentIndex) + 1) % loadedClipCount;
}
