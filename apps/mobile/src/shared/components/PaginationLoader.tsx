import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '@/shared/hooks/useTheme';
import { softFill } from '@/shared/theme/colors';

const dotPhases = [0, 0.13, 0.26];

function LoadingDot({
  phase,
  offset,
  color,
  reduceMotion,
}: {
  phase: SharedValue<number>;
  offset: number;
  color: string;
  reduceMotion: boolean;
}) {
  const motionStyle = useAnimatedStyle(() => {
    const position = (phase.value - offset + 1) % 1;
    const pulse =
      !reduceMotion && position < 0.52
        ? Math.sin((position / 0.52) * Math.PI) ** 2
        : 0;

    return {
      opacity: (reduceMotion ? 0.72 : 0.48) + pulse * 0.52,
      transform: [{ translateY: -2.5 * pulse }, { scale: 1 + pulse * 0.28 }],
    };
  });

  return (
    <Animated.View
      style={[styles.dot, { backgroundColor: color }, motionStyle]}
    />
  );
}

export function PaginationLoader({
  label,
  accent,
}: {
  label: string;
  accent?: string;
}) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const phase = useSharedValue(0);
  const color = accent ?? theme.colors.primary;

  useEffect(() => {
    if (reduceMotion) return;
    phase.value = withRepeat(
      withTiming(1, { duration: 1120, easing: Easing.linear }),
      -1,
    );
    return () => cancelAnimation(phase);
  }, [phase, reduceMotion]);

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
        },
      ]}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          styles.track,
          {
            backgroundColor: softFill(color, theme.mode === 'dark' ? 0.2 : 0.1),
          },
        ]}
      >
        {dotPhases.map(offset => (
          <LoadingDot
            key={offset}
            phase={phase}
            offset={offset}
            color={color}
            reduceMotion={reduceMotion}
          />
        ))}
      </View>
      <Text
        role="status"
        accessibilityLiveRegion="polite"
        style={[
          theme.typography.bodySmall,
          styles.label,
          { color: theme.colors.textSecondary },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    gap: 9,
    maxWidth: '100%',
    minHeight: 40,
    paddingVertical: 7,
    paddingStart: 8,
    paddingEnd: 13,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
  },
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  dot: { width: 5, height: 5, borderRadius: 2.5 },
  label: { flexShrink: 1, fontWeight: '500' },
});
