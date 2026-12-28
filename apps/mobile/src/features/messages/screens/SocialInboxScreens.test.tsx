import React from 'react';
import { FlatList, Text } from 'react-native';
import Renderer from 'react-test-renderer';
import type { SocialInboxDetail, SocialInboxPost, SocialInboxSummary } from '@anticlock/contracts/social-inbox';
import type { PublishingIdentity } from '@/shared/api/publishingHooks';
import { InboxScreen } from './InboxScreen';
import { SocialInboxScreen } from './SocialInboxScreen';
import { SocialInboxThreadScreen } from './SocialInboxThreadScreen';

let mockActive = false;
const mockAcknowledge = jest.fn();
const mockInfiniteQuery = jest.fn();
const mockRefetch = jest.fn();
const mockInvalidate = jest.fn();

const personal: PublishingIdentity = { id: 'staff', type: 'user', name: 'Staff', avatarUrl: null };
const marina: PublishingIdentity = { id: 'marina', type: 'provider', name: 'Marina Coffee', avatarUrl: null };
const shop: PublishingIdentity = { id: 'shop', type: 'provider', name: 'Book Shop', avatarUrl: null };
let mockProfile = marina;
const mockSetProfile = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: () => {},
  useNavigation: () => mockNavigation,
  useRoute: () => ({ name: 'Inbox' }),
}));
jest.mock('@/features/messages/components/KnockChatList', () => ({
  KnockChatList: ({ socialInboxEntry }: { socialInboxEntry?: React.ReactNode }) => socialInboxEntry,
}));
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({ active: mockProfile, identities: [personal, marina, shop], setActive: mockSetProfile }),
}));

const mockSummary: SocialInboxSummary = {
  unreadCount: 1,
  businesses: [
    {
      id: 'marina',
      name: 'Marina Coffee',
      unreadCount: 1,
      accounts: [
        {
          id: 'marina-page',
          provider: 'facebook',
          name: 'Coffee Page',
          syncStatus: 'delayed',
          lastSyncedAt: '2026-12-26T07:00:00Z',
        },
      ],
    },
    {
      id: 'shop',
      name: 'Book Shop',
      unreadCount: 0,
      accounts: [
        {
          id: 'bookshop',
          provider: 'youtube',
          name: 'Books Channel',
          syncStatus: 'ready',
          lastSyncedAt: '2026-12-26T07:30:00Z',
        },
      ],
    },
  ],
};
let mockDetail: SocialInboxDetail;
jest.mock('@tanstack/react-query', () => ({
  useInfiniteQuery: (options: unknown) => ({ isRefetching: false, ...mockInfiniteQuery(options) }),
  useMutation: () => ({ mutate: mockAcknowledge }),
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));
jest.mock('../socialInbox', () => ({
  useSocialInboxSummary: () => ({ data: mockSummary, refetch: mockRefetch }),
  useSocialInboxScreenRefresh: () => mockActive,
  socialInboxRetry: () => false,
  socialInboxLostAccess: (error: { status?: number } | null) => error?.status === 403,
  socialPlatformName: { facebook: 'Facebook', youtube: 'YouTube', instagram: 'Instagram' },
  socialPostLink: () => null,
  socialInboxKeys: {
    summary: (user: string) => ['social-inbox', user, 'summary'],
    posts: (user: string, businessId: string) => ['social-inbox', user, businessId, 'posts'],
    threads: (user: string, businessId: string) => ['social-inbox', user, businessId, 'threads'],
    thread: (user: string, businessId: string, threadId: string) => [
      'social-inbox',
      user,
      businessId,
      'thread',
      threadId,
    ],
  },
}));
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'staff' } }) }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('react-native-video', () => ({ __esModule: true, default: 'Video' }));
jest.mock('./SocialInboxReplySheet', () => ({
  SocialInboxReplySheet: () => null,
}));
jest.mock('@/shared/components/Button', () => {
  const { Text: Label } = require('react-native');
  return { Button: ({ title }: { title: string }) => <Label>{title}</Label> };
});
jest.mock('@/shared/components/EmptyState', () => {
  const { Text: Label } = require('react-native');
  return {
    EmptyState: ({ title, actionLabel, onAction }: { title: string; actionLabel?: string; onAction?: () => void }) =>
      <><Label>{title}</Label>{actionLabel ? <Label onPress={onAction}>{actionLabel}</Label> : null}</>,
  };
});

