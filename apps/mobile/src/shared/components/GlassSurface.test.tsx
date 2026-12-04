import React from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import Renderer from 'react-test-renderer';
import { GlassBackdrop } from './GlassSurface';
import { GlassAccessibilityProvider } from '@/shared/theme/GlassAccessibility';

jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);

test('uses solid media glass when the system turns on Reduce Transparency', async () => {
  const subscription = { remove: jest.fn() } as unknown as ReturnType<typeof AccessibilityInfo.addEventListener>;
  let notifyTransparency!: (enabled: boolean) => void;
  jest
    .spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled')
    .mockResolvedValue(false);
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((event: string, handler: unknown) => {
    if (event === 'reduceTransparencyChanged') notifyTransparency = handler as typeof notifyTransparency;
    return subscription;
  });
  let tree!: Renderer.ReactTestRenderer;
  await Renderer.act(async () => {
    tree = Renderer.create(
      <GlassAccessibilityProvider>
        <GlassBackdrop variant="media" />
      </GlassAccessibilityProvider>,
    );
  });
  const surface = () => tree.root.findByType(View);
  const fill = () => StyleSheet.flatten(surface().props.style).backgroundColor;
  expect(fill()).toMatch(/^rgba\(/);
  Renderer.act(() => notifyTransparency(true));
  expect(fill()).toMatch(/^#[\da-f]{6}$/i);
  expect(surface().props.pointerEvents).toBe('none');
  Renderer.act(() => tree.unmount());
  jest.restoreAllMocks();
});
