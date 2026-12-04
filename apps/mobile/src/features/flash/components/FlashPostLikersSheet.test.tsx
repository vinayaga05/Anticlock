import React from 'react';
import { FlatList, Modal, Platform } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Renderer from 'react-test-renderer';
import { glassTokens } from '@/shared/theme/glassTokens';
import { FlashPostLikersSheet } from './FlashPostLikersSheet';
import { FlashActionRow } from './FlashActionRow';

const mockSpring = jest.fn((value: number, _config: unknown) => value);
const mockTotals = jest.fn();
jest.mock('@tanstack/react-query', () => ({
  skipToken: Symbol(),
  useInfiniteQuery: (options: unknown) => mockTotals(options),
}));
jest.mock('@/shared/api/contentEngagement', () => ({
  fetchContentPostLikers: jest.fn(),
}));
const mockTiming = jest.fn((value: number, _config: unknown) => value);
let mockAnimationEnd: ((finished: boolean) => void) | undefined;

jest.mock('react-native-reanimated', () => ({
  ...require('@/test/componentMocks').reanimatedModule,
  useSharedValue: (value: unknown) =>
    require('react').useRef({ value }).current,
  cancelAnimation: jest.fn(),
  runOnJS: (fn: unknown) => fn,
  withSpring: (value: number, config: unknown) => mockSpring(value, config),
  withTiming: (
    value: number,
    config: unknown,
    callback?: (finished: boolean) => void,
  ) => {
    if (callback) mockAnimationEnd = callback;
    return mockTiming(value, config);
  },
}));
jest.mock('react-native-gesture-handler', () => {
  const { View } = require('react-native');
  return {
    GestureHandlerRootView: View,
    GestureDetector: ({ children }: React.PropsWithChildren) => children,
    Gesture: {
      Pan: () => {
        const handlers: Record<string, unknown> = {};
        const gesture: Record<string, unknown> = { handlers };
        for (const event of [
          'activeOffsetY',
          'failOffsetX',
          'onStart',
          'onUpdate',
          'onEnd',
          'onFinalize',
        ]) {
          gesture[event] = (value: unknown) => {
            handlers[event] = value;
            return gesture;
          };
        }
        return gesture;
      },
    },
  };
});

beforeEach(() => {
  mockTotals.mockReset().mockReturnValue({});
  mockSpring.mockClear();
  mockTiming.mockClear();
  mockAnimationEnd = undefined;
});

jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  'react-native-safe-area-context',
  () => require('@/test/componentMocks').safeAreaModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/IconButton', () => ({ IconButton: () => null }));
jest.mock('@/shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('@/shared/components/ActionFeedback', () => ({
  ActionFeedback: () => null,
}));
jest.mock('./ReactionPicker', () => ({ REACTION_META: [] }));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({
  ProfileAvatar: () => null,
}));
test('shows only the supplied likes and views totals', () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(
      <FlashPostLikersSheet likeCount={8} viewCount={20} onClose={jest.fn()} />,
    );
  });
  expect(
    tree.root.findAllByProps({ accessibilityLabel: '8 Likes' }).length,
  ).toBeGreaterThan(0);
  expect(
    tree.root.findAllByProps({ accessibilityLabel: '20 Views' }).length,
  ).toBeGreaterThan(0);
  expect(tree.root.findAllByProps({ children: 'Liked by' })).toHaveLength(0);
  Renderer.act(() => tree.unmount());
});

test('refreshes the liker list and totals when opened for a published post', () => {
  const refetch = jest.fn();
  const liker = {
    id: 'b',
    displayName: 'Bala',
    handle: 'bala',
    avatarUrl: null,
  };
  mockTotals.mockReturnValue({
    data: { pages: [{ items: [liker], likeCount: 12, viewCount: 34 }] },
    refetch,
    isRefetching: false,
  });
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(
      <FlashPostLikersSheet
        postId="post-a"
        likeCount={8}
        viewCount={20}
        onClose={jest.fn()}
      />,
    );
  });
  expect(mockTotals).toHaveBeenLastCalledWith(
    expect.objectContaining({ refetchOnMount: 'always' }),
  );
  expect(
    tree.root.findAllByProps({ accessibilityLabel: '12 Likes' }).length,
  ).toBeGreaterThan(0);
  expect(
    tree.root.findAllByProps({ accessibilityLabel: '34 Views' }).length,
  ).toBeGreaterThan(0);
  const list = tree.root.findByType(FlatList);
  expect(list.props.data).toEqual([liker]);
  Renderer.act(() => list.props.onRefresh());
  expect(refetch).toHaveBeenCalledWith({ cancelRefetch: false });
  Renderer.act(() => tree.unmount());
});

test('uses the comment spring and snaps and dismisses when dragged from the handle', () => {
  const onClose = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<FlashPostLikersSheet onClose={onClose} />);
  });
  const modal = () => tree.root.findByType(Modal);
  const drag = (translationY: number, velocityY: number, completed = true) => {
    const { handlers } = tree.root.findByType(GestureDetector).props.gesture;
    Renderer.act(() => {
      handlers.onStart();
      handlers.onUpdate({ translationY });
      if (completed) handlers.onEnd({ velocityY });
      handlers.onFinalize({}, completed);
    });
  };

  Renderer.act(() => modal().props.onShow());
  expect(modal().props.animationType).toBe('none');
  expect(mockSpring).toHaveBeenCalledWith(0.72, {
    ...glassTokens.motion.sheetSpring,
    reduceMotion: 'system',
  });
  drag(200, 1600, false);
  expect(mockTiming).not.toHaveBeenCalled();
  drag(-120, -850);
  expect(
    tree.root.findAllByProps({
      accessibilityLabel: 'Collapse likes and views',
    }),
  ).not.toHaveLength(0);
  drag(180, 1300);
  expect(
    tree.root.findAllByProps({ accessibilityLabel: 'Expand likes and views' }),
  ).not.toHaveLength(0);
  drag(180, 1300);
  expect(onClose).not.toHaveBeenCalled();
  expect(mockTiming).toHaveBeenCalledTimes(2);
  Renderer.act(() => modal().props.onRequestClose());
  expect(mockTiming).toHaveBeenCalledTimes(2);
  Renderer.act(() => mockAnimationEnd!(true));
  if (Platform.OS === 'ios') Renderer.act(() => modal().props.onDismiss());
  expect(onClose).toHaveBeenCalledTimes(1);
  Renderer.act(() => tree.unmount());
});

test('the owner can open the zero count independently of the heart', () => {
  const onLikesPress = jest.fn();
  const onLikePress = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(
      <FlashActionRow
        likeCount={0}
        commentCount={0}
        shareCount={0}
        onLikePress={onLikePress}
        onLikesPress={onLikesPress}
        onLikeLongPress={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onSave={jest.fn()}
      />,
    );
  });
  Renderer.act(() =>
    tree.root
      .findAllByProps({
        accessibilityLabel: 'View likes and views, 0 likes',
      })[0]!
      .props.onPress(),
  );
  expect(onLikesPress).toHaveBeenCalledTimes(1);
  expect(onLikePress).not.toHaveBeenCalled();
  Renderer.act(() =>
    tree.root
      .findAllByProps({ accessibilityLabel: 'Like' })[0]!
      .props.onPress(),
  );
  expect(onLikePress).toHaveBeenCalledTimes(1);
  Renderer.act(() => tree.unmount());
});
