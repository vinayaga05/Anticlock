import { useRef } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { getCommentsPreviewFrame, useCommentsSheetStore } from '@/shared/store/commentsSheetStore';

type Frame = { x: number; y: number; width: number; height: number };
type Payload = Parameters<ReturnType<typeof useCommentsSheetStore.getState>['openComments']>[0];

export function useCommentsMediaPreview(postId: string, hostKey?: string) {
  const source = useRef<View>(null);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const localProgress = useSharedValue(0);
  const openComments = useCommentsSheetStore(s => s.openComments);
  const hostName = `comments-media:${hostKey ?? 'main'}:${postId}`;
  const sharedProgress = useCommentsSheetStore(s => s.previewHostName === hostName ? s.clipPreviewProgress : undefined);
  const frame = useCommentsSheetStore(s => s.previewHostName === hostName ? s.previewFrame : undefined);
  const progress = sharedProgress ?? localProgress;
  const active = useCommentsSheetStore(s => (s.open || s.closing) && s.previewHostName === hostName);
  const playing = useCommentsSheetStore(s => s.previewHostName === hostName && s.playbackActive && !s.postDetails);
  const details = useCommentsSheetStore(s => s.previewHostName === hostName && Boolean(s.postDetails));
  const target = getCommentsPreviewFrame(width, height, insets.top, frame ? frame.width / frame.height : 9 / 16, details);
  const mediaStyle = useAnimatedStyle(() => {
    if (!active || !frame) return {};
    const p = progress.value;
    return {
      position: 'absolute',
      left: frame.x + (target.left - frame.x) * p,
      top: frame.y + (target.top - frame.y) * p,
      width: frame.width + (target.width - frame.width) * p,
      height: frame.height + (target.height - frame.height) * p,
      borderRadius: 12 * p,
      overflow: 'hidden',
    };
  });
  const open = (payload: Payload, hasMedia: boolean) => {
    const show = (measured?: Frame) => {
      if (measured && measured.width > 0 && measured.height > 0) {
        progress.value = 0;
        openComments({ ...payload, clipPreviewProgress: progress, previewHostName: hostName, previewFrame: measured });
      } else openComments(payload);
    };
    if (hasMedia && source.current) source.current.measureInWindow((x, y, width, height) => show({ x, y, width, height }));
    else show();
  };
  return { source, active, playing, frame, hostName, mediaStyle, open };
}
