import React from 'react';
import { Image, Modal, Pressable, StyleSheet, Text } from 'react-native';
import Renderer from 'react-test-renderer';
import { PostEndDivider } from './PostEndDivider';
import { CaptionPreview } from '@/shared/components/CaptionPreview';
import { IconButton } from '@/shared/components/IconButton';
import { FlashPostCard } from './FlashPostCard';
import { FlashMediaCarousel } from './FlashMediaCarousel';
import { LikesAndViewsSheet } from '@/shared/components/engagement/LikesAndViewsSheet';
import type { FlashPost } from '@/shared/data/flash/types';

const mockOpenComments = jest.fn();
const mockToggleSave = jest.fn();
const mockNavigate = jest.fn();

jest.mock('@/shared/components/PinchZoomMedia', () => ({
  PinchZoomMedia: ({ children, overlay }: any) => <>{children}{overlay}</>,
}));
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
  getCommentsPreviewFrame: jest.requireActual('@/shared/store/commentsSheetStore').getCommentsPreviewFrame,
  useCommentsSheetStore: (select: (state: unknown) => unknown) =>
    select({ openComments: mockOpenComments }),
}));
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({}),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
  SafeAreaView: require('react-native').View,
  SafeAreaProvider: require('react-native').View,
}));
jest.mock('react-native-teleport', () => ({ Portal: ({ children }: React.PropsWithChildren) => children }));
jest.mock('react-native-reanimated', () => ({
  ...require('@/test/componentMocks').reanimatedModule,
  runOnJS: (fn: () => void) => fn,
  withTiming: (
    value: number,
    _config: unknown,
    complete?: (finished: boolean) => void,
  ) => {
    complete?.(true);
    return value;
  },
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: require('react-native').View,
  GestureDetector: ({ children, gesture }: any) =>
    require('react').createElement('photo-gesture', { gesture }, children),
  Gesture: {
    Pan: () => {
      const gesture = {
        update: (_event: unknown) => {},
        end: (_event: unknown, _success: boolean) => {},
        finalize: () => {},
        activeOffsetY() {
          return this;
        },
        failOffsetX() {
          return this;
        },
        onUpdate(fn: (event: unknown) => void) {
          this.update = fn;
          return this;
        },
        onEnd(fn: (event: unknown, success: boolean) => void) {
          this.end = fn;
          return this;
        },
        onFinalize(fn: () => void) {
          this.finalize = fn;
          return this;
        },
      };
      return gesture;
    },
  },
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
jest.mock('@/shared/components/engagement/LikesAndViewsSheet', () => {
  const { View } = require('react-native');
  return {
    LikesAndViewsSheet: () => <View testID="mock-post-like-totals" />,
  };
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

test('retains the standalone media surface across likes-sheet opening and dismissal', () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<FlashPostCard post={post} playbackActive />); });
  const carousel = tree.root.findByType(FlashMediaCarousel);
  Renderer.act(() => tree.root.findAllByProps({ accessibilityLabel: 'View likes and views, 8 likes' })[0].props.onPress());
  expect(carousel.props).toMatchObject({ preparationEnabled: true, playbackActive: false });
  Renderer.act(() => tree.root.findByType(LikesAndViewsSheet).props.onClose());
  expect(tree.root.findByType(FlashMediaCarousel)).toBe(carousel);
  expect(carousel.props).toMatchObject({ preparationEnabled: true, playbackActive: true });
  Renderer.act(() => tree.unmount());
});

test.each([
  [
    'image',
    'personal',
    'Profile',
    { profileType: 'personal', profileId: 'publisher', flashOrigin: 'flash' },
  ],
  ['video', 'business', 'BusinessProfile', { providerId: 'publisher', flashOrigin: 'flash' }],
] as const)(
  'opens the %s caption author profile for a %s publisher',
  (type, publisherProfileType, screen, params) => {
    let tree!: Renderer.ReactTestRenderer;
    Renderer.act(() => {
      tree = Renderer.create(
        <FlashPostCard
          presentation="feed"
          post={{
            ...post,
            publisherProfileType,
            publisherProfileId: 'publisher',
            media: [{ ...post.media[0], type }],
          }}
        />,
      );
    });
    const link = tree.root
      .findByType(CaptionPreview)
      .findAllByProps({ accessibilityRole: 'link' })[0];
    Renderer.act(() => link.props.onPress());
    expect(mockNavigate).toHaveBeenLastCalledWith(screen, params);
    Renderer.act(() => tree.unmount());
  },
);

test('keeps the photo open after short or cancelled drags and restores feed playback after a flick', () => {
  let tree!: Renderer.ReactTestRenderer;
  const onOverlayChange = jest.fn();
  Renderer.act(() => {
    tree = Renderer.create(
      <FlashPostCard
        post={post}
        playbackActive
        onOverlayChange={onOverlayChange}
      />,
    );
  });
  const carousel = () => tree.root.findByType(FlashMediaCarousel);
  expect(carousel().props.playbackActive).toBe(true);
  Renderer.act(() => carousel().props.onPhotoPress('photo'));

  const modal = tree.root.findByType(Modal);
  expect(modal.props.presentationStyle).toBe('overFullScreen');
  const photo = modal.findByType(Image);
  expect(photo.props.source.uri).toBe('https://example.test/photo.jpg');
  expect(photo.props.resizeMode).toBe('contain');
  expect(carousel().props.playbackActive).toBe(false);
  expect(onOverlayChange).toHaveBeenLastCalledWith(post.id, true);

  const { gesture } = modal.findByType('photo-gesture' as any).props;
  const drag = (translationY: number, velocityY: number, completed = true) =>
    Renderer.act(() => {
      const event = { translationY, velocityY };
      gesture.update(event);
      gesture.end(event, completed);
      gesture.finalize();
    });
  drag(40, 0);
  drag(110, 0, false);
  expect(tree.root.findByType(Modal)).toBe(modal);

  drag(36, 900);
  expect(tree.root.findAllByType(Modal)).toHaveLength(0);
  expect(carousel().props.playbackActive).toBe(true);
  expect(onOverlayChange).toHaveBeenLastCalledWith(post.id, false);
  Renderer.act(() => tree.unmount());
});

test('retries the original full-size photo URL and closes through the modal back handler', () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<FlashPostCard post={post} />);
  });
  const carousel = tree.root.findByType(FlashMediaCarousel);
  Renderer.act(() => carousel.props.onPhotoPress('photo'));
  const modal = tree.root.findByType(Modal);
  Renderer.act(() => modal.findByType(Image).props.onError());
  const retry = modal.findAll(node => node.props.accessibilityLabel === 'Retry photo' && node.props.onPress)[0];
  Renderer.act(() => retry!.props.onPress());
  expect(modal.findByType(Image).props.source).toEqual({ uri: 'https://example.test/photo.jpg', cache: 'reload' });
  Renderer.act(() => modal.props.onRequestClose());
  expect(tree.root.findAllByType(Modal)).toHaveLength(0);
  Renderer.act(() => tree.unmount());
});

