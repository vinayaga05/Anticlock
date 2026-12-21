import type { Gesture } from 'react-native-gesture-handler';
import { create } from 'zustand';
import type { VideoPlayerProps } from '@/features/video/components/VideoPlayer';

export type FlashVideoFullscreenControls = Partial<Pick<VideoPlayerProps,
  'paused' | 'muted' | 'onMutedChange' | 'onPausedChange' | 'controlsEnabled' |
  'centeredControls' | 'nativePreviewId' | 'onMediaDoubleTap' | 'onMediaPress' |
  'onPlaybackReady' | 'onPlaybackTiming' | 'onBufferingChange' | 'onPlaybackError' |
  'seekControllerId' | 'onSeekControllerChange' | 'onPlaybackProgress' |
  'onPlaybackComplete' | 'playbackTelemetry' | 'resizeMode' | 'alignNearFullHeightVideoToBottom' | 'openingAspectRatio'
>> & { pagerGesture?: ReturnType<typeof Gesture.Native> };

type Origin = {
  ownerId: string;
  mediaKey: string;
  uri: VideoPlayerProps['uri'];
  wasActive: boolean;
  frameUri?: string;
};

type Transfer = Origin & {
  id: string;
  phase: 'opening' | 'fullscreen' | 'returning';
  fullscreen: FlashVideoFullscreenControls | null;
};

const TRANSITION_GRACE_MS = 1200;
let nextId = 0;
let cleanup: ReturnType<typeof setTimeout> | undefined;

export const useFlashVideoHandoff = create<{
  transfer: Transfer | null;
  updateFrame: (id: string, frameUri: string) => void;
  updateFullscreen: (id: string, controls: FlashVideoFullscreenControls | null) => void;
}>(set => ({
  transfer: null,
  updateFrame: (id, frameUri) => set(state => state.transfer?.id === id
    ? { transfer: { ...state.transfer, frameUri } } : state),
  updateFullscreen: (id, controls) => set(state => {
    const transfer = state.transfer;
    if (!transfer || transfer.id !== id || transfer.phase === 'returning') return state;
    if (transfer.fullscreen === controls) return state;
    clearTimeout(cleanup);
    return { transfer: { ...transfer, phase: 'fullscreen', fullscreen: controls } };
  }),
}));

export const flashVideoHostName = (id: string) => `flash-video-${id}`;

// Bound the time a detached screen can hold a player if navigation is interrupted.
function expire(id: string) {
  clearTimeout(cleanup);
  cleanup = setTimeout(() => {
    if (useFlashVideoHandoff.getState().transfer?.id === id) {
      useFlashVideoHandoff.setState({ transfer: null });
    }
  }, TRANSITION_GRACE_MS);
}

export function beginFlashVideoHandoff(origin: Origin) {
  if (useFlashVideoHandoff.getState().transfer) return null;
  const id = String(++nextId);
  useFlashVideoHandoff.setState({
    transfer: { ...origin, id, phase: 'opening', fullscreen: null },
  });
  expire(id);
  return id;
}

export function endFlashVideoHandoff(id: string) {
  const { transfer } = useFlashVideoHandoff.getState();
  if (transfer?.id !== id || transfer.phase === 'returning') return;
  useFlashVideoHandoff.setState({
    transfer: { ...transfer, phase: 'returning', fullscreen: null },
  });
  expire(id);
}

export function releaseFlashVideoOwner(ownerId: string) {
  if (useFlashVideoHandoff.getState().transfer?.ownerId !== ownerId) return;
  clearTimeout(cleanup);
  useFlashVideoHandoff.setState({ transfer: null });
}
