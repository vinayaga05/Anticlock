import React from 'react';
import Renderer from 'react-test-renderer';
import { AppState } from 'react-native';
import { apiRequest } from '@/shared/api/client';
import { useConversationReadReceipt } from './useConversationReadReceipt';

let mockFocused = true;
let mockToken: string | null = 'owner-token';
const mockInvalidate = jest.fn();
const mockQueryClient = { invalidateQueries: mockInvalidate };
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockQueryClient }));
jest.mock('@/shared/api/client', () => ({ apiRequest: jest.fn(), getApiToken: () => mockToken }));
const request = jest.mocked(apiRequest);
let receipt: ReturnType<typeof useConversationReadReceipt>;
let renderer: Renderer.ReactTestRenderer;
let channel: any;
const message = (id: string) => ({ id, type: 'regular', user: { id: 'peer' }, created_at: new Date('2026-01-01T00:00:00Z') });
function Probe() { receipt = useConversationReadReceipt(channel); return null; }
beforeEach(() => {
  mockFocused = true;
  mockToken = 'owner-token';
  jest.clearAllMocks();
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  channel = { id: 'chat-a', cid: 'messaging:chat-a', state: { messages: [message('first')] }, getClient: () => ({ userID: 'owner' }), markRead: jest.fn(async () => ({ event: {} })), countUnread: () => 0 };
  request.mockResolvedValue({ count: 1 });
});
afterEach(() => { Renderer.act(() => renderer?.unmount()); jest.restoreAllMocks(); });
const render = () => Renderer.act(async () => { renderer = Renderer.create(<Probe />); });

it('acknowledges only the loaded message snapshot, preserving a newer arrival during the request', async () => {
  let resolve!: (value: any) => void;
  channel.markRead.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await render();
  const update = jest.fn();
  Renderer.act(() => receipt.markRead(channel, update));
  expect(channel.markRead).toHaveBeenCalledWith({ message_id: 'first' });
  channel.state.messages.push(message('newer'));
  channel.countUnread = () => 1;
  await Renderer.act(async () => { resolve({ event: {} }); });
  expect(request).toHaveBeenCalledWith('/v1/notifications/messages/read', { method: 'POST', body: JSON.stringify({ channelId: 'chat-a', messageIds: ['first'] }) });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ last_read_message_id: 'first', unread_messages: 1 }));
});

it('does not read an inactive or covered conversation', async () => {
  mockFocused = false;
  await render();
  expect(receipt.visible).toBe(false);
  await Renderer.act(async () => receipt.markRead(channel));
  expect(channel.markRead).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it('does not read while backgrounded and becomes visible on foreground return', async () => {
  let appState!: (value: any) => void;
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => { appState = listener; return { remove: jest.fn() }; });
  await render();
  channel.markRead.mockClear();
  Renderer.act(() => appState('background'));
  expect(receipt.visible).toBe(false);
  receipt.markRead(channel);
  expect(channel.markRead).not.toHaveBeenCalled();
  Renderer.act(() => appState('active'));
  expect(receipt.visible).toBe(true);
  spy.mockRestore();
});

it('retains unread API notifications when the Stream read fails', async () => {
  channel.markRead.mockRejectedValue(new Error('Offline'));
  await render();
  await Renderer.act(async () => receipt.markRead(channel));
  expect(request).not.toHaveBeenCalled();
});

it('does not acknowledge old messages under a new account when a Stream read resolves after account switching', async () => {
  let resolve!: (value: any) => void;
  channel.markRead.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await render();
  const update = jest.fn();
  Renderer.act(() => receipt.markRead(channel, update));
  mockToken = 'another-account-token';
  await Renderer.act(async () => resolve({ event: {} }));
  expect(request).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  expect(mockInvalidate).not.toHaveBeenCalled();
});

it('batches exact message receipts and skips receipts already acknowledged on this mount', async () => {
  channel.state.messages = Array.from({ length: 125 }, (_, index) => message(`message-${index}`));
  await render();
  await Renderer.act(async () => receipt.markRead(channel));
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(request.mock.calls[0][1]!.body as string).messageIds).toHaveLength(100);
  expect(JSON.parse(request.mock.calls[1][1]!.body as string).messageIds).toHaveLength(25);
  await Renderer.act(async () => receipt.markRead(channel));
  expect(request).toHaveBeenCalledTimes(2);
});
