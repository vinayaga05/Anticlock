import { Image } from 'react-native';
import type { FlashPost } from '@/shared/data/flash/types';

const pending = new Set<string>();
const queue: string[] = [];
let loading = 0;

function drain() {
  while (loading < 2 && queue.length) {
    const url = queue.shift()!;
    loading += 1;
    void Promise.resolve().then(() => Image.prefetch(url)).catch(() => false).finally(() => {
      pending.delete(url);
      loading -= 1;
      drain();
    });
  }
}

export function preloadFlashImages(urls: string[]) {
  for (const url of urls) {
    if (!/^https?:\/\//i.test(url) || pending.has(url)) continue;
    // Keep downloads bounded when a fast scroll skips several screens.
    if (queue.length >= 4) pending.delete(queue.shift()!);
    pending.add(url);
    queue.push(url);
  }
  drain();
}

export function warmFlashFeedImages(posts: FlashPost[]) {
  const urls = posts.slice(0, 3).flatMap(post => {
    const media = post.media[0];
    return media?.type === 'image' && typeof media.url === 'string' ? [media.url] : [];
  });
  preloadFlashImages(urls);
}
