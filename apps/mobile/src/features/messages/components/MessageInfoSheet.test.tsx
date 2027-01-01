import React from 'react';
import { Text } from 'react-native';
import Renderer from 'react-test-renderer';
import type { Channel, LocalMessage, UserResponse } from 'stream-chat';
import { DirectMessageInfoSheet, getDirectMessageReceipts } from './MessageInfoSheet';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';

jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));
jest.mock('../groupChatClient', () => ({ groupChatClient: {} }));
jest.mock('./ChatDetailsSheet', () => ({ ChatDetailsSheet: ({ children }: React.PropsWithChildren) => children }));

const peer = {
  userId: 'account-2',
  profile: { id: 'business-1', type: 'business' as const, displayName: 'City Café', avatarUrl: 'https://example.test/cafe.png' },
};
const peerAccount: UserResponse = { id: peer.userId, name: 'Personal name', image: 'https://example.test/personal.png' };
const message = {
  id: 'message-1', user: { id: 'account-1' }, created_at: new Date('2026-12-01T10:00:00Z'), text: 'See you tomorrow',
} as LocalMessage;

function stream() {
  const listeners = new Map<string, () => void>();
  const readersForMessage = jest.fn<UserResponse[], []>().mockReturnValue([]);
  const deliveredNotReadForMessage = jest.fn<UserResponse[], []>().mockReturnValue([]);
  const state = {
    read: {} as Channel['state']['read'],
    findMessage: jest.fn(),
  };
  const channel = {
    getClient: () => ({ userID: 'account-1' }),
    state,
    messageReceiptsTracker: { readersForMessage, deliveredNotReadForMessage },
    on: (event: string, listener: () => void) => {
      listeners.set(event, listener);
      return { unsubscribe: () => listeners.delete(event) };
    },
  } as unknown as Channel;
  return { channel, state, listeners, readersForMessage, deliveredNotReadForMessage };
}

it('shows the business-facing identity and updates the receipt when the peer reads', () => {
  const { channel, listeners, readersForMessage, deliveredNotReadForMessage } = stream();
  deliveredNotReadForMessage.mockReturnValue([peerAccount, { id: 'unknown' }]);
  let renderer!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    renderer = Renderer.create(<DirectMessageInfoSheet channel={channel} message={message} peer={peer} onClose={jest.fn()} />);
  });
  const labels = () => renderer.root.findAllByType(Text).map(node => node.props.children);
  expect(labels()).toContain('See you tomorrow');
  expect(labels()).toContain('Delivered to');
  expect(labels()).not.toContain('Personal name');
  expect(renderer.root.findByType(ProfileAvatar).props).toMatchObject({ name: 'City Café', uri: peer.profile.avatarUrl, business: true });

  readersForMessage.mockReturnValue([peerAccount]);
  deliveredNotReadForMessage.mockReturnValue([]);
  Renderer.act(() => listeners.get('message.read')?.());
  expect(labels()).toEqual(expect.arrayContaining(['Read by', 'City Café']));
  expect(labels()).not.toContain('Delivered to');
  Renderer.act(() => renderer.unmount());
  expect(listeners.size).toBe(0);
});

it('does not look up receipts on an incoming message', () => {
  const { channel, readersForMessage } = stream();
  expect(getDirectMessageReceipts(channel, { ...message, user: peerAccount }, peer)).toEqual({ readers: [], delivered: [] });
  expect(readersForMessage).not.toHaveBeenCalled();
});

it('honors the peer’s read-receipt setting and explicit read cursor', () => {
  const { channel, state, readersForMessage } = stream();
  readersForMessage.mockReturnValue([peerAccount]);
  const receipt = { user: peerAccount, last_read: new Date('2026-12-01T10:01:00Z'), unread_messages: 0 };
  state.read[peerAccount.id] = { ...receipt, last_read_message_id: 'older' };
  state.findMessage.mockReturnValue({ created_at: new Date('2026-12-01T09:59:00Z') });
  expect(getDirectMessageReceipts(channel, message, peer).readers).toEqual([]);

  state.read[peerAccount.id] = {
    ...receipt, last_read_message_id: message.id,
    user: { ...peerAccount, privacy_settings: { read_receipts: { enabled: false } } },
  };
  expect(getDirectMessageReceipts(channel, message, peer).readers).toEqual([]);
  state.read[peerAccount.id] = { ...receipt, last_read_message_id: message.id };
  expect(getDirectMessageReceipts(channel, message, peer).readers).toEqual([
    { profile: peer.profile, at: receipt.last_read.toISOString() },
  ]);
});

it('retains an exact delivery time when the peer has read and leaves times blank for newer cursors', () => {
  const { channel, state, readersForMessage } = stream();
  readersForMessage.mockReturnValue([peerAccount]);
  const lastRead = new Date('2026-12-01T10:10:00Z');
  const lastDelivered = new Date('2026-12-01T10:01:00Z');
  state.findMessage.mockReturnValue({ created_at: new Date('2026-12-01T10:05:00Z') });
  state.read[peerAccount.id] = {
    user: peerAccount,
    unread_messages: 0,
    last_read: lastRead,
    last_read_message_id: 'later-message',
    last_delivered_at: lastDelivered,
    last_delivered_message_id: message.id,
  };
  expect(getDirectMessageReceipts(channel, message, peer)).toEqual({
    readers: [{ profile: peer.profile }],
    delivered: [{ profile: peer.profile, at: lastDelivered.toISOString() }],
  });
  state.read[peerAccount.id]!.user = { ...peerAccount, privacy_settings: { delivery_receipts: { enabled: false } } };
  expect(getDirectMessageReceipts(channel, message, peer).delivered).toEqual([]);
});
