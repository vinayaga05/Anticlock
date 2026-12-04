import React from 'react';
import { Pressable, Text } from 'react-native';
import Renderer from 'react-test-renderer';
import { FlashPostCard } from './FlashPostCard';
import type { FlashPost } from '@/shared/data/flash/types';

const mockOpenComments = jest.fn();
const mockToggleSave = jest.fn();
const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('@/shared/publishing/ProfileAvatar', () => ({
  ProfileAvatar: () => null,
}));
jest.mock('@/shared/components/GlassActionDialog', () => ({
  GlassActionDialog: () => null,
}));
jest.mock('@/shared/components/ActionFeedback', () => ({
  ActionFeedback: () => null,
}));
jest.mock('@/shared/components/IconButton', () => {
  const { Pressable: MockPressable } = require('react-native');
  return {
    IconButton: ({
      accessibilityLabel,
      onPress,
    }: React.ComponentProps<typeof Pressable>) => (
      <MockPressable
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
      />
    ),
  };
});
jest.mock('@/shared/services/engagementRepository', () => ({
  useEngagementStore: (select: (state: unknown) => unknown) =>
    select({ saved: [], toggleSavePost: mockToggleSave }),
}));
jest.mock('@/shared/services/contentLikeCoordinator', () => ({
  contentLikeTarget: () => null,
  useContentLikes: () => undefined,
}));
jest.mock('@/shared/store/commentsSheetStore', () => ({
  useCommentsSheetStore: (select: (state: unknown) => unknown) =>
    select({ openComments: mockOpenComments }),
}));
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({}),
}));
jest.mock('./FlashMediaCarousel', () => {
  const { View } = require('react-native');
  return { FlashMediaCarousel: () => <View testID="mock-post-media" /> };
});
jest.mock('./FlashShareSheet', () => ({ FlashShareSheet: () => null }));
jest.mock('./ReactionPicker', () => ({
  ReactionPicker: () => null,
  REACTION_META: [],
}));
jest.mock('./FlashPostLikersSheet', () => {
  const { View } = require('react-native');
  return { FlashPostLikersSheet: () => <View testID="mock-post-likers" /> };
});

const post: FlashPost = {
  id: 'flash-post',
  author: {
    id: 'user',
    name: 'Maya Sharma',
    handle: 'maya.sharma',
    avatarUrl: '',
  },
  createdAt: '2026-12-04T00:00:00.000Z',
  timeLabel: '12m',
  locationName: 'Chennai',
  visibility: 'public',
  text: 'A new trail',
  media: [
    { id: 'photo', type: 'image', url: 'https://example.test/photo.jpg' },
  ],
  reactionCounts: { like: 8 },
  commentCount: 3,
  shareCount: 0,
  feedTabs: ['forYou'],
  source: 'api',
};

test('keeps post media before its caption and opens comments and saves from the feed', () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<FlashPostCard post={post} presentation="feed" />);
  });
  const nodes = tree.root.findAll(
    node =>
      node.props.testID === 'mock-post-media' ||
      (node.type === Text &&
        Array.isArray(node.props.children) &&
        node.props.children.includes(post.text)),
  );
  expect(nodes[0]?.props.testID).toBe('mock-post-media');
  expect(nodes.at(-1)?.props.children).toContain(post.text);
  expect(
    tree.root.findAllByProps({ children: 'Chennai · 12m' }).length,
  ).toBeGreaterThan(0);
  expect(
    tree.root.findAllByProps({ accessibilityLabel: 'Liked by, 8 likes' }),
  ).toHaveLength(0);

  const comments = tree.root.findAllByProps({
    accessibilityLabel: 'View all 3 comments',
  })[0];
  Renderer.act(() => comments?.props.onPress());
  expect(mockOpenComments).toHaveBeenCalledWith(
    expect.objectContaining({
      contentId: 'flash-post',
      commentCount: 3,
    }),
  );

  Renderer.act(() =>
    tree.root
      .findAllByProps({ accessibilityLabel: 'Save post' })[0]
      ?.props.onPress(),
  );
  expect(mockToggleSave).toHaveBeenCalledWith('flash-post', post);
  Renderer.act(() => tree.unmount());
});

test('lets the author open the actual liker list from the feed count', () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(
      <FlashPostCard post={{ ...post, isOwn: true }} presentation="feed" />,
    );
  });
  Renderer.act(() =>
    tree.root
      .findAllByProps({ accessibilityLabel: 'Liked by, 8 likes' })[0]
      ?.props.onPress(),
  );
  expect(
    tree.root.findAllByProps({ testID: 'mock-post-likers' }).length,
  ).toBeGreaterThan(0);
  Renderer.act(() => tree.unmount());
});