test('keeps post media before its caption and opens comments and saves from the feed', () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<FlashPostCard post={post} presentation="feed" />);
  });
  expect(tree.root.findAllByType(PostEndDivider)).toHaveLength(0);
  const nodes = tree.root.findAll(
    node =>
      node.props.testID === 'mock-post-media' || node.type === CaptionPreview,
  );
  expect(nodes[0]?.props.testID).toBe('mock-post-media');
  expect(nodes.at(-1)?.props.text).toBe(post.text);
  expect(nodes.at(-1)?.props.leadingText).toBe(post.author.handle);
  expect(
    tree.root.findAllByProps({ children: 'Chennai' }).length,
  ).toBeGreaterThan(0);
  expect(
    tree.root.findAllByProps({ children: '12 minutes ago' }).length,
  ).toBeGreaterThan(0);

  const comments = tree.root.findAllByProps({
    accessibilityLabel: 'View all 3 comments',
  })[0];
  Renderer.act(() => comments?.props.onPress());
  expect(mockOpenComments).toHaveBeenCalledWith(
    expect.objectContaining({
      contentId: 'flash-post',
      commentCount: 3,
      postDetails: undefined,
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

test.each([
  [true, 'mock-post-like-totals'],
  [false, 'mock-post-like-totals'],
])(
  'opens likes and views from the Flash feed count with isOwn=%s',
  (isOwn, expectedSheet) => {
    let tree!: Renderer.ReactTestRenderer;
    Renderer.act(() => {
      tree = Renderer.create(
        <FlashPostCard post={{ ...post, isOwn }} presentation="feed" />,
      );
    });
    Renderer.act(() =>
      tree.root
        .findAllByProps({
          accessibilityLabel: 'View likes and views, 8 likes',
        })[0]
        .props.onPress(),
    );
    expect(
      tree.root.findAllByProps({ testID: expectedSheet }).length,
    ).toBeGreaterThan(0);
    Renderer.act(() => tree.unmount());
  },
);

test.each(['feed', 'detail'] as const)(
  'aligns compact Flash %s counts and keeps the full count available to accessibility',
  presentation => {
    const commentCount = 2_310_456;
    let tree!: Renderer.ReactTestRenderer;
    Renderer.act(() => {
      tree = Renderer.create(
        <FlashPostCard
          post={{ ...post, reactionCounts: { like: 12_345 }, commentCount }}
          presentation={presentation}
        />,
      );
    });
    const likesCount = tree.root.findAllByType(Text).find(node => node.props.children === '12.3K');
    const comment = tree.root.findAllByType(IconButton).find(node => node.props.name === 'comment');
    expect(likesCount?.props.numberOfLines).toBe(1);
    expect(comment?.props.count).toBe('2.3M');
    expect(StyleSheet.flatten(likesCount?.props.style)).toMatchObject(comment?.props.countStyle);
    expect(comment?.props.accessibilityLabel).toBe('Comment, 2310456 comments');
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'View likes and views, 12345 likes' }).length,
    ).toBeGreaterThan(0);
    if (presentation === 'feed') {
      const footer = tree.root.findAllByProps({ accessibilityLabel: 'View all 2310456 comments' })[0];
      expect(footer.findByType(Text).props.children).toBe('View all 2.3M comments');
    }
    Renderer.act(() => comment?.props.onPress());
    expect(mockOpenComments).toHaveBeenLastCalledWith(expect.objectContaining({ commentCount }));
    Renderer.act(() => tree.unmount());
  },
);

