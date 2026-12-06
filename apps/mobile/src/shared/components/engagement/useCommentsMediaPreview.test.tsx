import React from 'react';
import { View, type ViewStyle } from 'react-native';
import Renderer from 'react-test-renderer';
import { useCommentsMediaPreview } from './useCommentsMediaPreview';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';

jest.mock('react-native-reanimated', () => ({
  ...require('@/test/componentMocks').reanimatedModule,
  useSharedValue: (value: number) => require('react').useRef({ value }).current,
}));
jest.mock('react-native-safe-area-context', () => require('@/test/componentMocks').safeAreaModule);

test('measures the inline player, shares progress with comments, and restores its original layout on close', () => {
  let preview!: ReturnType<typeof useCommentsMediaPreview>;
  function Harness() {
    preview = useCommentsMediaPreview('post-a', 'detail-a');
    return <View ref={preview.source}><View testID="retained-player" /></View>;
  }
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<Harness />, { createNodeMock: () => ({
      measureInWindow: (callback: Function) => callback(0, 240, 390, 220),
    }) });
  });
  preview.source.current = { measureInWindow: (callback: Function) => callback(0, 240, 390, 220) } as unknown as View;
  Renderer.act(() => preview.open({ sourceType: 'flashPost', contentId: 'post-a', commentCount: 3, hostKey: 'detail-a' }, true));
  expect(preview.active).toBe(true);
  expect(preview.playing).toBe(true);
  const sheet = useCommentsSheetStore.getState();
  expect(sheet.previewHostName).toBe('comments-media:detail-a:post-a');
  expect(preview.frame).toEqual({ x: 0, y: 240, width: 390, height: 220 });
  Renderer.act(() => { sheet.clipPreviewProgress!.value = 1; tree.update(<Harness key="recycled-row" />); });
  expect(preview.active).toBe(true);
  expect(preview.frame).toEqual({ x: 0, y: 240, width: 390, height: 220 });
  expect((preview.mediaStyle as unknown as ViewStyle).height).toBeGreaterThan(0);
  const player = tree.root.findByProps({ testID: 'retained-player' });
  Renderer.act(() => { sheet.setPlaybackActive(false); });
  expect(preview.playing).toBe(false);
  Renderer.act(() => sheet.requestClose());
  expect(preview.active).toBe(true);
  Renderer.act(() => useCommentsSheetStore.getState().completeClose());
  expect(preview.active).toBe(false);
  expect(preview.mediaStyle).toEqual({});
  expect(tree.root.findByProps({ testID: 'retained-player' })).toBe(player);
  Renderer.act(() => tree.unmount());
});
