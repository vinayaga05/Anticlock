import React, { PropsWithChildren } from 'react';
import { Pressable, type AccessibilityState, type PressableProps, type StyleProp, ViewStyle } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '@/shared/hooks/useTheme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type Props = PropsWithChildren<{
  onPress?: PressableProps['onPress'];
  onLongPress?: () => void;
  delayLongPress?: number;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: PressableProps['accessibilityRole'];
  accessibilityState?: AccessibilityState;
  testID?: string;
  hitSlop?: number;
  scaleTo?: number;
  android_disableSound?: PressableProps['android_disableSound'];
}>;

export function PressableScale({
  children,
  onPress,
  onLongPress,
  delayLongPress,
  style,
  disabled,
  accessibilityLabel,
  accessibilityRole = 'button',
  accessibilityState,
  testID,
  hitSlop,
  scaleTo,
  android_disableSound,
}: Props) {
  const theme = useTheme();
  const scale = useSharedValue(1);
  const target = scaleTo ?? theme.motion.pressScale;
  const timing = { duration: theme.motion.fast, reduceMotion: ReduceMotion?.System };

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <AnimatedPressable
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={accessibilityState}
      testID={testID}
      hitSlop={hitSlop}
      disabled={disabled}
      android_disableSound={android_disableSound}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={delayLongPress}
      onPressIn={() => {
        scale.value = withTiming(target, timing);
      }}
      onPressOut={() => {
        scale.value = withTiming(1, timing);
      }}
      style={[animatedStyle, style]}>
      {children}
    </AnimatedPressable>
  );
}
