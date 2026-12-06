import React, { createContext, useId, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedRef, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { PortalHost } from 'react-native-teleport';

function useOverlay() {
  const hostName = `media-pinch:${useId()}`;
  const host = useAnimatedRef<View>();
  const owner = useSharedValue<string | null>(null);
  const progress = useSharedValue(0);
  return useMemo(() => ({ hostName, host, owner, progress }), [hostName, host, owner, progress]);
}

export const PinchZoomOverlayContext = createContext<ReturnType<typeof useOverlay> | null>(null);

/** Lift the existing native media surface above lists, carousels and navigation chrome. */
export function PinchZoomOverlayProvider({ children }: React.PropsWithChildren) {
  const overlay = useOverlay();
  const dim = useAnimatedStyle(() => ({ opacity: overlay.progress.value * 0.55 }));
  return (
    <PinchZoomOverlayContext.Provider value={overlay}>
      <View style={styles.root} collapsable={false}>
        {children}
        <View ref={overlay.host} pointerEvents="none" collapsable={false} style={styles.overlay}>
          <Animated.View style={[styles.backdrop, dim]} />
          <PortalHost name={overlay.hostName} style={StyleSheet.absoluteFill} />
        </View>
      </View>
    </PinchZoomOverlayContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  overlay: { ...StyleSheet.absoluteFill, zIndex: 1000, elevation: 1000 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: '#000' },
});
