import React from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { AdaptiveGlyph } from '@/shared/components/AdaptiveGlyph';
import { PressableScale } from '@/shared/components/PressableScale';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { glassTokens } from '@/shared/theme/glassTokens';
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
  adaptiveGlyph?: boolean;
  variant?: 'surface' | 'plain' | 'media' | 'over-media' | 'over-media-outline';
  layout?: 'row' | 'column';
  count?: string | number;
  countColor?: string;
  countStyle?: StyleProp<TextStyle>;
  countMaxFontSizeMultiplier?: number;
  label?: string;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  hitSlop?: number;
};

export function IconButton({
  name, onPress, onLongPress, delayLongPress, size, color, active,
  filled = false, animateSelection = false, loading = false, busy = false,
  disabled = false, glass = false, adaptiveGlyph, variant = 'surface', layout = 'row',
  count, countColor, countStyle, countMaxFontSizeMultiplier, label, accessibilityLabel, style, testID, hitSlop,
}: Props) {
  const theme = useTheme();
  const media = variant === 'media';
  const outline = variant === 'over-media-outline';
  const overMedia = variant === 'over-media' || outline;
  const column = layout === 'column';
  const iconSize = size ?? (outline ? 28 : overMedia ? 24 : 22);
  const iconColor = color ?? (media || overMedia ? palette.white : active ? theme.colors.primary : theme.colors.textPrimary);
  const off = disabled || loading;
  const copy = count ?? label;
  const adaptive = adaptiveGlyph ?? (!outline && (media || overMedia || glass));
  const adaptiveColor = adaptive && color == null && !loading;
  const treatment = adaptive || outline ? undefined : media || overMedia ? 'media' : glass ? 'floating' : undefined;
  const backdrop = treatment ? <GlassBackdrop variant={treatment} radius={glassTokens.radius.pill} /> : null;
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
    <Animated.View style={[styles.icon, outline && { width: iconSize, height: iconSize }, outline && Platform.OS === 'ios' && styles.mediaGlyphShadow, iconMotion]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {loading ? <ActivityIndicator size="small" color={iconColor} /> : (
        <>
          {outline && !adaptiveColor && Platform.OS !== 'ios' ? (
            <View style={styles.glyphShadow}>
              <AppIcon name={name} size={iconSize} color={mediaShadow} strokeWidth={theme.icons.stroke + 1.8} />
            </View>
          ) : null}
          <AdaptiveGlyph enabled={adaptiveColor} fallback={overMedia || media || theme.mode === 'dark' ? '#fff' : '#000'}>
            {ink => {
              const glyphColor = adaptiveColor ? ink : iconColor;
              return <AppIcon name={name} size={iconSize} color={glyphColor} strokeWidth={theme.icons.stroke} fill={filled ? glyphColor : 'none'} />;
            }}
          </AdaptiveGlyph>
        </>
      )}
    </Animated.View>
  );
  const text = copy != null ? (
    <Text
      numberOfLines={1}
      adjustsFontSizeToFit={overMedia && column}
      maxFontSizeMultiplier={count != null ? countMaxFontSizeMultiplier : undefined}
      style={[
        styles.copy,
        count != null && !column && styles.inlineCount,
        column && styles.columnCopy,
        overMedia && column && styles.mediaColumnCopy,
        { color: count != null ? countColor ?? iconColor : iconColor },
        count != null && countStyle,
      ]}
    >
      {copy}
    </Text>
  ) : null;
  const content = column && !overMedia ? (
    <View style={styles.column}>
      <View style={[styles.target, style]}>{backdrop}{icon}</View>
      {text}
    </View>
  ) : (
    <View style={[
      styles.target,
      overMedia && styles.overMediaTarget,
      column && styles.overMediaColumn,
      copy != null && (column ? styles.overMediaWithCount : styles.withCopy),
      { borderRadius: theme.radius.pill, backgroundColor: variant === 'surface' && !glass && !adaptive ? theme.colors.surfaceMuted : undefined },
      style,
    ]}>
      {backdrop}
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
      {content}
    </PressableScale>
  );
}

const touchSize = Platform.OS === 'android' ? 48 : 44;
const mediaShadow = 'rgba(0,0,0,0.5)';

const styles = StyleSheet.create({
  target: { minWidth: touchSize, minHeight: touchSize, alignItems: 'center', justifyContent: 'center', flexDirection: 'row' },
  icon: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  mediaGlyphShadow: { shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  glyphShadow: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', transform: [{ translateY: 0.6 }] },
  column: { width: 50, alignItems: 'center', gap: 2 },
  overMediaTarget: { minWidth: 48, minHeight: 48 },
  overMediaColumn: { width: 50, flexDirection: 'column' },
  overMediaWithCount: { gap: 2, paddingVertical: 3 },
  withCopy: { gap: 4, paddingHorizontal: 4 },
  disabled: { opacity: 0.55 },
  copy: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  inlineCount: { minWidth: 36 },
  mediaColumnCopy: { maxWidth: '100%' },
  columnCopy: {
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
});
