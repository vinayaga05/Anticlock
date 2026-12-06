import React from 'react';
import { Text } from 'react-native';
import Renderer from 'react-test-renderer';
import { Button } from '@/shared/components/Button';
import { FollowSuggestionCard } from '../components/FollowSuggestionsSection';
import { FollowSuggestionsScreen } from './FollowSuggestionsScreen';

const mockDecision = jest.fn().mockResolvedValue(undefined);
const mockViewer = { id: 'viewer', type: 'personal' };
const mockRequests = [{ id: 'request', follower: { id: 'follower', type: 'personal', displayName: 'Maya' } }];

jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('react-native-safe-area-context', () => require('@/test/componentMocks').safeAreaModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/ScrollToTop', () => ({ FlatList: require('react-native').FlatList }));
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));
jest.mock('@/shared/api/profileFollows', () => ({
  usePagedFollowRequests: (viewer: unknown) => ({
    isRefetching: false,
    data: viewer ? { pages: [{ items: mockRequests }] } : undefined,
  }),
  useFollowRequestAction: () => ({ mutateAsync: mockDecision }),
}));
jest.mock('@/shared/api/followSuggestions', () => ({
  useFollowSuggestionViewer: () => mockViewer,
  useFollowSuggestions: () => ({ isRefetching: false }),
  useFollowSuggestionActions: () => ({
    visibleItems: () => Array.from({ length: 7 }, (_, index) => ({ profile: { id: `${index}`, type: 'personal' } })),
  }),
}));
jest.mock('../components/FollowSuggestionsSection', () => ({
  FollowSuggestionCard: () => null,
  FollowSuggestionFeedback: () => null,
  followSuggestionsTitle: () => 'Suggested for you',
}));

it('shows follow requests after the suggestions preview and uses the selected request ID', async () => {
  const navigate = jest.fn();
  const props = { navigation: { navigate }, route: { params: { surface: 'flash' } } } as unknown as React.ComponentProps<typeof FollowSuggestionsScreen>;
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<FollowSuggestionsScreen {...props} />); });
  const button = (title: string) => tree.root.findAllByType(Button).find(node => node.props.title === title)!;

  expect(tree.root.findAllByType(FollowSuggestionCard)).toHaveLength(5);
  expect(tree.root.findAllByType(Text).some(node => node.props.children === 'Follow requests')).toBe(true);
  Renderer.act(() => button('See all').props.onPress());
  expect(navigate).toHaveBeenCalledWith('ProfileConnections', { profileId: 'viewer', profileType: 'personal', direction: 'followers' });
  await Renderer.act(async () => { button('Confirm').props.onPress(); });
  await Renderer.act(async () => { button('Delete').props.onPress(); });
  const follower = { id: 'follower', type: 'personal' };
  expect(mockDecision.mock.calls).toEqual([[{ action: 'accept', follower, requestId: 'request' }], [{ action: 'reject', follower, requestId: 'request' }]]);
  Renderer.act(() => button('More suggestions').props.onPress());
  expect(tree.root.findAllByType(FollowSuggestionCard)).toHaveLength(7);
  Renderer.act(() => tree.unmount());
});
