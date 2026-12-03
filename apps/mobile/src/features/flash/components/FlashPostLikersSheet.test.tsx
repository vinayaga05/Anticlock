import React from 'react';
import { FlatList, Modal, Platform } from 'react-native';
import Renderer from 'react-test-renderer';
import { FlashPostLikersSheet } from './FlashPostLikersSheet';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import { FlashActionRow } from './FlashActionRow';

const accountB = { id: 'account-b', displayName: 'Account B', handle: 'account_b', avatarUrl: 'https://example.com/b.jpg' };
const mockQuery = jest.fn();
const mockNext = jest.fn();

jest.mock('@tanstack/react-query', () => ({ useInfiniteQuery: (options: unknown) => mockQuery(options) }));
jest.mock('@/shared/api/contentEngagement', () => ({ fetchContentPostLikers: jest.fn() }));
jest.mock('@/shared/services/contentLikeCoordinator', () => ({ contentLikeTarget: (id: string) => ({ key: id }) }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('react-native-safe-area-context', () => require('@/test/componentMocks').safeAreaModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/IconButton', () => ({ IconButton: () => null }));
jest.mock('@/shared/components/ActionFeedback', () => ({ ActionFeedback: () => null }));
jest.mock('./ReactionPicker', () => ({ REACTION_META: [] }));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));

test('lists the liker and opens their personal profile after closing the sheet', () => {
  mockQuery.mockReturnValue({ data: { pages: [{ items: [accountB], nextCursor: 'next' }] }, hasNextPage: true, fetchNextPage: mockNext });
  const onClose = jest.fn();
  const navigation = { navigate: jest.fn() };
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<FlashPostLikersSheet postId="post-a" onClose={onClose}
      onProfile={id => navigateToProfile(navigation, { id, type: 'personal' })} />);
  });
  expect(mockQuery).toHaveBeenCalledWith(expect.objectContaining({ refetchOnMount: 'always' }));
  const list = tree.root.findByType(FlatList);
  expect(list.props.data).toEqual([accountB]);
  Renderer.act(() => list.props.onEndReached());
  expect(mockNext).toHaveBeenCalledWith({ cancelRefetch: false });
  const row = tree.root.findAllByProps({ accessibilityLabel: 'Open Account B profile' })[0]!;
  Renderer.act(() => row.props.onPress());
  if (Platform.OS === 'ios') {
    expect(navigation.navigate).not.toHaveBeenCalled();
    Renderer.act(() => tree.root.findByType(Modal).props.onDismiss());
  }
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(navigation.navigate).toHaveBeenCalledWith('Profile', { profileType: 'personal', profileId: accountB.id });
  Renderer.act(() => tree.unmount());
});

test('shows No likes yet when reopening with an empty server list', () => {
  mockQuery.mockReturnValue({ data: { pages: [{ items: [], nextCursor: null }] } });
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<FlashPostLikersSheet postId="post-a" onClose={jest.fn()} onProfile={jest.fn()} />); });
  expect(tree.root.findAllByProps({ children: 'No likes yet' }).length).toBeGreaterThan(0);
  Renderer.act(() => tree.unmount());
});

test('the owner can open the zero count independently of the heart', () => {
  const onLikesPress = jest.fn();
  const onLikePress = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<FlashActionRow likeCount={0} commentCount={0} shareCount={0}
      onLikePress={onLikePress} onLikesPress={onLikesPress} onLikeLongPress={jest.fn()}
      onComment={jest.fn()} onShare={jest.fn()} onSave={jest.fn()} />);
  });
  Renderer.act(() => tree.root.findAllByProps({ accessibilityLabel: 'Liked by, 0 likes' })[0]!.props.onPress());
  expect(onLikesPress).toHaveBeenCalledTimes(1);
  expect(onLikePress).not.toHaveBeenCalled();
  Renderer.act(() => tree.root.findAllByProps({ accessibilityLabel: 'Like' })[0]!.props.onPress());
  expect(onLikePress).toHaveBeenCalledTimes(1);
  Renderer.act(() => tree.unmount());
});