const date = '2026-12-26T07:00:00Z';
function detailFixture(): SocialInboxDetail {
  return {
    id: 'first-thread',
    accountId: 'marina-page',
    accountName: 'Coffee Page',
    provider: 'facebook',
    postTitle: 'Fresh roast',
    postPreview: 'The December roast has arrived.',
    postUrl: null,
    authorName: 'External author',
    text: 'When is the next batch?',
    createdAt: date,
    updatedAt: date,
    unread: true,
    replyCount: 1,
    readCursor: '5',
    rootCommentId: 'comment-root',
    repliesNext: 'previous-reply',
    replies: [
      {
        id: 'last-reply',
        parentId: 'comment-root',
        authorName: 'Reply author',
        text: 'I wondered too.',
        createdAt: date,
        updatedAt: date,
      },
    ],
  };
}

const mockNavigation = { navigate: jest.fn(), canGoBack: () => false };
let tree: Renderer.ReactTestRenderer;
const printed = () =>
  tree.root
    .findAllByType(Text)
    .flatMap(node => node.props.children)
    .join(' ');
beforeEach(() => {
  mockActive = false;
  mockProfile = marina;
  mockDetail = detailFixture();
  mockInfiniteQuery.mockReset();
  jest.clearAllMocks();
});
afterEach(() => Renderer.act(() => tree?.unmount()));

const postFixture: SocialInboxPost = {
  id: 'marina-post',
  provider: 'facebook',
  accountId: 'marina-page',
  accountName: 'Coffee Page',
  postTitle: 'Fresh roast',
  postPreview: 'The December roast has arrived.',
  postUrl: null,
  publishedAt: date,
  unreadCount: 0,
  threadCount: 0,
  assignedBusinessId: 'marina',
  assignedBusinessName: 'Marina Coffee',
  canAssign: false,
};

test('shows the Social Inbox badge only for the selected business', () => {
  mockProfile = personal;
  Renderer.act(() => { tree = Renderer.create(<InboxScreen />); });
  expect(printed()).not.toContain('Social Inbox');

  mockProfile = shop;
  Renderer.act(() => tree.update(<InboxScreen />));
  expect(printed()).toContain('Social Inbox');
  expect(printed()).not.toContain('1 unread');

  mockProfile = marina;
  Renderer.act(() => tree.update(<InboxScreen />));
  const entry = tree.root.findAll(node => node.props.accessibilityLabel === 'Social Inbox, 1 unread')[0];
  Renderer.act(() => entry.props.onPress());
  expect(mockNavigation.navigate).toHaveBeenCalledWith('SocialInbox', { businessId: 'marina' });
});

test('lists posts with no comments, filters by platform, and opens only the selected post comments', () => {
  mockInfiniteQuery.mockImplementation(({ queryKey, enabled }) => {
    if (!enabled) return {};
    const filters = queryKey.at(-1);
    const items = queryKey.includes('posts')
      ? [postFixture]
      : filters.postId === postFixture.id ? [mockDetail] : [];
    return { isFetchedAfterMount: true, data: { pages: [{ items, next: null }] } };
  });
  const props = { navigation: mockNavigation as never, route: { params: undefined } as never };
  Renderer.act(() => {
    tree = Renderer.create(<SocialInboxScreen {...props} />);
  });
  expect(printed()).toContain('0 comments');
  expect(printed()).toContain('Sync delayed');
  expect(printed()).not.toContain('External author');
  const facebook = tree.root.findAll(node => node.props.label === 'Facebook')[0];
  Renderer.act(() => facebook.props.onPress());
  expect(mockInfiniteQuery.mock.calls.some(([options]) =>
    options.queryKey.includes('posts') && options.queryKey.at(-1).provider === 'facebook',
  )).toBe(true);
  const post = tree.root.findAll(node => node.props.accessibilityLabel === 'Facebook. Fresh roast. Coffee Page. 0 comments')[0];
  Renderer.act(() => post.props.onPress());
  expect(printed()).toContain('External author');
  expect(mockInfiniteQuery.mock.lastCall?.[0].queryKey.at(-1).postId).toBe('marina-post');
  const comment = tree.root.findAll(
    node => node.props.accessibilityLabel?.startsWith('Unread. Facebook comment'),
  )[0];
  Renderer.act(() => comment.props.onPress());
  expect(mockNavigation.navigate).toHaveBeenCalledWith('SocialInboxThread', {
    businessId: 'marina',
    threadId: 'first-thread',
  });
  mockProfile = shop;
  Renderer.act(() => tree.update(<SocialInboxScreen {...props} />));
  expect(mockInfiniteQuery.mock.lastCall?.[0].queryKey).toContain('shop');
  expect(printed()).not.toContain('External author');
});

