import React from 'react';
import Renderer from 'react-test-renderer';
import { Share } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { KnockShareSheet } from '@/features/messages/components/KnockShareSheet';
import type { FlashPost } from '@/shared/data/flash/types';
import { linking } from '@/shared/navigation/linking';
import { FlashShareSheet } from './FlashShareSheet';

const mockShareContent = jest.fn();
let mockPublisherIsPrivate: boolean | undefined;
const publicPost: FlashPost = {
  id: 'post',
  author: { id: 'author', name: 'Author', avatarUrl: '', profileType: 'personal' },
  source: 'api',
  visibility: 'public',
  createdAt: '',
  timeLabel: '',
  media: [],
  feedTabs: [],
  reactionCounts: {},
  commentCount: 0,
  shareCount: 0,
};
jest.mock('@/features/messages/components/KnockShareSheet', () => ({
  KnockShareSheet: () => null,
}));
jest.mock('@/shared/api/storyHooks', () => ({
  useContentProfileQuery: () => ({ data: { isPrivate: mockPublisherIsPrivate } }),
}));
jest.mock('@react-native-clipboard/clipboard', () => ({
  setString: jest.fn(),
}));
jest.mock('@/shared/services/engagementRepository', () => ({
  useEngagementStore: (select: any) =>
    select({ shareContent: mockShareContent }),
}));

it('opens the Knock picker for the exact post and retains separate external actions', async () => {
  mockPublisherIsPrivate = false;
  const onClose = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  const nativeShare = jest
    .spyOn(Share, 'share')
    .mockResolvedValue({ action: Share.sharedAction });
  try {
    Renderer.act(() => {
      tree = Renderer.create(
        <FlashShareSheet post={publicPost} onClose={onClose} />,
      );
    });
    const { props } = tree.root.findByType(KnockShareSheet);
    expect(props.item).toEqual({ kind: 'flash', id: 'post' });
    expect(props.shareLink).toBe('https://anticlock.online/flash/post');
    expect(props.onClose).toBe(onClose);
    expect(mockShareContent).not.toHaveBeenCalled();
    props.onShared();
    expect(mockShareContent).toHaveBeenCalledWith('post');
    props.onCopyLink();
    expect(Clipboard.setString).toHaveBeenCalledWith(
      'https://anticlock.online/flash/post',
    );
    await props.onShareExternally('Look at this');
    expect(nativeShare).toHaveBeenCalledWith({
      message: 'Look at this\nhttps://anticlock.online/flash/post',
    });
    expect(props.onRepost).toBeUndefined();
  } finally {
    Renderer.act(() => tree?.unmount());
    nativeShare.mockRestore();
  }
});

it.each([
  ['followers', false],
  ['public', true],
  ['public', undefined],
] as const)('limits %s Flash posts with publisher privacy %s to Knock delivery', (visibility, isPrivate) => {
  mockPublisherIsPrivate = isPrivate;
  let tree!: Renderer.ReactTestRenderer;
  try {
    Renderer.act(() => {
      tree = Renderer.create(<FlashShareSheet post={{ ...publicPost, visibility }} onClose={jest.fn()} />);
    });
    const { props } = tree.root.findByType(KnockShareSheet);
    expect(props.item).toEqual({ kind: 'flash', id: 'post' });
    expect(props.shareLink).toBeUndefined();
    expect(props.onCopyLink).toBeUndefined();
    expect(props.onRepost).toBeUndefined();
    expect(props.onShareExternally).toBeUndefined();
  } finally {
    Renderer.act(() => tree?.unmount());
  }
});

it('opens the exact Flash post from a public share URL containing only the post ID', () => {
  const route = linking.getStateFromPath?.('flash/post', linking.config)?.routes.at(-1);
  expect(route?.name).toBe('SharedFlashPost');
  expect(route?.params).toEqual({ postId: 'post' });
  expect(linking.getStateFromPath?.('flash', linking.config)?.routes.at(-1)?.name).toBe('Main');
});