test.each(['feed', 'detail'] as const)(
  'opens the %s caption details with full text even when comments are disabled',
  presentation => {
    const caption = 'A long caption from a local author. '.repeat(15).trim();
    let tree!: Renderer.ReactTestRenderer;
    Renderer.act(() => {
      tree = Renderer.create(
        <FlashPostCard
          post={{ ...post, text: caption, commentsEnabled: false }}
          presentation={presentation}
          commentsHostKey={
            presentation === 'detail' ? 'standalone-flash' : undefined
          }
        />,
      );
    });
    const preview = tree.root.findByType(CaptionPreview);
    expect(preview.props.text).toBe(caption);
    Renderer.act(() => preview.props.onMore());
    expect(mockOpenComments).toHaveBeenLastCalledWith({
      sourceType: 'flashPost',
      analytics: { surface: 'flash', content_type: 'post' },
      contentId: post.id,
      commentCount: post.commentCount,
      commentsEnabled: false,
      serverBacked: true,
      hostKey: presentation === 'detail' ? 'standalone-flash' : undefined,
      postDetails: {
        authorName: post.author.name,
        authorAvatarUrl: post.author.avatarUrl,
        caption,
        timeLabel: post.timeLabel,
        locationName: post.locationName,
      },
    });
    Renderer.act(() => tree.unmount());
  },
);