test('groups a video once and keeps each platform’s comment query separate', () => {
  const first = { ...postFixture, contentId: 'shared-video', media: { kind: 'video' as const } };
  const instagram = {
    ...first,
    id: 'instagram-post',
    provider: 'instagram' as const,
    accountName: 'Coffee Instagram',
    threadCount: 3,
    unreadCount: 2,
  };
  mockInfiniteQuery.mockImplementation(({ queryKey, enabled }) => {
    if (!enabled) return {};
    const items = queryKey.includes('posts') ? [first, instagram] : [];
    return { isFetchedAfterMount: true, data: { pages: [{ items, next: null }] } };
  });
  Renderer.act(() => {
    tree = Renderer.create(<SocialInboxScreen navigation={mockNavigation as never} route={{ params: undefined } as never} />);
  });
  expect(tree.root.findByType(FlatList).props.data).toHaveLength(1);
  expect(printed()).toContain('3 comments');
  expect(printed()).toContain('2 unread');
  const pickInstagram = tree.root.findAll(node => node.props.accessibilityLabel ===
    'Instagram. Fresh roast. Coffee Instagram. 3 comments. 2 unread')[0];
  Renderer.act(() => pickInstagram.props.onPress());
  expect(printed()).toContain('Instagram comments');
  expect(mockInfiniteQuery.mock.lastCall?.[0].queryKey.at(-1).postId).toBe('instagram-post');
  const pickFacebook = tree.root.findAll(node => node.props.accessibilityLabel ===
    'Facebook. Fresh roast. Coffee Page. 0 comments')[0];
  Renderer.act(() => pickFacebook.props.onPress());
  expect(printed()).toContain('Facebook comments');
  expect(mockInfiniteQuery.mock.lastCall?.[0].queryKey.at(-1).postId).toBe('marina-post');
});

test('requests a business profile switch before showing a deep-linked thread', () => {
  mockProfile = personal;
  mockActive = true;
  mockDetail = { ...mockDetail, canReply: false };
  mockInfiniteQuery.mockReturnValue({ isFetchedAfterMount: true, data: { pages: [mockDetail] } });
  const props = {
    route: { params: { businessId: 'marina', threadId: 'first-thread' } } as never,
    navigation: mockNavigation as never,
  };
  Renderer.act(() => {
    tree = Renderer.create(<SocialInboxThreadScreen {...props} />);
  });
  expect(printed()).toContain('Switch to Marina Coffee');
  expect(mockInfiniteQuery.mock.lastCall?.[0].enabled).toBe(false);
  expect(printed()).not.toContain('When is the next batch?');
  expect(mockAcknowledge).not.toHaveBeenCalled();
  const switchProfile = tree.root.findAllByType(Text).find(node => node.props.children === 'Switch to Marina Coffee');
  Renderer.act(() => switchProfile?.props.onPress());
  expect(mockSetProfile).toHaveBeenCalledWith(marina);

  mockProfile = marina;
  Renderer.act(() => tree.update(<SocialInboxThreadScreen {...props} />));
  expect(printed()).toContain('When is the next batch?');
  expect(tree.root.findAllByType(Text).some(node => String(node.props.children).startsWith('Reply on '))).toBe(false);
  expect(mockAcknowledge).toHaveBeenCalledWith({ cursor: '5' });
});

test('only acknowledges the visible cursor, and withdraws cached comment content when access is lost', () => {
  const props = {
    route: { params: { businessId: 'marina', threadId: 'first-thread' } } as never,
    navigation: mockNavigation as never,
  };
  mockInfiniteQuery.mockImplementation(() => ({
    isFetchedAfterMount: true,
    data: { pages: [mockDetail] },
    hasNextPage: true,
  }));
  Renderer.act(() => {
    tree = Renderer.create(<SocialInboxThreadScreen {...props} />);
  });
  expect(printed()).toContain('I wondered too.');
  expect(tree.root.findByType(FlatList).props.data).toHaveLength(1);
  expect(mockAcknowledge).not.toHaveBeenCalled();
  mockActive = true;
  Renderer.act(() => tree.update(<SocialInboxThreadScreen {...props} />));
  expect(mockAcknowledge).toHaveBeenLastCalledWith({ cursor: '5' });
  Renderer.act(() => tree.update(<SocialInboxThreadScreen {...props} />));
  expect(mockAcknowledge).toHaveBeenCalledTimes(1);
  mockDetail = { ...mockDetail, readCursor: '6' };
  Renderer.act(() => tree.update(<SocialInboxThreadScreen {...props} />));
  expect(mockAcknowledge).toHaveBeenLastCalledWith({ cursor: '6' });
  mockInfiniteQuery.mockReturnValue({
    isFetchedAfterMount: true,
    data: { pages: [mockDetail] },
    isError: true,
    error: { status: 403 },
  });
  Renderer.act(() => tree.update(<SocialInboxThreadScreen {...props} />));
  expect(printed()).toContain('Thread unavailable');
  expect(printed()).not.toContain('When is the next batch?');
});
