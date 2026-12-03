import React from 'react';
import { Text } from 'react-native';
import Renderer from 'react-test-renderer';
import type {
  GroupInbox,
  GroupProfile,
  GroupSummary,
} from '@anticlock/contracts';
import { PressableScale } from '@/shared/components/PressableScale';
import { GroupButton } from './GroupChatUI';
import { DirectChatGroups } from './DirectChatGroups';

const mockManage = jest.fn();
const mockInvalidate = jest.fn();
const mockRefetch = jest.fn();
let mockInbox: GroupInbox;

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    cancelQueries: jest.fn(),
    invalidateQueries: mockInvalidate,
    setQueryData: (
      _key: string[],
      updater: (current: GroupInbox) => GroupInbox,
    ) => {
      mockInbox = updater(mockInbox);
    },
  }),
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('../groupChatClient', () => ({
  groupChatClient: { manage: (...args: unknown[]) => mockManage(...args) },
  groupErrorMessage: (error: Error) => error.message,
  profileKey: (profile: GroupProfile) => `${profile.type}:${profile.id}`,
}));
jest.mock('../groupInbox', () => ({
  groupChatKeys: {
    profile: () => ['profile'],
    inbox: () => ['profile', 'inbox'],
  },
  useGroupInbox: () => ({ data: mockInbox, refetch: mockRefetch }),
}));
jest.mock('./GroupChatUI', () => ({
  GroupAvatar: () => null,
  GroupButton: () => null,
  groupDisplayName: (name: string) => name,
}));

function profile(id: string): GroupProfile {
  return {
    id,
    type: 'personal',
    displayName: id,
    handle: null,
    avatarUrl: null,
  };
}

const viewer = profile('Viewer');
const peer = profile('Peer');
const timestamp = '2026-12-01T08:00:00.000Z';
function group(
  id: string,
  members: GroupProfile[],
  role: GroupSummary['role'] = 'admin',
): GroupSummary {
  return {
    id,
    type: 'group',
    name: id,
    photo: null,
    role,
    muted: false,
    joinedSequence: 1,
    unreadCount: 0,
    latestMessage: null,
    updatedAt: timestamp,
    pendingInvites: [],
    members: members.map(member => ({ profile: member, role: 'member' })),
  };
}

let renderer: Renderer.ReactTestRenderer | undefined;
afterEach(() => {
  Renderer.act(() => renderer?.unmount());
  jest.clearAllMocks();
});

it('opens a shared group and invites the peer only into a manageable group with room', async () => {
  const available = group('Available', [viewer, profile('Other')]);
  const invited = { id: 'pending', profile: peer, createdAt: timestamp };
  mockInbox = {
    groups: [
      group('Common', [viewer, peer]),
      available,
      group('Full', [viewer, profile('A'), profile('B')]),
      group('Member only', [viewer, profile('Other')], 'member'),
      { ...group('Pending', [viewer]), pendingInvites: [invited] },
    ],
    requests: [],
    unreadCount: 0,
    memberLimit: 3,
    canCreate: true,
  };
  mockManage.mockResolvedValueOnce({
    group: { ...available, pendingInvites: [invited] },
  });
  const onOpenGroup = jest.fn();
  const onCreateGroup = jest.fn();
  await Renderer.act(async () => {
    renderer = Renderer.create(
      <DirectChatGroups
        viewer={viewer}
        peer={peer}
        onOpenGroup={onOpenGroup}
        onCreateGroup={onCreateGroup}
      />,
    );
  });
  const root = renderer!.root;
  const labels = () =>
    root.findAllByType(PressableScale).map(row => row.props.accessibilityLabel);
  const button = (title: string) =>
    root.findAllByType(GroupButton).find(row => row.props.title === title)!;
  expect(labels()).toEqual(['Open group Common']);
  Renderer.act(() => root.findByType(PressableScale).props.onPress());
  expect(onOpenGroup).toHaveBeenCalledWith('Common');
  Renderer.act(() => button('Create group with Peer').props.onPress());
  expect(onCreateGroup).toHaveBeenCalledTimes(1);

  Renderer.act(() => button('Add to group').props.onPress());
  expect(labels()).toEqual(['Add Peer to Available']);
  await Renderer.act(async () => {
    const press = root.findByType(PressableScale).props.onPress;
    press();
    press();
  });
  expect(mockManage).toHaveBeenCalledTimes(1);
  expect(mockManage).toHaveBeenCalledWith('Available', viewer, {
    action: 'invite',
    participants: [{ id: peer.id, type: peer.type }],
  });
  expect(root.findAllByType(Text).map(row => row.props.children)).toContain(
    'An invitation was sent to Peer.',
  );
  expect(
    mockInbox.groups.find(item => item.id === available.id)!.pendingInvites,
  ).toEqual([invited]);
});
