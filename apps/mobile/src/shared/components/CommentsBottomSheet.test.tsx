import React from 'react';
import { Dimensions, Text, TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { CommentsBottomSheetHost } from '@/shared/navigation/CommentsBottomSheetHost';
import {
  getClipDetailsSheetTop,
  useCommentsSheetStore,
} from '@/shared/store/commentsSheetStore';

let mockActiveProfile: any = null;
let mockIdentities: any[] = [];
let mockComments: any[] = [];
const mockSync = jest.fn();
const mockCount = jest.fn();
const mockFrame = jest.fn();
const mockSpring = jest.fn((value: number, _config: unknown) => value);
jest.mock('react-native-teleport', () => ({ PortalHost: () => null }));
let mounted: Renderer.ReactTestRenderer | undefined;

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
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('@/shared/components/GlassSurface', () => ({
  GlassBackdrop: () => null,
}));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({
  ProfileAvatar: () => null,
}));
jest.mock('@/shared/data/flash', () => ({
  CURRENT_USER: { avatarUrl: 'avatar' },
}));
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({ active: mockActiveProfile, identities: mockIdentities }),
}));
jest.mock('@/shared/publishing/publisherSelection', () => ({
  identityProfileType: (profile: any) => profile.type === 'provider' ? 'business' : 'personal',
}));
jest.mock('@/shared/services/engagementRepository', () => {
  const state = {
    get comments() { return mockComments; },
    syncApiComments: (...args: unknown[]) => mockSync(...args),
    setKnownCommentCount: (...args: unknown[]) => mockCount(...args),
  };
  return {
    useEngagementStore: (select: (value: typeof state) => unknown) =>
      select(state),
  };
});

jest.mock('react-native-reanimated', () => ({
  ...require('@/test/componentMocks').reanimatedModule,
  useSharedValue: (value: number) => require('react').useRef({ value }).current,
  useAnimatedKeyboard: () => ({ height: { value: 0 } }),
  useAnimatedReaction: (read: () => number, write: (value: number) => void) => {
    mockFrame.mockImplementation(() => write(read()));
  },
  runOnJS: (fn: unknown) => fn,
  withTiming: (
    value: number,
    _: unknown,
    finish: (success: boolean) => void,
  ) => {
    finish?.(true);
    return value;
  },
  withSpring: (value: number, config: unknown) => mockSpring(value, config),
}));
jest.mock('react-native-gesture-handler', () => {
  const React = require('react');
  const gesture = {
    onBegin: () => gesture,
    onUpdate: () => gesture,
    onEnd: () => gesture,
    simultaneousWithExternalGesture: () => gesture,
  };
  return {
    Gesture: { Native: () => gesture, Pan: () => gesture, Tap: () => gesture },
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
    FlatList: ({
      ListHeaderComponent,
      ListEmptyComponent,
      data = [],
      renderItem,
    }: any) => (
      <>
        {ListHeaderComponent}
        {data.length ? data.map((item: any, index: number) => <React.Fragment key={item.id}>{renderItem({ item, index })}</React.Fragment>) : ListEmptyComponent}
      </>
    ),
  };
});

const details = {
  authorName: 'Asha',
  authorAvatarUrl: 'https://example.test/asha.jpg',
  caption: 'Full caption text with #Knock and its closing sentence.',
  locationName: 'Chennai',
  timeLabel: '2h',
  hashtags: ['knock', '#friends'],
};

function open(
  payload: Parameters<
    ReturnType<typeof useCommentsSheetStore.getState>['openComments']
  >[0],
  element: React.ReactElement = <CommentsBottomSheetHost />,
) {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    useCommentsSheetStore.getState().openComments(payload);
    tree = Renderer.create(element);
    mounted = tree;
  });
  Renderer.act(() => {
    jest.advanceTimersByTime(40);
  });
  return tree;
}

function findText(tree: Renderer.ReactTestRenderer, text: string) {
  return tree.root
    .findAllByType(Text)
    .find(node => node.props.children === text);
}

beforeEach(() => {
  mockActiveProfile = null;
  mockIdentities = [];
  mockComments = [];
  jest.useFakeTimers();
});

afterEach(() => {
  Renderer.act(() => {
    mounted?.unmount();
    mounted = undefined;
    useCommentsSheetStore.getState().completeClose();
  });
  jest.useRealTimers();
  jest.clearAllMocks();
});

