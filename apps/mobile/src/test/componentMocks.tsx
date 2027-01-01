/**
 * Shared jest module factories for component tests. Use inside factories:
 *   jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
 */
import React from 'react';
import { Pressable, View } from 'react-native';

const theme = {
  colors: new Proxy({}, { get: () => '#000000' }),
  typography: new Proxy({}, { get: () => ({}) }),
  radius: new Proxy({}, { get: () => 8 }),
  spacing: new Proxy({}, { get: () => 8 }),
  shadows: new Proxy({}, { get: () => ({}) }),
  motion: { pressScale: 0.97, fast: 120 },
  icons: { stroke: 1.8 },
  mode: 'light',
};

export const themeModule = { useTheme: () => theme };

export const appIconModule = {
  AppIcon: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
};

export const pressableScaleModule = {
  PressableScale: ({ children, onPress, testID, accessibilityLabel, disabled, accessibilityState }: any) => (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={accessibilityState}>
      {children}
    </Pressable>
  ),
};

export const reanimatedModule = {
  __esModule: true,
  default: { View: ({ children, ...rest }: any) => <View {...rest}>{children}</View> },
  ReduceMotion: { System: 'system' },
  useAnimatedStyle: (factory: () => unknown) => factory(),
  useSharedValue: (value: unknown) => ({ value }),
  withSequence: (...values: unknown[]) => values[values.length - 1],
  withTiming: (value: unknown) => value,
  SlideInDown: { duration: () => ({}) },
};

export const safeAreaModule = {
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
};

/** Screen adapter tests can drive a location choice independently of the picker UI. */
export const locationPickerModule = {
  LocationPicker: ({ pickerRef, ...props }: any) => {
    React.useImperativeHandle(pickerRef, () => ({ requestBack: props.onClose }));
    return React.createElement('location-picker', props, props.footer);
  },
};

/** First element carrying this testID (composite before host). */
export function byTestId(
  renderer: { root: { findAll: (predicate: (node: any) => boolean) => any[] } },
  testID: string,
) {
  const found = renderer.root.findAll(node => node.props?.testID === testID);
  if (found.length === 0) throw new Error(`No element with testID "${testID}"`);
  return found[0];
}

export function countTestId(
  renderer: { root: { findAll: (predicate: (node: any) => boolean) => any[] } },
  testID: string,
) {
  return renderer.root.findAll(node => node.props?.testID === testID).length;
}
