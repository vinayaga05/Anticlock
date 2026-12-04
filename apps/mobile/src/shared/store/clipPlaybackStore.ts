import { createStore, type StoreApi } from 'zustand';

export type ClipSeekController = {
  duration: number;
  getPosition: () => number;
  pauseForScrub: () => boolean;
  finishScrub: (seconds?: number, resume?: boolean) => number | undefined;
};

type ClipPlaybackState = {
  activeClipId: string | null;
  currentTime: number;
  duration: number;
  canSeek: boolean;
  setActiveClip: (clipId: string | null) => void;
  updateProgress: (
    clipId: string,
    currentTime: number,
    duration: number,
  ) => void;
  registerSeekController: (
    clipId: string,
    controller: ClipSeekController,
  ) => () => void;
  beginScrub: (clipId: string) => boolean;
  isScrubbing: () => boolean;
  commitScrub: (clipId: string, ratio: number) => number | undefined;
  cancelScrub: (clipId: string) => void;
  seekToRatio: (ratio: number, clipId?: string) => number | undefined;
  clear: () => void;
};

export type ClipPlaybackStore = StoreApi<ClipPlaybackState>;

const emptyPlayback = {
  activeClipId: null,
  currentTime: 0,
  duration: 0,
  canSeek: false,
};

function clamp(value: number, max: number) {
  return Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;
}

/** Only the active, registered player accepts progress or seek commands. */
export function createClipPlaybackStore(): ClipPlaybackStore {
  return createStore<ClipPlaybackState>((set, get) => {
    const controllers = new Map<string, ClipSeekController>();
    let scrub: { clipId: string; controller: ClipSeekController } | undefined;

    function cancel(clipId: string, resume = true) {
      if (scrub?.clipId !== clipId) return;
      const { controller } = scrub;
      scrub = undefined;
      controller.finishScrub(undefined, resume);
    }

    function seek(clipId: string, ratio: number) {
      const { activeClipId } = get();
      const controller = controllers.get(clipId);
      if (activeClipId !== clipId || !controller || !Number.isFinite(ratio))
        return;
      const seconds = controller.finishScrub(
        clamp(ratio, 1) * controller.duration,
      );
      if (seconds !== undefined) set({ currentTime: seconds });
      return seconds;
    }

    return {
      ...emptyPlayback,
      isScrubbing: () => scrub !== undefined,
      setActiveClip: clipId => {
        if (get().activeClipId === clipId) return;
        if (scrub) cancel(scrub.clipId, false);
        const controller = clipId ? controllers.get(clipId) : undefined;
        set({
          ...emptyPlayback,
          activeClipId: clipId,
          currentTime: controller
            ? clamp(controller.getPosition(), controller.duration)
            : 0,
          duration: controller?.duration ?? 0,
          canSeek: Boolean(controller),
        });
      },
      updateProgress: (clipId, currentTime, duration) => {
        if (get().activeClipId !== clipId || scrub?.clipId === clipId) return;
        if (!Number.isFinite(duration) || duration <= 0) return;
        set({ currentTime: clamp(currentTime, duration), duration });
      },
      registerSeekController: (clipId, controller) => {
        cancel(clipId, false);
        controllers.set(clipId, controller);
        if (get().activeClipId === clipId) {
          set({
            duration: controller.duration,
            currentTime: clamp(controller.getPosition(), controller.duration),
            canSeek: true,
          });
        }
        return () => {
          if (controllers.get(clipId) !== controller) return;
          cancel(clipId, false);
          controllers.delete(clipId);
          if (get().activeClipId === clipId) set({ canSeek: false });
        };
      },
      beginScrub: clipId => {
        if (scrub || get().activeClipId !== clipId) return false;
        const controller = controllers.get(clipId);
        if (!controller?.pauseForScrub()) return false;
        scrub = { clipId, controller };
        return true;
      },
      commitScrub: (clipId, ratio) => {
        if (scrub?.clipId !== clipId) return;
        if (!Number.isFinite(ratio)) {
          cancel(clipId);
          return;
        }
        scrub = undefined;
        return seek(clipId, ratio);
      },
      cancelScrub: cancel,
      seekToRatio: (ratio, clipId = get().activeClipId ?? undefined) => {
        if (!clipId || scrub) return;
        return seek(clipId, ratio);
      },
      clear: () => {
        if (scrub) cancel(scrub.clipId, false);
        controllers.clear();
        set(emptyPlayback);
      },
    };
  });
}
