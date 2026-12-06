import React from 'react';
import { FlatList, Modal, Platform, TextInput } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Renderer from 'react-test-renderer';
import { glassTokens } from '@/shared/theme/glassTokens';
import { LikesAndViewsSheet } from '@/shared/components/engagement/LikesAndViewsSheet';
import { FlashActionRow } from '@/features/flash/components/FlashActionRow';

const mockSpring = jest.fn((value: number, _config: unknown) => value);
const mockTotals = jest.fn();
jest.mock('@tanstack/react-query', () => ({
  skipToken: Symbol(),
  useInfiniteQuery: (options: unknown) => mockTotals(options),
}));
jest.mock('@/shared/api/contentEngagement', () => ({
  fetchContentPostLikers: jest.fn(),
}));
const mockFollow = jest.fn();
jest.mock('@/shared/api/profileFollows', () => ({
  useProfileFollowMutation: () => ({ mutate: mockFollow }),
}));
jest.mock('@/shared/api/storyHooks', () => ({
  useContentProfileQuery: () => ({ data: { relationship: { canFollow: true, followStatus: 'not_following' } } }),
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
      Native: () => ({ simultaneousWithExternalGesture: jest.fn() }),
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
          'simultaneousWithExternalGesture',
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
jest.mock('@/shared/publishing/ProfileAvatar', () => ({
  ProfileAvatar: () => null,
}));
test('shows only the supplied likes and views totals', () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(
      <LikesAndViewsSheet likeCount={8} viewCount={20} onClose={jest.fn()} />,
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
      <LikesAndViewsSheet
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
  expect(list.props.onRefresh).toBeUndefined();
  expect(refetch).not.toHaveBeenCalled();
  Renderer.act(() => tree.unmount());
});

test('filters the Clip liker rows and exposes a separate follow action', () => {
  mockFollow.mockClear();
  const liker = { id: 'b', displayName: 'Bala', handle: 'balaknock', avatarUrl: null };
  const other = { id: 'c', displayName: 'Priya', handle: 'priya', avatarUrl: null };
  mockTotals.mockReturnValue({ data: { pages: [{ items: [liker, other], likeCount: 1500 }] }, isRefetching: false });
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<LikesAndViewsSheet postId="clip-a" viewer={{ id: 'a', type: 'personal' }} onClose={jest.fn()} />);
  });
  const search = tree.root.findByType(TextInput);
  Renderer.act(() => search.props.onChangeText('@BALAK'));
  expect(tree.root.findByType(FlatList).props.data).toEqual([liker]);
  expect(tree.root.findAllByProps({ children: '1.5K' }).length).toBeGreaterThan(0);
  const follow = tree.root.findAllByProps({ accessibilityLabel: 'Follow Bala' }).find(node => typeof node.props.onPress === 'function');
  Renderer.act(() => follow!.props.onPress());
  expect(mockFollow).toHaveBeenCalledWith('follow', expect.any(Object));
  Renderer.act(() => tree.unmount());
});

test('a downward drag on the liker list dismisses without refetching it', () => {
  const refetch = jest.fn();
  const onClose = jest.fn();
  mockTotals.mockReturnValue({ data: { pages: [{ items: [] }] }, refetch });
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<LikesAndViewsSheet postId="post-a" onClose={onClose} />); });
  const modal = tree.root.findByType(Modal);
  Renderer.act(() => modal.props.onShow());
  const pan = tree.root.findAllByType(GestureDetector)[1].props.gesture.handlers;
  Renderer.act(() => {
    pan.onStart();
    pan.onUpdate({ translationY: 190 });
    pan.onEnd({ velocityY: 1400 });
    pan.onFinalize({}, true);
  });
  Renderer.act(() => mockAnimationEnd!(true));
  if (Platform.OS === 'ios') Renderer.act(() => modal.props.onDismiss());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(refetch).not.toHaveBeenCalled();
  Renderer.act(() => tree.unmount());
});

test('uses the comment spring and snaps and dismisses when dragged from the handle', () => {
  const onClose = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<LikesAndViewsSheet onClose={onClose} />);
  });
  const modal = () => tree.root.findByType(Modal);
  const drag = (translationY: number, velocityY: number, completed = true) => {
    const { handlers } = tree.root.findAllByType(GestureDetector)[0].props.gesture;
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
