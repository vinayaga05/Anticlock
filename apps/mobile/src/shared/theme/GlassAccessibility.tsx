import React, { createContext, useContext, useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

const initialPreferences = { reduceMotion: false, reduceTransparency: false };
const GlassAccessibilityContext = createContext(initialPreferences);

export function GlassAccessibilityProvider({
  children,
}: React.PropsWithChildren) {
  const [preferences, setPreferences] = useState(initialPreferences);

  useEffect(() => {
    let mounted = true;
    let motionEventReceived = false;
    let transparencyEventReceived = false;
    const setMotion = (reduceMotion: boolean) => {
      if (mounted) setPreferences(current => ({ ...current, reduceMotion }));
    };
    const setTransparency = (reduceTransparency: boolean) => {
      if (mounted)
        setPreferences(current => ({ ...current, reduceTransparency }));
    };
    const motion = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      enabled => {
        motionEventReceived = true;
        setMotion(enabled);
      },
    );
    const transparency =
      Platform.OS === 'ios'
        ? AccessibilityInfo.addEventListener(
            'reduceTransparencyChanged',
            enabled => {
              transparencyEventReceived = true;
              setTransparency(enabled);
            },
          )
        : undefined;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(enabled => {
        if (!motionEventReceived) setMotion(enabled);
      })
      .catch(() => undefined);
    if (Platform.OS === 'ios') {
      AccessibilityInfo.isReduceTransparencyEnabled()
        .then(enabled => {
          if (!transparencyEventReceived) setTransparency(enabled);
        })
        .catch(() => undefined);
    }
    return () => {
      mounted = false;
      motion.remove();
      transparency?.remove();
    };
  }, []);

  return (
    <GlassAccessibilityContext.Provider value={preferences}>
      {children}
    </GlassAccessibilityContext.Provider>
  );
}

export function useGlassAccessibility() {
  return useContext(GlassAccessibilityContext);
}
