import React from 'react';
import {
  Platform,
  StyleSheet,
  UIManager,
  View,
  requireNativeComponent,
  type ViewProps,
} from 'react-native';
import { BlurView } from '@react-native-community/blur';
import { useTheme } from '@/shared/hooks/useTheme';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import {
  getGlassMaterial,
  glassTokens,
  type GlassVariant,
} from '@/shared/theme/glassTokens';

const nativeName = 'KnockGlassMaterial';
const NativeGlass =
  Platform.OS === 'ios' &&
  Number.parseInt(String(Platform.Version), 10) >= 26 &&
  UIManager.hasViewManagerConfig(nativeName)
    ? requireNativeComponent<
        ViewProps & { cornerRadius: number; dark: boolean }
      >(nativeName)
    : null;

type GlassProps = {
  variant?: GlassVariant;
  radius?: number;
  squareBottom?: boolean;
  dark?: boolean;
  /** Reserve live backdrop sampling for larger, isolated chrome surfaces. */
  optics?: boolean;
};

export const GlassBackdrop = React.memo(function GlassBackdropView({
  variant = 'floating',
  radius = glassTokens.radius[variant === 'sheet' ? 'sheet' : 'control'],
  squareBottom = false,
  optics = false,
  dark: darkOverride,
}: GlassProps) {
  const theme = useTheme();
  const dark = darkOverride ?? (theme.mode === 'dark' || variant === 'media');
  const { reduceTransparency } = useGlassAccessibility();
  const sampleBackdrop = optics && !reduceTransparency && Platform.OS === 'ios';
  const nativeBackdrop = sampleBackdrop && NativeGlass && !squareBottom;
  const { tint, border } = getGlassMaterial(
    variant,
    dark,
    reduceTransparency,
    sampleBackdrop,
  );
  const corners = {
    borderRadius: radius,
    borderBottomLeftRadius: squareBottom ? 0 : radius,
    borderBottomRightRadius: squareBottom ? 0 : radius,
  };
  const edgeStyle = [
    StyleSheet.absoluteFill,
    corners,
    styles.edge,
    { backgroundColor: tint, borderColor: border },
  ];
  if (!sampleBackdrop) {
    return (
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={edgeStyle}
      />
    );
  }
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, !nativeBackdrop && styles.clip, corners]}
    >
      {nativeBackdrop ? (
        <NativeGlass
          style={StyleSheet.absoluteFill}
          cornerRadius={radius}
          dark={dark}
        />
      ) : (
        <BlurView
          style={StyleSheet.absoluteFill}
          blurType={dark ? 'dark' : 'light'}
          blurAmount={16}
          reducedTransparencyFallbackColor={
            getGlassMaterial(variant, dark, true).tint
          }
        />
      )}
      <View style={edgeStyle} />
    </View>
  );
});

export function GlassSurface({
  children,
  variant,
  radius,
  squareBottom,
  optics,
  dark,
  ...props
}: ViewProps & GlassProps) {
  return (
    <View {...props}>
      <GlassBackdrop
        variant={variant}
        radius={radius}
        squareBottom={squareBottom}
        optics={optics}
        dark={dark}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  edge: { borderWidth: StyleSheet.hairlineWidth },
});
