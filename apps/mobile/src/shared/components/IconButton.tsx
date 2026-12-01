import React from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { Glass } from '@/shared/components/Glass';
import { palette } from '@/shared/theme/colors';

type Props = {
  name: IconName;
  onPress?: PressableProps['onPress'];
  onLongPress?: () => void;
  delayLongPress?: number;
  size?: number;
  color?: string;
  active?: boolean;
  filled?: boolean;
  animateSelection?: boolean;
  loading?: boolean;
  busy?: boolean;
  disabled?: boolean;
  glass?: boolean;
  variant?: 'surface' | 'plain' | 'media';
  layout?: 'row' | 'column';
  count?: string | number;
  label?: string;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  hitSlop?: number;
};

export function IconButton({
  name, onPress, onLongPress, delayLongPress, size = 22, color, active,
  filled = false, animateSelection = false, loading = false, busy = false,
  disabled = false, glass = false, variant = 'surface', layout = 'row',
  count, label, accessibilityLabel, style, testID, hitSlop,
}: Props) {
  const theme = useTheme();
  const media = variant === 'media';
  const column = layout === 'column';
  const iconColor = color ?? (media ? palette.white : active ? theme.colors.primary : theme.colors.textPrimary);
  const off = disabled || loading;
  const copy = count ?? label;
  const iconScale = useSharedValue(1);
  const iconMotion = useAnimatedStyle(() => ({ transform: [{ scale: iconScale.value }] }));
  const handlePress: PressableProps['onPress'] = event => {
    if (animateSelection) {
      iconScale.value = withSequence(
        withTiming(active ? 0.92 : 1.16, { duration: Math.round(theme.motion.fast / 2), reduceMotion: ReduceMotion.System }),
        withTiming(1, { duration: theme.motion.fast, reduceMotion: ReduceMotion.System }),
      );
    }
    onPress?.(event);
  };

  const icon = (
    <Animated.View style={[styles.icon, iconMotion]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {loading ? <ActivityIndicator size="small" color={iconColor} /> : (
        <AppIcon name={name} size={size} color={iconColor} strokeWidth={theme.icons.stroke} fill={filled ? iconColor : 'none'} />
      )}
    </Animated.View>
  );
  const text = copy != null ? (
    <Text numberOfLines={1} style={[styles.copy, count != null && !column && styles.inlineCount, column && styles.columnCopy, { color: iconColor }]}>
      {copy}
    </Text>
  ) : null;
  const content = column ? (
    <View style={styles.column}>
      <View style={[styles.target, media && styles.scrim, style]}>{icon}</View>
      {text}
    </View>
  ) : (
    <View style={[
      styles.target,
      copy != null && styles.withCopy,
      { borderRadius: theme.radius.pill, backgroundColor: variant === 'surface' && !glass ? theme.colors.surfaceMuted : undefined },
      media && styles.scrim,
      style,
    ]}>
      {icon}
      {text}
    </View>
  );

  return (
    <PressableScale
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: active, busy: loading || busy, disabled: off }}
      onPress={onPress ? handlePress : undefined}
      onLongPress={onLongPress}
      delayLongPress={delayLongPress}
      disabled={off}
      style={disabled && !loading ? styles.disabled : undefined}
      testID={testID}
      hitSlop={hitSlop}
    >
      {glass ? <Glass intensity="light" radius={theme.radius.pill} blur={false}>{content}</Glass> : content}
    </PressableScale>
  );
}

const touchSize = Platform.OS === 'android' ? 48 : 44;

const styles = StyleSheet.create({
  target: { minWidth: touchSize, minHeight: touchSize, alignItems: 'center', justifyContent: 'center', flexDirection: 'row' },
  icon: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  column: { width: 50, alignItems: 'center', gap: 2 },
  withCopy: { gap: 4, paddingHorizontal: 4 },
  scrim: { backgroundColor: 'rgba(0,0,0,0.64)', borderRadius: touchSize / 2 },
  disabled: { opacity: 0.55 },
  copy: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  inlineCount: { minWidth: 36 },
  columnCopy: {
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
});
