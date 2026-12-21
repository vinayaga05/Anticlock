jest.mock('@/shared/services/storage', () => ({
  storage: { getString: jest.fn(), set: jest.fn() },
}));
import React from 'react';
import Renderer from 'react-test-renderer';
import { Dimensions, FlatList, ScrollView, SectionList, Text, TextInput } from 'react-native';
import { KnockChatList } from './KnockChatList';
import { storage } from '@/shared/services/storage';
import { updateConversationPreferences } from '../directConversationPreferences';
import { ApiError } from '@/shared/api/client';

const mockNavigate = jest.fn();
const mockCreate = jest.fn();
const mockSearch = jest.fn();
const mockSearchRetry = jest.fn();
const mockProfileRetry = jest.fn();
let mockQueryError = false;
let mockReady = true;
let mockGroupInbox: any;
let mockReferral: { enabled: boolean; code: string; inviteUrl: string } | undefined;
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
const mockEligibleRecent = { id: 'peer-profile', type: 'business', displayName: 'Current studio', handle: 'studio', avatarUrl: 'current-logo.png', verified: false };
jest.mock('react-native-reanimated', () => ({
  ...require('@/test/componentMocks').reanimatedModule,
  useReducedMotion: () => true,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('@/shared/providers/StreamChatProvider', () => ({ useStreamChat: () => ({ client: mockClient, isReady: mockReady }) }));
const mockUser = { id: 'owner' };
const mockActive = { id: 'owner', kind: 'personal', name: 'Owner' };
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('@/features/referrals/api', () => ({ useReferralOffer: () => ({ data: mockReferral }) }));
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: mockActive, identities: [mockActive] }) }));
jest.mock('@/shared/publishing/publisherSelection', () => ({ identityProfileType: (identity: any) => identity.kind }));
jest.mock('@/shared/api/profileSearch', () => ({ useProfileSearch: (...args: unknown[]) => mockSearch(...args) }));
jest.mock('@/shared/api/messagesClient', () => ({ createOrGetChannel: (...args: any[]) => mockCreate(...args) }));
jest.mock('@/shared/api/client', () => ({ ApiError: class extends Error { constructor(_mockStatus: number, _mockCode: string, message: string) { super(message); } } }));
jest.mock('../groupInbox', () => ({ useGroupInbox: () => ({ data: mockGroupInbox, viewer: { id: 'owner', type: 'personal' }, refetch: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('@/shared/api/storyHooks', () => ({ useContentProfileQuery: () => ({ data: { publisher: { displayName: 'Current studio', handle: 'studio', avatarUrl: 'current-logo.png' } }, refetch: mockProfileRetry }) }));
jest.mock('@/shared/publishing/ProfileAvatar', () => { const { View } = require('react-native'); return { ProfileAvatar: (props: any) => <View testID="profile-avatar" {...props} /> }; });
jest.mock('@/shared/components/SearchBar', () => { const { TextInput: Input } = require('react-native'); return { SearchBar: (props: any) => <Input accessibilityLabel={props.placeholder} value={props.value} onChangeText={props.onChangeText} /> }; });
jest.mock('@/shared/components/AppHeader', () => ({
  AppHeader: ({ trailingAction }: { trailingAction: React.ReactNode }) => trailingAction,
}));
jest.mock('@/shared/components/IconButton', () => {
  const { Pressable } = require('react-native');
  return { IconButton: ({ accessibilityLabel, onPress }: any) => <Pressable accessibilityLabel={accessibilityLabel} onPress={onPress} /> };
});
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/EmptyState', () => { const { Text: Label } = require('react-native'); return { EmptyState: ({ title }: any) => <Label>{title}</Label> }; });
let renderer: Renderer.ReactTestRenderer;
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(storage.getString).mockReset();
  jest.mocked(storage.set).mockReset();
  mockListeners.clear();
  mockQueryError = false;
  mockReady = true;
  mockGroupInbox = undefined;
  mockReferral = undefined;
  mockClient.queryChannels.mockResolvedValue([mockChannel]);
  mockCreate.mockResolvedValue({ channelId: 'new-chat', profile: mockPerson });
  mockSearch.mockImplementation((query: string, _viewer: unknown, options: { enabled?: boolean; profiles?: { id: string }[] }) => {
    if (options.enabled === false) return {};
    if (options.profiles) {
      return { data: { items: options.profiles.some(profile => profile.id === mockEligibleRecent.id) ? [mockEligibleRecent] : [] } };
    }
    const term = query.toLowerCase().replace(/^@/, '');
    const matches = [mockPerson].filter(person => person.displayName.toLowerCase().includes(term) || person.handle.includes(term));
    return { data: mockQueryError ? undefined : { items: matches }, isError: mockQueryError, refetch: mockSearchRetry };
  });
});
afterEach(() => Renderer.act(() => renderer?.unmount()));
const render = (props: React.ComponentProps<typeof KnockChatList> = {}) =>
  Renderer.act(async () => { renderer = Renderer.create(<KnockChatList {...props} />); });
const matchingLabel = (expected: string | RegExp, label: string | undefined) =>
  typeof expected === 'string' ? label === expected : Boolean(label && expected.test(label));
const withLabel = (label: string | RegExp) =>
  renderer.root.findAll(node => matchingLabel(label, node.props.accessibilityLabel));
const action = (label: string | RegExp) => withLabel(label).find(node => node.props.onPress)!;
const tap = (label: string | RegExp) => Renderer.act(async () => action(label).props.onPress());
const type = (value: string, label: string = 'Search conversations') => Renderer.act(async () => {
  renderer.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === label)!.props.onChangeText(value);
});
const inboxKeys = () => renderer.root.findByType(FlatList).props.data.map((item: { key: string }) => item.key);
const textValues = () => renderer.root.findAllByType(Text).map(node => node.props.children);

it('opens the invite sheet from New chat when sharing is available', async () => {
  mockReferral = { enabled: true, code: 'KNOCK7F', inviteUrl: 'https://site.anticlock.online/r/KNOCK7F' };
  await render();
  await tap('New chat');
  await tap('Invite friends');
  expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Settings', params: { screen: 'ReferEarn', initial: false, params: { openInvite: true } } });
  expect(withLabel('Invite friends')).toHaveLength(0);
});

it('shows existing conversations with current business avatars and opens their existing channel', async () => {
  await render();
  expect(renderer.root.findAll(node => node.props.testID === 'profile-avatar')[0].props.uri).toBe('current-logo.png');
  await tap(/^Open chat with Current studio/);
  expect(mockNavigate).toHaveBeenCalledWith('Thread', expect.objectContaining({ channelId: 'existing', profile: expect.objectContaining({ avatarUrl: 'current-logo.png' }) }));
  expect(mockCreate).not.toHaveBeenCalled();
});

it('keeps inbox search scoped to conversations and looks up eligible people in New chat', async () => {
  await render();
  await type('@newperson');
  expect(textValues()).toContain('No matching conversations');
  expect(mockSearch).not.toHaveBeenCalled();
  await tap('New chat');
  expect(textValues()).toContain('Recent chats');
  expect(textValues()).toContain('People on Knock');
  expect(mockSearch).toHaveBeenCalledWith('', { id: 'owner', type: 'personal' }, expect.objectContaining({ purpose: 'direct' }));
  expect(mockSearch).toHaveBeenCalledWith('', { id: 'owner', type: 'personal' }, expect.objectContaining({
    purpose: 'direct',
    profiles: [expect.objectContaining({ id: 'peer-profile', type: 'business' })],
  }));
  await type('@newperson', 'Name or @username');
  expect(withLabel('Message Current studio')).toHaveLength(0);
  await tap('Message New person');
  expect(mockCreate).toHaveBeenCalledWith({ id: 'new-person', type: 'personal' }, { id: 'owner', type: 'personal' });
  expect(mockNavigate).toHaveBeenCalledWith('Thread', expect.objectContaining({ channelId: 'new-chat' }));
});

it('coalesces duplicate direct-chat taps and shows an inline error before a successful retry', async () => {
  let reject!: (error: Error) => void;
  mockCreate.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await render();
  await tap('New chat');
  await Renderer.act(async () => {
    const open = action('Message New person').props.onPress;
    open();
    open();
  });
  expect(mockCreate).toHaveBeenCalledTimes(1);
  await Renderer.act(async () => reject(new ApiError(403, 'messaging_not_allowed', 'An accepted follow is required.')));
  expect(textValues()).toContain('An accepted follow is required.');
  expect(mockNavigate).not.toHaveBeenCalled();
  await tap('Message New person');
  expect(mockCreate).toHaveBeenCalledTimes(2);
  expect(mockNavigate).toHaveBeenCalledTimes(1);
  expect(renderer.root.findAllByType(SectionList)).toHaveLength(0);
});

it('offers a retry for people search errors and reports empty search results', async () => {
  mockQueryError = true;
  await render();
  await tap('New chat');
  await tap('Retry people search');
  expect(mockSearchRetry).toHaveBeenCalledTimes(1);
  mockQueryError = false;
  await type('no-match', 'Name or @username');
  expect(textValues()).toContain('No matching people');
  await tap('Close new chat');
  expect(renderer.root.findAllByType(SectionList)).toHaveLength(0);
});

it('shows channel query errors with retry instead of an unhandled rejection', async () => {
  mockClient.queryChannels.mockRejectedValueOnce(new Error('Offline'));
  await render();
  await tap('Retry conversations');
  expect(mockClient.queryChannels).toHaveBeenCalledTimes(2);
  expect(withLabel(/^Open chat with Current studio/).length).toBeGreaterThan(0);
});

it('retains conversation rows without activating native pull-refresh UI during SDK background updates', async () => {
  await render();
  let resolve!: (channels: any[]) => void;
  mockClient.queryChannels.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  Renderer.act(() => mockListeners.get('message.new')!({}));
  expect(renderer.root.findByType(FlatList).props.refreshing).toBe(false);
  expect(withLabel(/^Open chat with Current studio/).length).toBeGreaterThan(0);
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
  expect(withLabel(/^Open chat with Current studio/).length).toBeGreaterThan(0);
  mockReady = false;
  await Renderer.act(async () => renderer.update(<KnockChatList />));
  expect(renderer.root.findAllByType(Text).some(node => node.props.children === 'Chat unavailable')).toBe(true);
});

it('opens New group from the visible sheet even when Stream is unavailable', async () => {
  mockReady = false;
  mockGroupInbox = { canCreate: true, groups: [], requests: [] };
  const onShareHandled = jest.fn();
  const share = { sharePayload: { kind: 'gif' as const, id: 'gif-wave' as const }, shareCaption: 'Say hi' };
  await render({ share, onShareHandled });
  await tap('Groups');
  expect(textValues()).toContain('No groups yet');
  await tap('New chat');
  await tap('New group');
  expect(mockNavigate).toHaveBeenCalledWith('NewGroup', { recentProfiles: [], ...share });
  expect(onShareHandled).toHaveBeenCalledTimes(1);
});

it('sorts direct and group conversations together and filters by Groups and Unread', async () => {
  mockGroupInbox = {
    canCreate: true,
    requests: [],
    groups: [
      { id: 'old', name: 'Old plans', members: [], unreadCount: 0, updatedAt: '2026-11-29T09:00:00Z' },
      { id: 'new', name: 'New plans', members: [], unreadCount: 3, updatedAt: '2026-11-30T09:00:00Z' },
    ],
  };
  mockClient.queryChannels.mockResolvedValue([{
    ...mockChannel,
    data: { ...mockChannel.data, last_message_at: '2026-11-30T08:00:00Z' },
  }]);
  await render();
  expect(inboxKeys()).toEqual(['group:new', 'messaging:existing', 'group:old']);
  await tap('Unread');
  expect(action('Unread').props.accessibilityState.selected).toBe(true);
  expect(inboxKeys()).toEqual(['group:new', 'messaging:existing']);
  await tap('Groups');
  expect(inboxKeys()).toEqual(['group:new', 'group:old']);
  await type('old plans');
  expect(inboxKeys()).toEqual(['group:old']);
  expect(action('Groups').props.accessibilityState.selected).toBe(true);
});

it('continues to older direct conversations when the first page has no unread chats', async () => {
  const readChannels = Array.from({ length: 30 }, (_, index) => ({
    ...mockChannel,
    id: `read-${index}`,
    cid: `messaging:read-${index}`,
    countUnread: () => 0,
  }));
  mockClient.queryChannels.mockResolvedValueOnce(readChannels).mockResolvedValueOnce([mockChannel]);
  await render();
  expect(inboxKeys()).toHaveLength(30);
  await tap('Unread');
  expect(mockClient.queryChannels).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.anything(),
    expect.objectContaining({ offset: 30 }),
  );
  expect(inboxKeys()).toEqual(['messaging:existing']);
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
  await tap('Groups');
  await type('weekend');
  expect(textValues()).toContain('Jordan: Meet at 9');
  await tap('Open group Weekend Plans, 2 unread, muted');
  expect(mockNavigate).toHaveBeenCalledWith('GroupThread', { conversationId: 'group', viewerProfile: { id: 'owner', type: 'personal' } });
  await tap('Requests, 1 pending');
  expect(mockNavigate).toHaveBeenCalledWith('GroupRequests');
  await type('no-match');
  expect(withLabel('Open group Weekend Plans, 2 unread, muted')).toHaveLength(0);
});


it.each([1, 2])('keeps favourites and named lists reachable at font scale %s', async fontScale => {
  const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({
    ...Dimensions.get('window'), width: 427, fontScale,
  });
  jest.mocked(storage.set).mockImplementation((_key, value) => {
    jest.mocked(storage.getString).mockReturnValue(String(value));
  });
  try {
    await render();
    await Renderer.act(async () => {
      updateConversationPreferences('owner', 'existing', { alias: 'Yoga', favorite: true, list: 'Work' });
    });
    const filterRail = renderer.root.findAllByType(ScrollView).find(view => view.props.horizontal)!;
    expect(filterRail.findAllByProps({ accessibilityLabel: 'Work' }).length).toBeGreaterThan(0);
    const scrollsToFavourites = filterRail.findAllByProps({ accessibilityLabel: 'Favourites' }).length > 0;
    expect(scrollsToFavourites).toBe(fontScale === 1);
    await tap('Favourites');
    expect(action(/^Open chat with Yoga/)).toBeDefined();
    await tap('Work');
    expect(action(/^Open chat with Yoga/)).toBeDefined();
    await Renderer.act(async () => {
      updateConversationPreferences('owner', 'existing', { favorite: false });
    });
    await tap('Favourites');
    expect(action(/^Open chat with Yoga/)).toBeUndefined();
  } finally {
    dimensions.mockRestore();
  }
});
