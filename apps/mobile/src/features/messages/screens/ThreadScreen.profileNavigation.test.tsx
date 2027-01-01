jest.mock('@/shared/api/storyHooks', () => ({ useContentProfileQuery: () => ({}) }));
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Text } from 'react-native';
import { Channel } from 'stream-chat-react-native';
import { ThreadScreen } from './ThreadScreen';
import { DirectConversationDetails } from '../components/DirectConversationDetails';
import { DirectChatHistory } from '../components/DirectChatHistory';
import { DirectMessageInfoSheet } from '../components/MessageInfoSheet';

const mockNavigate = jest.fn();
const mockReconnect = jest.fn();
let mockReady = true;
let mockPeerType: 'personal' | 'business' = 'business';
const peerId = 'ed3b2a59-3ab7-49bd-b557-d74294a01ed4';
const mockChannel = {
  id: 'conversation-1', cid: 'messaging:conversation-1',
  get data() { return { profile_members: [
    { user_id: 'viewer-stream', profile_id: 'viewer-personal', profile_type: 'personal', name: 'Viewer' },
    { user_id: 'peer-stream', profile_id: peerId, profile_type: mockPeerType, name: 'Peer profile' },
  ] }; },
  state: { members: {} },
  watch: async () => {},
  on: () => ({ unsubscribe: jest.fn() }),
};
const mockClient = { on: () => ({ unsubscribe: jest.fn() }), userID: 'viewer-stream', channel: () => mockChannel };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useRoute: () => ({ params: { conversationId: 'conversation-1' } }),
}));
jest.mock('@/shared/providers/StreamChatProvider', () => ({
  useStreamChat: () => ({ client: mockReady ? mockClient : null, isReady: mockReady, isConnecting: false, error: mockReady ? null : 'Network connection failed', retry: mockReconnect }),
  ConversationChatProvider: ({ children }: any) => children,
}));
jest.mock('stream-chat-react-native', () => ({
  Channel: ({ children }: any) => children,
  MessageList: () => null,
  MessageComposer: () => null,
  WithComponents: ({ children }: any) => children,
  messageActions: () => [],
  reactionData: [],
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: any) => children }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/IconButton', () => ({ IconButton: () => null }));
jest.mock('@/shared/api/profileFollows', () => ({ blockProfile: jest.fn() }));
jest.mock('@/shared/api/messagesClient', () => ({ reportConversation: jest.fn() }));
jest.mock('../useConversationReadReceipt', () => ({ useConversationReadReceipt: () => ({ visible: true, markRead: jest.fn() }) }));
jest.mock('../components/DirectChatContent', () => ({ DirectChatContent: () => null }));
jest.mock('../components/MessageEmojiSheet', () => ({ MessageEmojiSheet: () => null, rememberMessageEmoji: jest.fn() }));
jest.mock('@/features/calls/components/UserCallActions', () => ({ UserCallActions: () => null }));
jest.mock('../components/DirectChatHistory', () => ({ DirectChatHistory: () => null }));
jest.mock('../components/DirectChatGroups', () => ({ DirectChatGroups: () => null }));
jest.mock('../components/MessageInfoSheet', () => ({ DirectMessageInfoSheet: () => null }));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));
jest.mock('@/shared/services/storage', () => ({
  storage: { getString: jest.fn(), set: jest.fn() },
}));

test.each(['business', 'personal'] as const)('opens details from the header and routes Contact details to the %s identity', async type => {
  mockNavigate.mockClear(); mockPeerType = type;
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => { renderer = ReactTestRenderer.create(<ThreadScreen />); });
  expect(renderer.root.findByType(Channel).props).toMatchObject({
    enforceUniqueReaction: true,
    reactionListPosition: 'bottom',
    reactionListType: 'segmented',
  });
  const profile = renderer.root.findAll(node => node.props.accessibilityLabel === 'Open conversation details for Peer profile' && node.props.onPress)[0];
  expect(renderer.root.findAll(node => node.props.accessibilityLabel === 'Chat details')).toHaveLength(0);
  ReactTestRenderer.act(() => profile.props.onPress());
  expect(mockNavigate).not.toHaveBeenCalled();
  const details = renderer.root.findByType(DirectConversationDetails);
  const rows = details.props.sections.flatMap((section: any) => section.rows);
  ReactTestRenderer.act(() => rows.find((row: any) => row.id === 'contact').onPress());
  expect(mockNavigate).toHaveBeenCalledWith(type === 'business' ? 'BusinessProfile' : 'Profile', type === 'business'
    ? { providerId: peerId } : { profileType: 'personal', profileId: peerId });
  ReactTestRenderer.act(() => details.props.quickActions.find((row: any) => row.id === 'search').onPress());
  expect(renderer.root.findByType(DirectChatHistory).props.mode).toBe('search');
  ReactTestRenderer.act(() => renderer.root.findByType(DirectChatHistory).props.onClose());
  ReactTestRenderer.act(() => renderer.root.findByType(DirectConversationDetails).props.onBack());
  expect(renderer.root.findAllByType(DirectConversationDetails)).toHaveLength(0);
  ReactTestRenderer.act(() => renderer.unmount());
});

test('Try again reconnects the SDK after a connection failure and can recover the thread', async () => {
  mockReady = false;
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => { renderer = ReactTestRenderer.create(<ThreadScreen />); });
  expect(renderer.root.findAllByType(Text).some(n => n.props.children === 'Network connection failed')).toBe(true);
  const retry = renderer.root.findAll(n => n.props.accessibilityLabel === 'Retry conversation' && n.props.onPress)[0];
  ReactTestRenderer.act(() => retry.props.onPress());
  expect(mockReconnect).toHaveBeenCalledTimes(1);
  mockReady = true;
  await ReactTestRenderer.act(async () => { renderer.update(<ThreadScreen />); });
  expect(renderer.root.findAll(n => n.props.accessibilityLabel === 'Open conversation details for Peer profile').length).toBeGreaterThan(0);
  ReactTestRenderer.act(() => renderer.unmount());
});

test('offers message info for sent messages and uses the recipient profile in the reader sheet', async () => {
  mockPeerType = 'business';
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => { renderer = ReactTestRenderer.create(<ThreadScreen />); });
  const message = { id: 'message-1', type: 'regular' };
  const actions = renderer.root.findByType(Channel).props.messageActions;
  expect(actions({ message, isMyMessage: false }).some((action: { actionType: string }) => action.actionType === 'messageInfo')).toBe(false);
  const info = actions({ message, isMyMessage: true }).find((action: { actionType: string }) => action.actionType === 'messageInfo');
  ReactTestRenderer.act(() => info.action());
  const sheet = renderer.root.findByType(DirectMessageInfoSheet);
  expect(sheet.props).toMatchObject({ message, peer: { userId: 'peer-stream', profile: { id: peerId, type: 'business' } } });
  ReactTestRenderer.act(() => sheet.props.onClose());
  expect(renderer.root.findAllByType(DirectMessageInfoSheet)).toHaveLength(0);
  ReactTestRenderer.act(() => renderer.unmount());
});
