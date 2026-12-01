import React from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  type TextProps,
  type TextInputProps,
  type TextStyle,
} from 'react-native';

function useScaledTextStyle(style: TextProps['style']): TextStyle {
  const { fontScale } = useWindowDimensions();
  const resolved = StyleSheet.flatten(style) ?? {};
  // Updating native font metrics also invalidates Fabric's measured layout when
  // Dynamic Type changes while this screen is mounted.
  return {
    fontSize: (resolved.fontSize ?? 14) * fontScale,
    ...(resolved.lineHeight != null
      ? { lineHeight: resolved.lineHeight * fontScale }
      : {}),
  };
}

export function ProductDetailText({ style, ...props }: TextProps) {
  const scaledStyle = useScaledTextStyle(style);
  return (
    <Text {...props} allowFontScaling={false} style={[style, scaledStyle]} />
  );
}

export function ProductDetailTextInput({ style, ...props }: TextInputProps) {
  const scaledStyle = useScaledTextStyle(style);
  return (
    <TextInput
      {...props}
      allowFontScaling={false}
      style={[style, scaledStyle]}
    />
  );
}
