import React from 'react';
import { Image, SectionList } from 'react-native';
import Renderer from 'react-test-renderer';
import { useNotifications, type Notification } from '@/shared/api/notificationHooks';
import { PressableScale } from '@/shared/components/PressableScale';
import { KnockNotificationsList } from './KnockNotificationsList';
import { notificationSections } from './notificationInboxModel';

const mockNavigate = jest.fn();
const mockMarkRead = jest.fn();
const mockMarkAllRead = jest.fn();
const mockDecide = jest.fn();
const mockRefetch = jest.fn();
const mockLoadOlder = jest.fn();
const mockSettings = jest.fn();
const mockCreateChannel = jest.fn();

jest.mock('@react-navigation/native', () => ({
  createNavigationContainerRef: jest.fn(),
  useNavigation: () => ({ navigate: mockNavigate, isFocused: () => true }),
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));
jest.mock('@/shared/services/auth/authService', () => ({ readStoredSession: () => ({ token: 'test' }) }));
jest.mock('@/shared/api/config', () => ({ isApiEnabled: true }));
jest.mock('@/shared/api/notificationHooks', () => ({
  useNotifications: jest.fn(),
  useMarkNotificationRead: () => ({ mutate: mockMarkRead }),
  useMarkAllNotificationsRead: () => ({ mutate: mockMarkAllRead }),
}));
jest.mock('@/shared/api/profileFollows', () => ({
  useFollowRequestAction: () => ({ mutateAsync: mockDecide }),
}));
jest.mock('@/shared/api/messagesClient', () => ({ createOrGetChannel: (...args: unknown[]) => mockCreateChannel(...args) }));
jest.mock('@/shared/services/notificationService', () => ({
  openNotificationSettings: () => mockSettings(),
}));

const now = new Date(2026, 11, 5, 14, 0, 0);
const fresh = (days: number) => new Date(2026, 11, 5 - days, 11, 30, 0).toISOString();
const recipient = { id: '954ac395-b276-4c70-badf-6d6d3aa83ac3', type: 'personal' } as const;
const actor = { id: 'cc356c8c-2f03-4efe-8e14-f8003629ba60', type: 'business' } as const;
const requestId = 'a03ac5b5-8bff-4284-8c39-653e91926c07';
const note = (id: string, days: number, overrides: Partial<Notification> = {}): Notification => ({
  id, mobileUserId: recipient.id, type: 'system', title: 'Update', body: 'Application updated',
  createdAt: fresh(days), readAt: null, ...overrides,
});

it('uses calendar sections and keeps cursor order without duplicates across pages', () => {
  const result = notificationSections([
    { notifications: [note('first', 0), note('second', 0), note('third', 5)] },
    { notifications: [note('third', 5), note('month', 18), note('older', 30)] },
  ], now);
  expect(result.map(({ title, data }) => [title, data.map(item => item.id)])).toEqual([
    ['Today', ['first', 'second']],
    ['Last 7 days', ['third']],
    ['Last 30 days', ['month']],
    ['Older', ['older']],
  ]);
});

let tree: Renderer.ReactTestRenderer;
function show(items: Notification[]) {
  (useNotifications as jest.Mock).mockReturnValue({
    data: { pages: [{ notifications: items, unreadCount: items.length }] },
    refetch: mockRefetch, hasNextPage: true, fetchNextPage: mockLoadOlder, isRefetching: false,
  });
  Renderer.act(() => { tree = Renderer.create(<KnockNotificationsList />); });
}
function press(label: string) {
  tree.root.findAllByType(PressableScale).find(button => button.props.accessibilityLabel?.startsWith(label))!.props.onPress();
}
afterEach(() => { Renderer.act(() => tree?.unmount()); jest.clearAllMocks(); });

it('routes the actor to their business profile and resolves only the named pending request', async () => {
  mockDecide.mockResolvedValue({});
  show([note('request', 0, {
    type: 'follow_request',
    title: 'Follow request',
    data: { followerProfile: actor, followedProfile: recipient },
    actor: { ...actor, displayName: 'Thara Studio', handle: 'tharastudio', avatarUrl: null, verified: false },
    followRequest: { status: 'pending', id: requestId, target: recipient },
  })]);
  Renderer.act(() => press('Open Thara Studio'));
  expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', { providerId: actor.id });
  expect(mockMarkRead).toHaveBeenCalledWith('request');
  await Renderer.act(async () => {
    press('Confirm follow request');
    press('Decline follow request');
  });
  expect(mockDecide).toHaveBeenCalledTimes(1);
  expect(mockDecide).toHaveBeenCalledWith({ action: 'accept', follower: actor, requestId });
});

it('does not acknowledge a chat as read from the inbox and exposes the real list controls', () => {
  mockSettings.mockResolvedValue(undefined);
  show([note('chat', 0, { type: 'new_message', title: 'New message', data: { channelId: 'channel-123' } })]);
  Renderer.act(() => press('Unread. New message'));
  expect(mockNavigate).toHaveBeenCalledWith('Thread', { conversationId: 'channel-123', channelId: 'channel-123' });
  expect(mockMarkRead).not.toHaveBeenCalled();
  Renderer.act(() => press('Mark all notifications as read'));
  expect(mockMarkAllRead).toHaveBeenCalledTimes(1);
  Renderer.act(() => press('Notification settings'));
  expect(mockSettings).toHaveBeenCalledTimes(1);
  Renderer.act(() => tree.root.findAllByType(PressableScale).find(button => button.props.testID === 'load-older-notifications')!.props.onPress());
  expect(mockLoadOlder).toHaveBeenCalledWith({ cancelRefetch: false });
  Renderer.act(() => tree.root.findByType(SectionList).props.onRefresh());
  expect(mockRefetch).toHaveBeenCalledTimes(2);
});

it('leaves an unavailable actor inaccessible and shows a real declined action for pending requests', async () => {
  mockDecide.mockResolvedValue({});
  show([
    note('blocked', 0, { type: 'new_follower', title: 'New follower', data: { followerProfile: actor }, actor: null }),
    note('request', 0, {
      type: 'follow_request', data: { followerProfile: actor, followedProfile: recipient },
      actor: { ...actor, displayName: 'Thara Studio', handle: 'tharastudio', avatarUrl: null, verified: false },
      followRequest: { status: 'pending', id: requestId, target: recipient },
    }),
  ]);
  Renderer.act(() => press('Unread. New follower'));
  expect(mockNavigate).not.toHaveBeenCalled();
  await Renderer.act(async () => press('Decline follow request'));
  expect(mockDecide).toHaveBeenCalledWith({ action: 'reject', follower: actor, requestId });
});

it('opens the existing Knock channel using the server-authorized recipient profile', async () => {
  const profile = { ...actor, displayName: 'Thara Studio', handle: null, avatarUrl: null, verified: false };
  mockCreateChannel.mockResolvedValue({ channelId: 'profile-channel', profile });
  show([note('new-follower', 0, {
    type: 'new_follower', actor: profile, messagingViewer: recipient,
    data: { followerProfile: actor, followedProfile: recipient },
  })]);
  await Renderer.act(async () => press('Message Thara Studio'));
  expect(mockCreateChannel).toHaveBeenCalledWith(actor, recipient);
  expect(mockNavigate).toHaveBeenCalledWith('Thread', { conversationId: 'profile-channel', channelId: 'profile-channel', profile });
});

it('opens the liked post and falls back if its authorized preview cannot load', () => {
  const preview = 'https://media.example.com/flash-cover.png';
  show([note('liked', 0, {
    type: 'content_post_like', actor: null, title: 'Flash post like',
    contentPreviewUrl: preview,
    data: { kind: 'content_post_like', format: 'flash', postId: requestId, viewerProfile: recipient },
  })]);
  const thumbnail = () => tree.root.findAllByType(Image).find(image => image.props.source?.uri === preview);
  expect(thumbnail()).toBeDefined();
  Renderer.act(() => thumbnail()!.props.onError());
  expect(thumbnail()).toBeUndefined();
  Renderer.act(() => press('Unread. Flash post like'));
  expect(mockNavigate).toHaveBeenCalledWith('SharedFlashPost', { postId: requestId, viewer: recipient });
});
