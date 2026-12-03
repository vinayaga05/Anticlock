import React from 'react';
import { TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import type { GroupInbox, GroupProfile, GroupSummary } from '@anticlock/contracts';
import { NewGroupScreen } from './NewGroupScreen';
import { GroupPeoplePicker } from '../components/GroupPeoplePicker';
import { GroupButton, GroupError } from '../components/GroupChatUI';
import { IconButton } from '@/shared/components/IconButton';

const mockViewer = { id: 'creator', type: 'personal' as const };
const mockCreate = jest.fn();
const mockCancel = jest.fn();
const mockSetQueryData = jest.fn();
const mockInvalidate = jest.fn();
const mockUseGroupViewer = jest.fn((_override?: { id: string; type: string }) => ({ viewer: mockViewer }));

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    cancelQueries: mockCancel,
    setQueryData: mockSetQueryData,
    invalidateQueries: mockInvalidate,
  }),
}));
jest.mock('@/shared/context/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'creator' } }),
}));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/api/client', () => ({ ApiError: class extends Error {} }));
jest.mock('@/shared/components/IconButton', () => ({ IconButton: () => null }));
jest.mock('@/shared/components/KeyboardAwareScrollView', () => ({
  KeyboardAwareScrollView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));
jest.mock('@/features/profile/utils/profilePhoto', () => ({ pickProfilePhoto: jest.fn() }));
jest.mock('../components/GroupPeoplePicker', () => ({ GroupPeoplePicker: () => null }));
jest.mock('../components/GroupChatUI', () => ({
  GroupAvatar: () => null,
  GroupButton: () => null,
  GroupError: () => null,
  GroupPage: ({ children }: { children: React.ReactNode }) => children,
  GroupStatus: () => null,
}));
jest.mock('../groupInbox', () => ({
  useGroupInbox: () => ({ data: { memberLimit: 50, canCreate: true } }),
  groupChatKeys: {
    profile: () => ['test-profile'],
    inbox: () => ['test-profile', 'inbox'],
  },
}));
jest.mock('../groupChatClient', () => ({
  useGroupViewer: (override?: { id: string; type: string }) => mockUseGroupViewer(override),
  profileKey: (profile: GroupProfile) => `${profile.type}:${profile.id}`,
  createGroupChatId: () => 'create-request',
  groupChatClient: { create: (...args: unknown[]) => mockCreate(...args) },
}));

const people: GroupProfile[] = ['Asha', 'Ravi', 'Neha'].map(displayName => ({
  type: 'personal',
  id: displayName,
  displayName,
  handle: null,
  avatarUrl: null,
}));
const mockReplace = jest.fn();
const props = {
  route: { params: { sharePayload: { kind: 'clip', id: 'clip' }, shareCaption: 'Watch this' } },
  navigation: { replace: mockReplace, goBack: jest.fn() },
} as unknown as React.ComponentProps<typeof NewGroupScreen>;

let renderer: Renderer.ReactTestRenderer;
const button = (title: string) =>
  renderer.root.findAllByType(GroupButton).find(node => node.props.title === title)!;
const nameField = () => renderer.root.findByType(TextInput);

beforeEach(() => jest.clearAllMocks());
afterEach(() => Renderer.act(() => renderer?.unmount()));

it('opens new group with the direct chat profile selected and uses the chat viewer', async () => {
  await Renderer.act(async () => {
    renderer = Renderer.create(<NewGroupScreen {...props} route={{
      ...props.route,
      params: { selectedProfile: people[0], viewerProfile: mockViewer },
    }} />);
  });
  expect(mockUseGroupViewer).toHaveBeenCalledWith(mockViewer);
  expect(renderer.root.findByType(GroupPeoplePicker).props.selected).toEqual([people[0]]);
  expect(button('Next').props.disabled).toBe(true);
  Renderer.act(() => renderer.root.findByType(GroupPeoplePicker).props.onChange(people.slice(0, 2)));
  expect(button('Next').props.disabled).toBe(false);
});

it('creates without a message, keeps the draft for retry and opens the group with its share draft', async () => {
  let failFirstRequest!: (error: Error) => void;
  mockCreate.mockImplementationOnce(() => new Promise((_, reject) => { failFirstRequest = reject; }));
  const created: GroupSummary = {
    id: 'created-group',
    type: 'group',
    name: 'Weekend cricket',
    photo: null,
    members: [],
    role: 'admin',
    muted: false,
    joinedSequence: 1,
    unreadCount: 0,
    latestMessage: null,
    updatedAt: '2026-12-01T08:00:00.000Z',
    pendingInvites: [],
  };
  mockCreate.mockResolvedValueOnce({ group: created, message: null });
  await Renderer.act(async () => { renderer = Renderer.create(<NewGroupScreen {...props} />); });

  expect(button('Next').props.disabled).toBe(true);
  Renderer.act(() => renderer.root.findByType(GroupPeoplePicker).props.onChange(people));
  Renderer.act(() => button('Next').props.onPress());
  expect(button('Create').props.disabled).toBe(true);
  Renderer.act(() => {
    nameField().props.onChangeText('  Weekend cricket  ');
    renderer.root.findAllByType(IconButton)
      .find(node => node.props.accessibilityLabel === 'Remove Neha')!.props.onPress();
  });
  expect(button('Create').props.disabled).toBe(false);

  await Renderer.act(async () => {
    const create = button('Create').props.onPress;
    create();
    create();
  });
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(mockCreate.mock.calls[0][1]).toEqual({
    requestId: 'create-request',
    participants: [{ id: 'Asha', type: 'personal' }, { id: 'Ravi', type: 'personal' }],
    name: 'Weekend cricket',
  });
  await Renderer.act(async () => failFirstRequest(new Error('Network unavailable')));
  expect(renderer.root.findByType(GroupError).props.message).toMatch(/Tap Create to retry/);
  expect(nameField().props.value).toBe('  Weekend cricket  ');

  await Renderer.act(async () => button('Create').props.onPress());
  expect(mockCreate).toHaveBeenCalledTimes(2);
  expect(mockCreate.mock.calls[1][1]).toEqual(mockCreate.mock.calls[0][1]);
  const applyInbox = mockSetQueryData.mock.calls[0][1];
  const inbox: GroupInbox = { groups: [created], requests: [], memberLimit: 50, canCreate: true, unreadCount: 0 };
  expect(applyInbox(inbox).groups).toEqual([created]);
  expect(mockReplace).toHaveBeenCalledWith('GroupThread', {
    conversationId: 'created-group',
    viewerProfile: mockViewer,
    sharePayload: { kind: 'clip', id: 'clip' },
    shareCaption: 'Watch this',
  });
});
