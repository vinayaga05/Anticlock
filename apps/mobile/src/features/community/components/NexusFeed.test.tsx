import React from 'react';
import Renderer from 'react-test-renderer';
import type { ExploreEvent } from '@anticlock/contracts';
import { NexusFeed } from './NexusFeed';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { CaptionPreview } from '@/shared/components/CaptionPreview';
import { FlashMediaCarousel } from '@/features/flash/components/FlashMediaCarousel';

const mockNavigate = jest.fn();
const mockSave = jest.fn();
const mockOpenComments = jest.fn();
const mockNews = { id: 'news-1', headline: 'Park opens', caption: 'Community update', createdAt: '2026-12-12T12:00:00Z', publisher: { displayName: 'Local news' }, media: [{ id: 'photo-1', kind: 'image', url: 'https://example.test/park.jpg' }], commentCount: 3 };
const mockComplaint = { id: 'complaint-1', title: 'Streetlight repair', description: 'Please repair the streetlight', createdAt: '2026-12-12T13:00:00Z', author: { displayName: 'Arjun' } };
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/IconButton', () => ({ IconButton: () => null }));
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/PressableScale', () => ({ PressableScale: ({ children }: any) => children }));
jest.mock('@/features/flash/components/FlashMediaCarousel', () => ({ FlashMediaCarousel: () => null }));
jest.mock('@/features/flash/components/ReactionPicker', () => ({ REACTION_META: [] }));
jest.mock('@/shared/components/PhotoViewer', () => ({ PhotoViewer: () => null }));
jest.mock('@/shared/navigation/tabBarInset', () => ({ useTabBarBottomInset: () => 90 }));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));
jest.mock('react-native-video', () => 'Video');
jest.mock('@react-navigation/native', () => ({ useFocusEffect: jest.fn(), useIsFocused: () => true, useRoute: () => ({ key: 'nexus' }), useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('@/shared/navigation/CommentsBottomSheetHost', () => ({ CommentsBottomSheetHost: () => null }));
jest.mock('@/shared/store/commentsSheetStore', () => ({ useCommentsSheetStore: Object.assign(() => false, { getState: () => ({ openComments: mockOpenComments }) }) }));
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'viewer' } }) }));
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: { id: 'viewer', type: 'personal' } }) }));
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: { items: [mockNews] } }), useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock('@/shared/api/complaintHooks', () => ({ useComplaintsQuery: () => ({ data: { pages: [{ complaints: [mockComplaint] }] } }) }));
jest.mock('@/shared/api/exploreHooks', () => ({ useSaveExploreEventMutation: () => ({ mutate: mockSave }) }));
jest.mock('@/shared/api/contentEngagement', () => ({ setContentPostLike: jest.fn() }));
jest.mock('@/shared/api/client', () => ({ apiRequest: jest.fn() }));

const event = { id: 'event-1', title: 'Fitness meet', description: 'Meet at the beach', createdAt: '2026-12-12T11:00:00Z', startsAt: '2026-12-13T10:00:00Z', publisher: { displayName: 'Fitness club' }, price: 0, media: [], viewerHasSaved: true, reviewStatus: 'approved' } as unknown as ExploreEvent;
function render(filter: 'all' | 'news' | 'events' | 'complaints', search = '') {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<NexusFeed filter={filter} events={[event]} search={search} eventsLoading={false} eventsError={null} retryEvents={jest.fn()} />); });
  return tree;
}
beforeEach(() => jest.clearAllMocks());

test('All merges the three post types in newest-first order and searches their text', () => {
  const tree = render('all');
  const titles = tree.root.findAllByType(CaptionPreview).map(node => node.props.text);
  const indexOfTitle = (title: string) => titles.findIndex(row => row.startsWith(title));
  expect(indexOfTitle('Streetlight repair')).toBeGreaterThanOrEqual(0);
  expect(indexOfTitle('Streetlight repair')).toBeLessThan(indexOfTitle('Park opens'));
  expect(indexOfTitle('Park opens')).toBeLessThan(indexOfTitle('Fitness meet'));
  Renderer.act(() => tree.unmount());
  const searched = render('all', 'streetlight');
  const matches = searched.root.findAllByType(CaptionPreview).map(node => node.props.text).join(' ');
  expect(matches).toContain('Streetlight repair');
  expect(matches).not.toContain('Fitness meet');
  Renderer.act(() => searched.unmount());
});

test('event actions use the existing event detail and bookmark paths', () => {
  const tree = render('events');
  Renderer.act(() => tree.root.findAllByType(PressableScale).find(node => node.props.accessibilityLabel === 'View event')!.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('EventDetail', { eventId: event.id });
  const bookmark = tree.root.findAllByType(IconButton).find(node => node.props.name === 'bookmark')!;
  Renderer.act(() => bookmark.props.onPress());
  expect(mockSave).toHaveBeenCalledWith(true, expect.any(Object));
  expect(tree.root.findAllByType(IconButton).some(node => node.props.name === 'heart')).toBe(false);
  Renderer.act(() => tree.unmount());
});

test('news opens server comments in Nexus instead of navigating to Flash', () => {
  const tree = render('news');
  const comment = tree.root.findAllByType(IconButton).find(node => node.props.name === 'comment')!;
  Renderer.act(() => comment.props.onPress());
  expect(mockOpenComments).toHaveBeenCalledWith(expect.objectContaining({ contentId: 'news-1', hostKey: 'nexus', serverBacked: true }));
  expect(mockNavigate).not.toHaveBeenCalled();
  Renderer.act(() => tree.unmount());
});

test('news uses the Flash carousel and shows the post content as a caption', () => {
  const tree = render('news');
  expect(tree.root.findByType(FlashMediaCarousel).props.media).toEqual([expect.objectContaining({ url: mockNews.media[0].url, type: 'image' })]);
  expect(tree.root.findByType(CaptionPreview).props.text).toBe(`${mockNews.headline}\n\n${mockNews.caption}`);
  Renderer.act(() => tree.unmount());
});
