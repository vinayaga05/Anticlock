import React from 'react';
import { FlatList, View } from 'react-native';
import Renderer from 'react-test-renderer';
import type { GroupMessage } from '@anticlock/contracts';
import { GroupThreadScreen } from './GroupThreadScreen';
import { GroupComposer } from '../components/GroupComposer';
import { GroupMessageReactionPicker } from '../components/GroupMessageReactionPicker';
import { GroupMessageInfoSheet } from '../components/MessageInfoSheet';

jest.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  Gesture: {
    Pan: () => {
      const gesture = {
        activeOffsetX: () => gesture,
        failOffsetX: () => gesture,
        failOffsetY: () => gesture,
        runOnJS: () => gesture,
        onEnd: () => gesture,
      };
      return gesture;
    },
  },
}));

const mockViewer = { id: 'viewer', type: 'personal' as const };
const mockOwnProfile = {
  ...mockViewer,
  displayName: 'Viewer',
  handle: null,
  avatarUrl: null,
};
const peer = { ...mockOwnProfile, id: 'peer', displayName: 'Peer' };
const mockRead = jest.fn();
const mockSend = jest.fn();
const mockRefresh = jest.fn();
const mockInvalidate = jest.fn();
const mockToggleReaction = jest.fn();
let mockMessages: GroupMessage[];
let mockVerified = true;
let mockRetained = true;
let mockFocused = true;

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));
jest.mock('react-native-video', () => () => null);
jest.mock('@/shared/api/client', () => ({ ApiError: class extends Error {} }));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock('@/shared/context/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'account' } }),
}));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({
  ProfileAvatar: () => null,
}));
jest.mock('../groupDocuments', () => ({ saveGroupDocument: jest.fn() }));
jest.mock('../components/GroupComposer', () => ({ GroupComposer: () => null }));
jest.mock('../components/GroupMessageReactionPicker', () => ({
  GroupMessageReactionBadges: () => null,
  GroupMessageReactionPicker: () => null,
}));
jest.mock('../components/MessageInfoSheet', () => ({ GroupMessageInfoSheet: () => null }));
jest.mock('@react-native-clipboard/clipboard', () => ({ setString: jest.fn() }));
jest.mock('../useGroupMessageReactions', () => ({
  useGroupMessageReactions: () => ({
    reactionsById: {},
    toggleReaction: mockToggleReaction,
    clearError: jest.fn(),
  }),
}));
jest.mock('../components/ChatAttachmentView', () => ({ ChatAttachmentView: () => null, pauseChatPlayback: jest.fn() }));
jest.mock('../chatDraftExtras', () => {
  const setPayload = jest.fn();
  const picker = require('react').createElement(require('react-native').View, {
    testID: 'draft-attachment-picker',
  });
  return { ChatSharedPayload: () => null, useChatDraftExtras: () => ({ payload: null, setPayload, picker }) };
});
jest.mock('../chatLiveLocation', () => ({ confirmChatLiveLocationSent: jest.fn() }));
jest.mock('../chatSharingClient', () => ({ uploadChatFiles: async () => ({ attachmentIds: [], attachmentCaptions: {} }) }));
jest.mock('../components/GroupChatUI', () => ({
  GroupAvatar: () => null,
  GroupButton: () => null,
  GroupError: () => null,
  GroupPage: ({ children }: { children: React.ReactNode }) => children,
  GroupStatus: () => null,
  groupDisplayName: () => 'Group name',
}));
jest.mock('../groupInbox', () => ({
  groupChatKeys: { profile: () => ['group-chat', 'personal', 'viewer'] },
}));
jest.mock('../groupChatClient', () => ({
  useGroupViewer: () => ({ viewer: mockViewer }),
  profileKey: (profile: { id: string }) => profile.id,
  createGroupChatId: () => 'client-message',
  groupChatClient: {
    read: (...args: unknown[]) => mockRead(...args),
    send: (...args: unknown[]) => mockSend(...args),
  },
}));
jest.mock('../useGroupConversation', () => ({
  useGroupConversation: () => {
    const group = {
      id: 'group',
      joinedSequence: 1,
      members: [{ profile: mockOwnProfile }],
    };
    return {
      snapshot: mockVerified ? { group, messages: mockMessages } : null,
      retainedGroup: mockRetained ? group : null,
      refresh: mockRefresh,
      loadOlder: jest.fn(),
      handleWriteError: jest.fn(),
    };
  },
}));

const message = (sequence: number, own = false): GroupMessage => ({
  id: `message-${sequence}`,
  sequence,
  text: `Message ${sequence}`,
  kind: 'message',
  sender: own ? mockOwnProfile : peer,
  clientMessageId: own ? 'client-message' : null,
  createdAt: '2026-12-01T10:00:00.000Z',
  attachments: [],
  replyTo: null,
});
const props = {
  route: { params: { conversationId: 'group' } },
  navigation: { goBack: jest.fn() },
} as unknown as React.ComponentProps<typeof GroupThreadScreen>;
let renderer: Renderer.ReactTestRenderer;
const list = () => renderer.root.findByType(FlatList);
const composer = () => renderer.root.findByType(GroupComposer);
const render = async () =>
  Renderer.act(async () => {
    renderer = Renderer.create(<GroupThreadScreen {...props} />);
  });
const update = async () =>
  Renderer.act(async () => renderer.update(<GroupThreadScreen {...props} />));

