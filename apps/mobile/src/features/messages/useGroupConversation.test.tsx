import React from 'react';
import { AppState } from 'react-native';
import Renderer from 'react-test-renderer';
import type { GroupMessage, GroupSummary } from '@anticlock/contracts';
import { useGroupConversation } from './useGroupConversation';

const mockDetails = jest.fn();
const mockHistory = jest.fn();
let mockNetwork: (state: { isConnected: boolean }) => void;
let mockEvent: (event: unknown) => void;
const viewer = { id: 'viewer', type: 'personal' as const };
const group = (joinedSequence: number): GroupSummary => ({
  id: 'group',
  type: 'group',
  name: 'Test',
  joinedSequence,
  members: [],
  role: 'member',
  muted: false,
  unreadCount: 0,
  photo: null,
  latestMessage: null,
  pendingInvites: [],
  updatedAt: '2026-12-01T10:00:00.000Z',
});
const message = (sequence: number): GroupMessage => ({
  id: `message-${sequence}`,
  sequence,
  kind: 'message',
  text: `Message ${sequence}`,
  sender: { ...viewer, displayName: 'Viewer', handle: null, avatarUrl: null },
  attachments: [],
  replyTo: null,
  clientMessageId: null,
  createdAt: '2026-12-01T10:00:00.000Z',
});

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: (callback: typeof mockNetwork) => {
    mockNetwork = callback;
    return jest.fn();
  },
}));
jest.mock('@/shared/realtime/contentStream', () => ({
  subscribeLiveContent: (callback: typeof mockEvent) => {
    mockEvent = callback;
    return jest.fn();
  },
}));
jest.mock('./groupChatClient', () => ({
  groupAccessUnavailable: (error: { code: string }) =>
    error.code === 'group_unavailable',
  groupChatClient: {
    details: (...args: unknown[]) => mockDetails(...args),
    history: (...args: unknown[]) => mockHistory(...args),
  },
  profileKey: (profile: { id: string }) => profile.id,
}));

let result: ReturnType<typeof useGroupConversation>;
let renderer: Renderer.ReactTestRenderer;
function Probe() {
  result = useGroupConversation('group', viewer);
  return null;
}

beforeEach(() => {
  jest.resetAllMocks();
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
  mockDetails.mockResolvedValue({ group: group(1) });
  mockHistory.mockResolvedValue({
    messages: [message(1), message(2)],
    joinedSequence: 1,
    hasMore: false,
  });
});
afterEach(() => {
  Renderer.act(() => renderer?.unmount());
  jest.restoreAllMocks();
});
const render = () =>
  Renderer.act(async () => {
    renderer = Renderer.create(<Probe />);
  });

it('drops old history before showing a member’s new join interval on reconnect', async () => {
  await render();
  expect(result.snapshot?.messages.map(item => item.sequence)).toEqual([1, 2]);
  await Renderer.act(async () => mockNetwork({ isConnected: false }));
  expect(result.snapshot).toBeNull();
  // Removal/rejoin happens between the detail authorization and history query.
  mockDetails
    .mockResolvedValueOnce({ group: group(1) })
    .mockResolvedValue({ group: group(5) });
  mockHistory.mockResolvedValue({
    messages: [message(5)],
    joinedSequence: 5,
    hasMore: false,
  });
  await Renderer.act(async () => mockNetwork({ isConnected: true }));
  expect(mockHistory.mock.calls.at(-1)?.[2]).toEqual(
    expect.objectContaining({ after: undefined }),
  );
  expect(result.snapshot?.messages.map(item => item.sequence)).toEqual([5]);
});

it('clears messages on a revocation event before the authorization check resolves', async () => {
  await render();
  expect(result.snapshot?.messages).toHaveLength(2);
  let reject!: (error: unknown) => void;
  mockDetails.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  await Renderer.act(async () =>
    mockEvent({
      type: 'group.changed',
      groupProfile: viewer,
      revokedGroupId: 'group',
    }),
  );
  expect(result.snapshot).toBeNull();
  expect(result.unavailable).toBe(false);
  await Renderer.act(async () => reject({ code: 'group_unavailable' }));
  expect(result.snapshot).toBeNull();
  expect(result.unavailable).toBe(true);
});
