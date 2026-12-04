import React, { createContext, useContext, useMemo } from 'react';
import type { Gesture } from 'react-native-gesture-handler';

type ScrollGesture = ReturnType<typeof Gesture.Native> | ReturnType<typeof Gesture.Pan>;
export const MediaScrollGestures = createContext<ScrollGesture[]>([]);
export const MediaPinchGesture = createContext<ReturnType<typeof Gesture.Manual> | null>(null);

export function MediaGestureBoundary({ gesture, children }: React.PropsWithChildren<{
  gesture: ScrollGesture;
}>) {
  const parents = useContext(MediaScrollGestures);
  const gestures = useMemo(() => [...parents, gesture], [parents, gesture]);
  return <MediaScrollGestures.Provider value={gestures}>{children}</MediaScrollGestures.Provider>;
}