test('shows the full Clip caption alongside comments and drives the preview from its snap', () => {
  const progress = { value: 0 } as NonNullable<
    ReturnType<typeof useCommentsSheetStore.getState>['clipPreviewProgress']
  >;
  const tree = open({
    sourceType: 'clip',
    contentId: 'clip-1',
    commentCount: 1,
    postDetails: details,
    clipPreviewProgress: progress,
  });

  expect(findText(tree, 'Post details')).toBeDefined();
  expect(findText(tree, details.authorName)).toBeDefined();
  expect(findText(tree, details.caption)).toBeDefined();
  expect(findText(tree, 'Chennai · 2h')).toBeDefined();
  expect(findText(tree, '#friends')).toBeDefined();
  expect(findText(tree, 'Comments')).toBeDefined();
  expect(tree.root.findByType(TextInput).props.placeholder).toBe(
    'Add a comment…',
  );
  expect(mockSpring).toHaveBeenCalledWith(
    getClipDetailsSheetTop(Dimensions.get('window').height, 0),
    expect.any(Object),
  );
  mockFrame();
  expect(progress.value).toBe(1);

  Renderer.act(() => {
    useCommentsSheetStore.getState().requestClose();
  });
  expect(progress.value).toBe(0);
  expect(useCommentsSheetStore.getState().open).toBe(false);
});

test('shows details without a composer when comments are turned off', () => {
  const tree = open({
    sourceType: 'flashPost',
    contentId: 'post-a',
    commentCount: 0,
    commentsEnabled: false,
    postDetails: details,
  });
  expect(findText(tree, details.caption)).toBeDefined();
  expect(
    findText(tree, 'Comments are turned off for this post.'),
  ).toBeDefined();
  expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
  expect(mockSync).not.toHaveBeenCalled();
});

test('keeps regular comments and uses the standalone host identity for API posts', () => {
  const viewer = { type: 'business', id: 'business-a' } as const;
  const tree = open(
    {
      sourceType: 'flashPost',
      contentId: 'shared-a',
      commentCount: 0,
      hostKey: 'detail-a',
      serverBacked: true,
    },
    <>
      <CommentsBottomSheetHost />
      <CommentsBottomSheetHost hostKey="detail-a" viewerProfile={viewer} />
    </>,
  );
  expect(findText(tree, 'Post details')).toBeUndefined();
  expect(tree.root.findAllByType(TextInput)).toHaveLength(1);
  expect(mockSync).toHaveBeenCalledTimes(1);
  expect(mockSync).toHaveBeenCalledWith('shared-a', viewer, true);
});


test('composer follows the selected profile avatar updates and uses initials when its photo is removed', () => {
  mockActiveProfile = { id: 'me', type: 'user', name: 'My Profile', avatarUrl: 'https://example.test/current.jpg' };
  mockIdentities = [mockActiveProfile];
  mockComments = [{ id: 'own-comment', postId: 'post-a', author: { id: 'me', name: 'Old name', avatarUrl: 'old', profileType: 'personal' }, text: 'My comment', createdAt: new Date().toISOString(), likeCount: 0 }];
  const tree = open({ sourceType: 'flashPost', contentId: 'post-a', commentCount: 0 });
  const avatar = () => tree.root.findAllByType(ProfileAvatar).find(node => node.props.testID === 'comment-composer-avatar')!;
  expect(avatar().props.uri).toBe('https://example.test/current.jpg');
  mockActiveProfile = { ...mockActiveProfile, avatarUrl: null };
  mockIdentities = [mockActiveProfile];
  Renderer.act(() => tree.update(<CommentsBottomSheetHost />));
  expect(avatar().props.uri).toBeNull();
  expect(avatar().props.name).toBe('My Profile');
  const author = tree.root.findAllByType(ProfileAvatar).find(node => node.props.testID !== 'comment-composer-avatar')!;
  expect(author.props.name).toBe('My Profile');
  expect(author.props.uri).toBe('');
});

test('quick reactions edit the multiline composer and reveal the send control only with content', () => {
  const tree = open({ sourceType: 'clip', contentId: 'clip-a', commentCount: 0 });
  const send = () => tree.root.findAll(node => node.props.accessibilityLabel === 'Send comment' && node.props.onPress);
  expect(send()).toHaveLength(0);
  const emoji = tree.root.findAll(node => node.props.accessibilityLabel === 'Add ❤️ to comment' && node.props.onPress)[0];
  Renderer.act(() => emoji.props.onPress());
  expect(tree.root.findByType(TextInput).props.value).toBe('❤️');
  expect(tree.root.findByType(TextInput).props.multiline).toBe(true);
  expect(send().length).toBeGreaterThan(0);
  Renderer.act(() => tree.root.findByType(TextInput).props.onChangeText('   '));
  expect(send()).toHaveLength(0);
});