beforeEach(() => {
  jest.clearAllMocks();
  mockVerified = true;
  mockRetained = true;
  mockFocused = true;
  mockMessages = [message(2)];
  mockRead.mockResolvedValue({ unreadCount: 0 });
  mockSend.mockResolvedValue({ message: message(3, true), joinedSequence: 1 });
});
afterEach(() => Renderer.act(() => renderer?.unmount()));

it('opens a reaction picker from a regular group message and sends its existing selection to the toggle', async () => {
  const reactions = { counts: { love: 2 }, viewerReaction: 'love' as const };
  mockMessages = [{ ...message(2), reactions }];
  await render();
  expect(renderer.root.findAll(node =>
    node.props.accessibilityLabel === 'Actions for Peer’s message' && typeof node.props.onPress === 'function',
  ).length).toBeGreaterThan(0);
  const bubble = renderer.root.findAll(node =>
    node.props.testID === 'group-message-message-2' && typeof node.props.onLongPress === 'function',
  )[0];
  expect(bubble).toBeDefined();
  await Renderer.act(async () => bubble!.props.onLongPress());
  const picker = renderer.root.findByType(GroupMessageReactionPicker);
  expect(picker.props.summary).toEqual(reactions);
  await Renderer.act(async () => picker.props.onSelect('love'));
  expect(mockToggleReaction).toHaveBeenCalledWith('message-2', 'love', reactions);
  expect(renderer.root.findAllByType(GroupMessageReactionPicker)).toHaveLength(0);
});

it('opens reader info for a sent group message and hides it after access is lost', async () => {
  mockMessages = [message(2), message(3, true)];
  await render();
  const openActions = async (id: string) => {
    const bubble = renderer.root.findAll(node =>
      node.props.testID === `group-message-${id}` && typeof node.props.onLongPress === 'function',
    )[0];
    await Renderer.act(async () => bubble.props.onLongPress());
    return renderer.root.findByType(GroupMessageReactionPicker);
  };
  const received = await openActions('message-2');
  expect(received.props.onInfo).toBeUndefined();
  await Renderer.act(async () => received.props.onClose());
  const sent = await openActions('message-3');
  await Renderer.act(async () => sent.props.onInfo());
  expect(renderer.root.findByType(GroupMessageInfoSheet).props).toMatchObject({
    conversationId: 'group', messageId: 'message-3', viewer: mockViewer,
  });

  mockVerified = false;
  await update();
  expect(renderer.root.findAllByType(GroupMessageInfoSheet)).toHaveLength(0);
});

it('retains the draft picker across a permission interruption and hides it on route blur or access loss', async () => {
  const draftPicker = () => renderer.root.findAllByType(View).find(node => node.props.testID === 'draft-attachment-picker');
  await render();
  const mountedPicker = draftPicker();
  expect(mountedPicker).toBeDefined();

  mockVerified = false;
  await update();
  expect(draftPicker()).toBe(mountedPicker);
  expect(composer().props.suspended).toBe(true);
  expect(list().props.data).toEqual([]);

  mockFocused = false;
  await update();
  expect(draftPicker()).toBeUndefined();

  mockFocused = true;
  mockRetained = false;
  await update();
  expect(draftPicker()).toBeUndefined();
});

it('advances only to the visible message and leaves a newer arrival unread until it is viewed', async () => {
  let resolve!: (value: { unreadCount: number }) => void;
  mockRead.mockImplementationOnce(
    () =>
      new Promise(done => {
        resolve = done;
      }),
  );
  await render();
  await Renderer.act(async () =>
    list().props.onViewableItemsChanged({
      viewableItems: [{ item: { message: message(2) } }],
    }),
  );
  expect(mockRead).toHaveBeenCalledWith('group', mockViewer, 2);
  mockMessages = [...mockMessages, message(3)];
  await update();
  await Renderer.act(async () => resolve({ unreadCount: 1 }));
  expect(mockRead).toHaveBeenCalledTimes(1);
  await Renderer.act(async () =>
    list().props.onViewableItemsChanged({
      viewableItems: [{ item: { message: message(3) } }],
    }),
  );
  expect(mockRead).toHaveBeenLastCalledWith('group', mockViewer, 3);
});

it('replaces the optimistic row once when the real-time message beats the send response', async () => {
  let resolve!: (value: {
    message: GroupMessage;
    joinedSequence: number;
  }) => void;
  const sent = message(3, true);
  mockSend.mockImplementationOnce(
    () =>
      new Promise(done => {
        resolve = done;
      }),
  );
  await render();
  Renderer.act(() => composer().props.onChangeText('hello'));
  await Renderer.act(async () => {
    composer().props.onSend();
  });
  expect(
    list().props.data.filter((row: { pending?: unknown }) => row.pending),
  ).toHaveLength(1);
  mockMessages = [...mockMessages, sent];
  await update();
  expect(list().props.data).toHaveLength(2);
  expect(list().props.data[0].message.id).toBe(sent.id);
  await Renderer.act(async () => resolve({ message: sent, joinedSequence: 1 }));
  expect(list().props.data).toHaveLength(2);
  expect(composer().props.text).toBe('');
});

it('shows API confirmation before catch-up and keeps the same single row after sync', async () => {
  await render();
  Renderer.act(() => composer().props.onChangeText('hello'));
  await Renderer.act(async () => {
    composer().props.onSend();
  });
  expect(list().props.data).toHaveLength(2);
  expect(list().props.data[0].message.id).toBe('message-3');
  mockMessages = [...mockMessages, message(3, true)];
  await update();
  expect(list().props.data).toHaveLength(2);
});
