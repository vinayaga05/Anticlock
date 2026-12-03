import { createContext, useContext } from 'react';
import type { ReelItem } from '@/shared/types';

export const SharedClipPlaybackContext = createContext<
  | {
      reel: ReelItem;
      refresh: () => Promise<unknown>;
    }
  | undefined
>(undefined);

export function useSharedClipPlayback() {
  return useContext(SharedClipPlaybackContext)?.reel;
}

export function useSharedClipRefresh() {
  return useContext(SharedClipPlaybackContext)?.refresh;
}
