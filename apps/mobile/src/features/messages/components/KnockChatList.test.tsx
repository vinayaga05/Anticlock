import React from 'react';
import Renderer from 'react-test-renderer';
import { Alert, FlatList, Text, TextInput } from 'react-native';
import { KnockChatList } from './KnockChatList';
import { ApiError } from '@/shared/api/client';

const mockNavigate = jest.fn();
const mockCreate = jest.fn();
const mockSearchRetry = jest.fn();
const mockProfileRetry = jest.fn();
let mockQueryError = false;
let mockReady = true;
let mockGroupInbox: any;
const mockChannel = {
  id: 'existing', cid: 'messaging:existing',
  data: { profile_members: [
    { user_id: 'owner', profile_id: 'owner', profile_type: 'personal', name: 'Owner' },
    { user_id: 'peer', profile_id: 'peer-profile', profile_type: 'business', name: 'Original studio', image: 'old.png', handle: 'studio' },
  ] },
  state: { messages: [], members: {} }, countUnread: () => 2,
};
const mockListeners = new Map<string, (event: any) => void>();
const mockClient = { userID: 'owner', queryChannels: jest.fn(), on: (type: string, listener: (event: any) => void) => { mockListeners.set(type, listener); return { unsubscribe: jest.fn() }; } };
const mockPerson = { id: 'new-person', type: 'personal', displayName: 'New person', handle: 'newperson', avatarUrl: 'new.png', verified: false };
jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('@/shared/providers/StreamChatProvider', () => ({ useStreamChat: () => ({ client: mockClient, isReady: mockReady }) }));
const mockUser = { id: 'owner' };
const mockActive = { id: 'owner', kind: 'personal', name: 'Owner' };
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: mockActive, identities: [mockActive] }) }));
jest.mock('@/shared/publishing/publisherSelection', () => ({ identityProfileType: (identity: any) => identity.kind }));
jest.mock('@/shared/api/profileSearch', () => ({ useProfileSearch: () => ({ data: { items: [{ ...mockPerson, id: 'owner', displayName: 'Owner' }, mockPerson] }, isError: mockQueryError, refetch: mockSearchRetry }) }));
jest.mock('@/shared/api/messagesClient', () => ({ createOrGetChannel: (...args: any[]) => mockCreate(...args) }));
jest.mock('@/shared/api/client', () => ({ ApiError: class extends Error { constructor(_mockStatus: number, _mockCode: string, message: string) { super(message); } } }));
jest.mock('../groupInbox', () => ({ useGroupInbox: () => ({ data: mockGroupInbox, viewer: { id: 'owner', type: 'personal' }, refetch: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('@/shared/api/storyHooks', () => ({ useContentProfileQuery: () => ({ data: { publisher: { displayName: 'Current studio', handle: 'studio', avatarUrl: 'current-logo.png' } }, refetch: mockProfileRetry }) }));
jest.mock('@/shared/publishing/ProfileAvatar', () => { const { View } = require('react-native'); return { ProfileAvatar: (props: any) => <View testID="profile-avatar" {...props} /> }; });
jest.mock('@/shared/components/SearchBar', () => { const { TextInput } = require('react-native'); return { SearchBar: (props: any) => <TextInput accessibilityLabel="Search conversations and people" value={props.value} onChangeText={props.onChangeText} /> }; });
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/EmptyState', () => { const { Text } = require('react-native'); return { EmptyState: ({ title }: any) => <Text>{title}</Text> }; });
let renderer: Renderer.ReactTestRenderer;
beforeEach(() => {
  jest.clearAllMocks();
  mockListeners.clear();
  mockQueryError = false;
  mockReady = true;
  mockGroupInbox = undefined;
  mockClient.queryChannels.mockResolvedValue([mockChannel]);
  mockCreate.mockResolvedValue({ channelId: 'new-chat', profile: mockPerson });
});
afterEach(() => Renderer.act(() => renderer?.unmount()));
const render = () => Renderer.act(async () => { renderer = Renderer.create(<KnockChatList />); });
const type = (value: string) => Renderer.act(async () => renderer.root.findByType(TextInput).props.onChangeText(value));
const tap = (label: string) => Renderer.act(async () => renderer.root.findAll(node => node.props.accessibilityLabel === label && node.props.onPress)[0].props.onPress());

it('shows existing conversations with current business avatars and opens their existing channel', async () => {
  await render();
  expect(renderer.root.findAll(node => node.props.testID === 'profile-avatar')[0].props.uri).toBe('current-logo.png');
  await tap('Open chat with Current studio');
  expect(mockNavigate).toHaveBeenCalledWith('Thread', expect.objectContaining({ channelId: 'existing', profile: expect.objectContaining({ avatarUrl: 'current-logo.png' }) }));
  expect(mockCreate).not.toHaveBeenCalled();
});

it('searches Conversations and People, excludes own profiles, and starts the deterministic direct conversation', async () => {
  await render();
  await type('@newperson');
  const texts = renderer.root.findAllByType(Text).map(node => node.props.children);
  expect(texts).toContain('Conversations');
  expect(texts).toContain('People');
  expect(renderer.root.findAll(node => node.props.accessibilityLabel === 'Message Owner')).toHaveLength(0);
  await tap('Message New person');
  expect(mockCreate).toHaveBeenCalledWith({ id: 'new-person', type: 'personal' }, { id: 'owner', type: 'personal' });
  expect(mockNavigate).toHaveBeenCalledWith('Thread', expect.objectContaining({ channelId: 'new-chat' }));
});

it('explains accepted-follow denial at the action without opening or disabling all future actions', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockCreate.mockRejectedValueOnce(new ApiError(403, 'messaging_not_allowed', 'An accepted follow is required.'));
  await render(); await type('newperson'); await tap('Message New person');
  expect(alert).toHaveBeenCalledWith('Cannot message this profile', 'An accepted follow is required.');
  expect(mockNavigate).not.toHaveBeenCalled();
  await tap('Message New person');
  expect(mockNavigate).toHaveBeenCalledTimes(1);
  alert.mockRestore();
});

it('shows channel query errors with retry instead of an unhandled rejection', async () => {
  mockClient.queryChannels.mockRejectedValueOnce(new Error('Offline'));
  await render();
  await tap('Retry conversations');
  expect(mockClient.queryChannels).toHaveBeenCalledTimes(2);
  expect(renderer.root.findAll(node => node.props.accessibilityLabel === 'Open chat with Current studio').length).toBeGreaterThan(0);
});

it('retains conversation rows without activating native pull-refresh UI during SDK background updates', async () => {
  await render();
  let resolve!: (channels: any[]) => void;
  mockClient.queryChannels.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  Renderer.act(() => mockListeners.get('message.new')!({}));
  expect(renderer.root.findByType(FlatList).props.refreshing).toBe(false);
  expect(renderer.root.findAll(node => node.props.accessibilityLabel === 'Open chat with Current studio').length).toBeGreaterThan(0);
  await Renderer.act(async () => resolve([mockChannel]));
  expect(renderer.root.findByType(FlatList).props.refreshing).toBe(false);
});

it('shows pull-refresh UI only for a user gesture and dismisses it when loading finishes', async () => {
  await render();
  let resolve!: (channels: any[]) => void;
  mockClient.queryChannels.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  Renderer.act(() => renderer.root.findByType(FlatList).props.onRefresh());
  expect(renderer.root.findByType(FlatList).props.refreshing).toBe(true);
  await Renderer.act(async () => resolve([mockChannel]));
  expect(renderer.root.findByType(FlatList).props.refreshing).toBe(false);
});

it('keeps hook ordering stable as the chat connection mounts, recovers and disconnects', async () => {
  mockReady = false;
  await render();
  expect(renderer.root.findAllByType(Text).some(node => node.props.children === 'Chat unavailable')).toBe(true);
  mockReady = true;
  await Renderer.act(async () => renderer.update(<KnockChatList />));
  expect(renderer.root.findAll(node => node.props.accessibilityLabel === 'Open chat with Current studio').length).toBeGreaterThan(0);
  mockReady = false;
  await Renderer.act(async () => renderer.update(<KnockChatList />));
  expect(renderer.root.findAllByType(Text).some(node => node.props.children === 'Chat unavailable')).toBe(true);
});

it('finds groups by name and opens the right profile-scoped thread with Stream unavailable', async () => {
  mockReady = false;
  mockGroupInbox = {
    canCreate: true,
    requests: [{ id: 'request' }],
    groups: [{
      id: 'group',
      name: 'Weekend Plans',
      members: [],
      muted: true,
      unreadCount: 2,
      updatedAt: '2026-11-30T09:00:00Z',
      latestMessage: { kind: 'message', sender: { displayName: 'Jordan' }, text: 'Meet at 9', createdAt: '2026-11-30T09:00:00Z' },
    }],
  };
  await render();
  await type('weekend');
  expect(renderer.root.findAllByType(Text).map(node => node.props.children)).toContain('Jordan: Meet at 9');
  await tap('Open group Weekend Plans, 2 unread, muted');
  expect(mockNavigate).toHaveBeenCalledWith('GroupThread', { conversationId: 'group', viewerProfile: { id: 'owner', type: 'personal' } });
  await tap('Requests, 1 pending');
  expect(mockNavigate).toHaveBeenCalledWith('GroupRequests');
  await type('no-match');
  expect(renderer.root.findAll(node => node.props.accessibilityLabel === 'Open group Weekend Plans, 2 unread, muted')).toHaveLength(0);
});
