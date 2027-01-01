import React from 'react';
import { Text, View } from 'react-native';
import Renderer from 'react-test-renderer';
import type { Channel } from 'stream-chat';
import { DirectChatContent } from './DirectChatContent';
import { GroupComposer } from './GroupComposer';

let mockFocused = true;
let mockMessage: Record<string, unknown> | null = null;

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('@tanstack/react-query', () => ({ useQuery: jest.fn() }));
jest.mock('stream-chat-react-native', () => {
  const { createContext, createElement, useContext } = require('react');
  const { Text, View } = require('react-native');
  const Components = createContext({});
  const Message = createContext(null);
  const useMessageContext = () => useContext(Message) ?? {
    message: mockMessage,
    messageContentOrder: ['quoted_reply', 'text'],
    hasInteractiveAccessibilityContent: false,
  };
  return {
    WithComponents: ({ overrides, children }: { overrides: object; children: React.ReactNode }) =>
      createElement(Components.Provider, { value: overrides }, children),
    MessageList: () => {
      const { MessageContent } = useContext(Components);
      return createElement(View, { testID: 'direct-messages' }, mockMessage ? createElement(MessageContent) : null);
    },
    MessageContent: () => {
      const { message, messageContentOrder, hasInteractiveAccessibilityContent } = useMessageContext();
      return createElement(View, { testID: 'direct-bubble', accessible: !hasInteractiveAccessibilityContent },
        messageContentOrder.includes('text') ? createElement(Text, { testID: 'direct-text' }, message.text) : null,
        messageContentOrder.includes('quoted_reply') ? createElement(View, { testID: 'direct-quote' }) : null,
      );
    },
    MessageProvider: ({ value, children }: { value: unknown; children: React.ReactNode }) =>
      createElement(Message.Provider, { value }, children),
    useMessageContext,
    MessageComposer: () => null,
    useOwnCapabilitiesContext: () => ({ sendMessage: true }),
    useMessageInputContext: () => ({ sendMessage: jest.fn() }),
    useStateStore: (state: unknown, selector: (value: unknown) => unknown) => selector(state),
  };
});
jest.mock('@/shared/api/client', () => ({ ApiError: class extends Error {} }));
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'viewer' } }) }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('../chatDraftExtras', () => {
  const picker = require('react').createElement(require('react-native').View, {
    testID: 'direct-draft-picker',
  });
  return { useChatDraftExtras: () => ({ actions: [], payload: null, picker }), ChatSharedPayload: () => null };
});
jest.mock('../chatLiveLocation', () => ({ confirmChatLiveLocationSent: jest.fn() }));
jest.mock('../chatSharingClient', () => ({ chatSharingClient: {}, directMediaSource: jest.fn(), uploadChatFiles: jest.fn() }));
jest.mock('../groupChatClient', () => ({ createGroupChatId: jest.fn(), groupErrorMessage: jest.fn() }));
jest.mock('../groupDocuments', () => ({ saveChatDocument: jest.fn() }));
jest.mock('./ChatAttachmentView', () => ({ ChatAttachmentView: () => null, pauseChatPlayback: jest.fn() }));
jest.mock('./GroupComposer', () => ({ GroupComposer: () => null }));
jest.mock('./GroupChatUI', () => ({ GroupError: () => null }));

const channel = { messageComposer: { textComposer: { state: { text: '' } }, state: {} } } as unknown as Channel;
const frame = { id: 'direct', viewer: { id: 'viewer', type: 'personal' as const }, name: 'Direct chat' };
let renderer: Renderer.ReactTestRenderer;

afterEach(() => {
  mockMessage = null;
  Renderer.act(() => renderer?.unmount());
});

it('keeps a direct-chat attachment picker mounted through a permission prompt while the messages stay hidden', async () => {
  const element = (visible: boolean) => <DirectChatContent channel={channel} frame={frame} visible={visible} />;
  mockFocused = true;
  await Renderer.act(async () => { renderer = Renderer.create(element(true)); });
  const picker = () => renderer.root.findAllByType(View).find(node => node.props.testID === 'direct-draft-picker');
  const messageList = () => renderer.root.findAllByType(View).find(node => node.props.testID === 'direct-messages');
  const original = picker();
  expect(original).toBeDefined();
  expect(messageList()).toBeDefined();

  await Renderer.act(async () => renderer.update(element(false)));
  expect(picker()).toBe(original);
  expect(messageList()).toBeUndefined();
  expect(renderer.root.findByType(GroupComposer).props.suspended).toBe(true);

  mockFocused = false;
  await Renderer.act(async () => renderer.update(element(false)));
  expect(picker()).toBeUndefined();
});

it.each([
  { text: 'Poll', shareId: 'message', expected: null, interactive: true },
  { text: 'Poll\nTell me what works\nPoll', shareId: 'message', expected: 'Poll\nTell me what works', interactive: true },
  { text: 'Edited caption', shareId: 'message', expected: 'Edited caption', interactive: true },
  { text: 'Poll', shareId: 'different-message', expected: 'Poll', interactive: false },
])('preserves captions and quoted replies for transcript text $text', async ({ text, shareId, expected, interactive }) => {
  mockFocused = true;
  mockMessage = { id: 'message', type: 'regular', knock_share_id: shareId, knock_share_preview: 'Poll', text };
  await Renderer.act(async () => { renderer = Renderer.create(<DirectChatContent channel={channel} frame={frame} visible />); });
  expect(renderer.root.findByProps({ testID: 'direct-bubble' }).props.accessible).toBe(!interactive);
  expect(renderer.root.findAllByType(Text).find(node => node.props.testID === 'direct-text')?.props.children ?? null).toBe(expected);
  expect(renderer.root.findByProps({ testID: 'direct-quote' })).toBeDefined();
});
