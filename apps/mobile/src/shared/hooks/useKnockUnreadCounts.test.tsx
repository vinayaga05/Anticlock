import React from 'react';
import Renderer from 'react-test-renderer';
import { useKnockUnreadCounts } from './useKnockUnreadCounts';

const mockInvalidate = jest.fn();
const mockQueryClient = { invalidateQueries: mockInvalidate };
let mockReady = true;
let mockGroupUnread = 0;
let mockSocialUnread = 0;
const mockListeners = new Map<string, (event: any) => void>();
const mockClient = { userID: 'owner', user: { total_unread_count: 3 }, on: (type: string, listener: (event: any) => void) => { mockListeners.set(type, listener); return { unsubscribe: jest.fn() }; } };
const mockGetUnreadCount = jest.fn();
Object.assign(mockClient, { getUnreadCount: mockGetUnreadCount });
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'owner' } }) }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockQueryClient }));
jest.mock('@/shared/api/notificationHooks', () => ({ useUnreadCount: () => ({ data: { unreadCount: 7, messageUnreadCount: 5, activityUnreadCount: 2 } }) }));
jest.mock('@/features/messages/groupInbox', () => ({ useGroupUnread: () => mockGroupUnread }));
jest.mock('@/features/messages/socialInbox', () => ({ useSocialInboxSummary: () => ({ data: { unreadCount: mockSocialUnread } }) }));
jest.mock('@/shared/providers/StreamChatProvider', () => ({ useStreamChat: () => ({ client: mockClient, isReady: mockReady }) }));
let unread: ReturnType<typeof useKnockUnreadCounts>;
let renderer: Renderer.ReactTestRenderer;
function Probe() { unread = useKnockUnreadCounts(); return null; }
beforeEach(() => { mockReady = true; mockGroupUnread = 0; mockSocialUnread = 0; mockListeners.clear(); jest.clearAllMocks(); mockGetUnreadCount.mockRejectedValue(new Error('Offline')); });
afterEach(() => Renderer.act(() => renderer?.unmount()));

it('shares the account-wide Stream unread count and does not double count persisted chat notifications', async () => {
  await Renderer.act(async () => { renderer = Renderer.create(<Probe />); });
  expect(unread).toEqual({ messages: 3, activity: 2, total: 5, notifications: 7 });
  Renderer.act(() => mockListeners.get('notification.message_new')!({ total_unread_count: 4 }));
  expect(unread.messages).toBe(4);
  Renderer.act(() => mockListeners.get('notification.mark_read')!({ total_unread_count: 2 }));
  expect(unread.messages).toBe(2);
  expect(unread.total).toBe(4);
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['notifications'] });
});

it('uses persisted message count until the chat server reconnects', async () => {
  mockReady = false;
  await Renderer.act(async () => { renderer = Renderer.create(<Probe />); });
  expect(unread.messages).toBe(5);
  expect(unread.total).toBe(7);
});

it('includes the group read cursor count independently of a direct read and the activity tab', async () => {
  mockGroupUnread = 6;
  await Renderer.act(async () => { renderer = Renderer.create(<Probe />); });
  expect(unread).toEqual({ messages: 9, activity: 2, total: 11, notifications: 7 });
  Renderer.act(() => mockListeners.get('notification.mark_read')!({ total_unread_count: 1 }));
  expect(unread.messages).toBe(7);
  mockGroupUnread = 4;
  Renderer.act(() => renderer.update(<Probe />));
  expect(unread).toEqual({ messages: 5, activity: 2, total: 7, notifications: 7 });
});

it('combines Social Inbox thread counts with direct and group messages', async () => {
  mockGroupUnread = 2;
  mockSocialUnread = 4;
  await Renderer.act(async () => { renderer = Renderer.create(<Probe />); });
  expect(unread).toEqual({ messages: 9, activity: 2, total: 11, notifications: 7 });
  mockSocialUnread = 1;
  Renderer.act(() => renderer.update(<Probe />));
  expect(unread.messages).toBe(6);
});

it('preserves an authoritative event count when a peer read lacks totals and the connection-time user count is stale', async () => {
  await Renderer.act(async () => { renderer = Renderer.create(<Probe />); });
  Renderer.act(() => mockListeners.get('notification.message_new')!({ total_unread_count: 4 }));
  await Renderer.act(async () => mockListeners.get('message.read')!({}));
  expect(unread.messages).toBe(4);
  expect(mockGetUnreadCount).toHaveBeenCalled();
});

it('does not let a delayed server refresh replace a newer event total', async () => {
  let resolve!: (value: any) => void;
  mockGetUnreadCount.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await Renderer.act(async () => { renderer = Renderer.create(<Probe />); });
  Renderer.act(() => mockListeners.get('notification.message_new')!({ total_unread_count: 8 }));
  await Renderer.act(async () => resolve({ total_unread_count: 3 }));
  expect(unread.messages).toBe(8);
});
