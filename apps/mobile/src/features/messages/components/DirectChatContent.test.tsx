import React from 'react';
import { View } from 'react-native';
import Renderer from 'react-test-renderer';
import type { Channel } from 'stream-chat';
import { DirectChatContent } from './DirectChatContent';
import { GroupComposer } from './GroupComposer';

let mockFocused = true;

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('@tanstack/react-query', () => ({ useQuery: jest.fn() }));
jest.mock('stream-chat-react-native', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    WithComponents: ({ children }: { children: React.ReactNode }) => children,
    MessageList: () => createElement(View, { testID: 'direct-messages' }),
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

afterEach(() => Renderer.act(() => renderer?.unmount()));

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
