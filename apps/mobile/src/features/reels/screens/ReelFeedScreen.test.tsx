jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock('react-native-gesture-handler', () => ({
  Gesture: { Native: () => ({ shouldCancelWhenOutside: () => ({}) }) },
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/shared/api/clipSaves', () => ({ useSetClipSavedMutation: () => ({ mutate: mockSaveClip, isPending: false }), useClipSaveStatus: (_id: string, fallback: boolean) => ({ data: { saved: mockSavedClip ?? fallback } }) }));
import React from 'react';
import Renderer from 'react-test-renderer';
import { Alert, AppState, FlatList, Platform, Share } from 'react-native';
import { ReelFeedScreen } from './ReelFeedScreen';
import { VideoPlayer } from '@/features/video/components/VideoPlayer';
import { IconButton } from '@/shared/components/IconButton';
import { KnockShareSheet } from '@/features/messages/components/KnockShareSheet';
import { palette } from '@/shared/theme/colors';
import { ClipMoreSheet } from '../components/ClipMoreSheet';
import { GuidedReportVideoSheet } from '../components/GuidedReportVideoSheet';
import { feedMediaMemory } from '@/features/video/playback/feedMediaMemory';
import type { RootStackParamList } from '@/shared/navigation/types';
import type { ReelItem } from '@/shared/types';

let mockFocused = true;
let mockPreloadNetwork = false;
let mockSharedClip: ReelItem | undefined;
let mockProfile: any;
const mockFollow = jest.fn();
const mockSetContentPostLike = jest.fn();
const mockSaveClip = jest.fn();
let mockSavedClip: boolean | undefined;
let mockAssistantOpen = false;
let mockProfileClips: RootStackParamList['ProfileClips'] | undefined;
let mockProviderVideos: RootStackParamList['ProviderVideos'] | undefined;
let mockIntroReel: ReelItem | undefined;
const mockProfileClipQuery = jest.fn();
const mockComments = { open: false, closing: false, playbackActive: true, openComments: jest.fn() };
const mockReels = ['one', 'two', 'three'].map(id => ({
  id, author: id, caption: id, videoUrl: `https://cdn.test/${id}.mp4`,
  likeCount: 0, commentCount: 0,
}));
const mockQuery = {
  data: { pages: [{ items: mockReels }] }, hasNextPage: false,
  isFetchingNextPage: false, isLoading: false, isSuccess: true,
  refetch: jest.fn().mockResolvedValue(undefined), fetchNextPage: jest.fn(),
};
const mockNavigation = { navigate: jest.fn(), goBack: jest.fn() };
const mockLive = { pending: [], showPending: jest.fn(), revealClip: jest.fn() };
const mockCommentCounts = {};
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => mockSharedClip ? { name: 'SharedClip', params: { clipId: mockSharedClip.id, viewer: { type: 'personal', id: 'viewer' } } }
    : mockProviderVideos ? { name: 'ProviderVideos', params: mockProviderVideos }
    : mockProfileClips ? { name: 'ProfileClips', params: mockProfileClips } : { name: 'PlayFeed' },
  useIsFocused: () => mockFocused,
}));
jest.mock('./useClipPreload', () => ({ useClipPreload: (enabled: boolean) => enabled && mockPreloadNetwork }));
jest.mock('../sharedClipPlayback', () => ({ useSharedClipPlayback: () => mockSharedClip, useSharedClipRefresh: () => undefined }));
jest.mock('@/features/messages/components/KnockShareSheet', () => ({ KnockShareSheet: () => null }));
jest.mock('@/features/video/components/VideoPlayer', () => ({ VideoPlayer: () => null }));
jest.mock('@/features/reels/components/ClipSeekBar', () => ({ ClipSeekBar: () => null }));
jest.mock('../components/ClipMoreSheet', () => ({ ClipMoreSheet: () => null }));
jest.mock('../components/GuidedReportVideoSheet', () => ({ GuidedReportVideoSheet: () => null }));
jest.mock('@/features/assistant/store/assistantStore', () => ({
  useAssistantStore: (select: any) => select({ open: mockAssistantOpen }),
}));
jest.mock('@/shared/store/commentsSheetStore', () => ({
  useCommentsSheetStore: (select: any) => select(mockComments),
}));
jest.mock('@/shared/services/engagementRepository', () => ({
  useEngagementStore: (select: any) => select({ commentCounts: mockCommentCounts }),
}));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('react-native-safe-area-context', () => require('@/test/componentMocks').safeAreaModule);
jest.mock('react-native-svg', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: View, Defs: View, LinearGradient: View, Rect: View, Stop: View };
});
jest.mock('@/shared/navigation/businessNavigation', () => ({ navigateToProfile: jest.fn() }));
jest.mock('@/shared/navigation/tabBarInset', () => ({ useTabBarTopInset: () => 82, CLIP_SEEK_TAB_GAP: 6, CLIP_SEEK_TOUCH_HEIGHT: 44 }));
jest.mock('@/shared/navigation/CommentsBottomSheetHost', () => ({ CommentsBottomSheetHost: () => null }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
jest.mock('@/shared/api/hooks', () => ({
  useReelsQuery: () => mockQuery,
  useProviderCategoryClipsQuery: () => mockQuery,
  useProfileClipReelsQuery: (...args: unknown[]) => mockProfileClipQuery(...args),
  useProviderIntroReelQuery: (id?: string) => ({ data: mockIntroReel?.authorProfile?.id === id ? mockIntroReel : undefined }),
  deleteContentClip: jest.fn(),
}));
jest.mock('@/shared/api/clipCacheEviction', () => ({ evictDeletedClipFromCaches: jest.fn() }));
jest.mock('@/shared/realtime/useLiveContent', () => ({ useLivePendingClips: () => mockLive }));
jest.mock('@/shared/api/reelSafety', () => ({
  listBlockedProfiles: () => Promise.resolve([]), blockProfile: jest.fn(), reportContentPost: jest.fn(), reportReel: jest.fn(),
}));
jest.mock('@/shared/api/storyHooks', () => ({ useContentProfileQuery: () => ({ data: mockProfile }) }));
jest.mock('@/shared/api/profileFollows', () => ({ useProfileFollowMutation: () => ({ mutate: mockFollow, isPending: false }) }));
jest.mock('@/shared/api/messagesClient', () => ({ createOrGetChannel: jest.fn() }));
jest.mock('@/shared/providers/StreamChatProvider', () => ({ useStreamChat: () => ({}) }));
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({}) }));
jest.mock('@/shared/api/reelAnalytics', () => ({
  createAnalyticsEventId: () => 'test-session',
  recordClipPlaybackPerformance: () => Promise.resolve(), recordReelAnalyticsEvent: () => Promise.resolve(),
}));
jest.mock('@/shared/api/contentEngagement', () => ({
  recordContentClipView: () => Promise.resolve(), setContentPostLike: (...args: unknown[]) => mockSetContentPostLike(...args),
}));

let tree: Renderer.ReactTestRenderer;
let appStateChanged: (state: string) => void;
const players = () => tree.root.findAllByType(VideoPlayer);
const playerFor = (id: string) => players().find(player => player.props.uri === `https://cdn.test/${id}.mp4`)!;
const list = () => tree.root.findByType(FlatList);
async function render() {
  await Renderer.act(async () => { tree = Renderer.create(<ReelFeedScreen />); });
}
function update() {
  Renderer.act(() => tree.update(<ReelFeedScreen />));
}
function view(index: number | null) {
  Renderer.act(() => {
    const entries = list().props.data;
    list().props.onViewableItemsChanged({
      viewableItems: index == null ? [] : [{
        index, key: entries[index].key, item: entries[index], isViewable: true,
      }],
    });
  });
}
function pagerEvent(name: 'onScrollBeginDrag' | 'onScroll' | 'onScrollEndDrag' | 'onMomentumScrollEnd', page: number, velocity?: number, timeStamp = 0) {
  const height = list().props.getItemLayout(undefined, 0).length;
  Renderer.act(() => list().props[name]({ timeStamp, nativeEvent: { contentOffset: { x: 0, y: height * page }, velocity: velocity === undefined ? undefined : { x: 0, y: Platform.OS === 'android' ? -velocity : velocity } } }));
}
function press(label: string) {
  Renderer.act(() => {
    tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0].props.onPress();
  });
}
function ready(id: string, prepared = false) {
  const now = Date.now();
  Renderer.act(() => playerFor(id).props.onPlaybackReady({
    sourceStartedAt: now - 20, playRequestedAt: now - 80, firstFrameAt: now, prepared,
  }));
}

beforeEach(() => {
  jest.useFakeTimers();
  mockFocused = true;
  mockPreloadNetwork = false;
  mockSharedClip = undefined;
  mockProfile = undefined;
  mockFollow.mockReset();
  mockSetContentPostLike.mockReset();
  mockSaveClip.mockReset();
  mockSavedClip = undefined;
  mockAssistantOpen = false;
  mockProfileClips = undefined;
  mockProviderVideos = undefined;
  mockIntroReel = undefined;
  mockProfileClipQuery.mockReset().mockReturnValue({ data: [] });
  mockNavigation.goBack.mockClear();
  mockNavigation.navigate.mockClear();
  mockComments.openComments.mockClear();
  mockComments.open = false;
  mockComments.closing = false;
  mockQuery.data = { pages: [{ items: mockReels }] };
  mockQuery.refetch.mockReset().mockResolvedValue(undefined);
  AppState.currentState = 'active';
  feedMediaMemory.clear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event: any, listener: any) => {
    appStateChanged = listener;
    return { remove: jest.fn() };
  });
});

it('puts one Create action in the Clips header and keeps creator Follow without Message', async () => {
  mockQuery.data = { pages: [{ items: mockReels.map(item => ({ ...item, authorProfile: { type: 'user', id: 'creator' } })) }] };
  mockProfile = { relationship: { canFollow: true, canMessage: true, followStatus: 'not_following' } };
  await render();
  view(0);
  expect(tree.root.findAllByType(IconButton).filter(button => button.props.accessibilityLabel === 'Create Reel')).toHaveLength(1);
  expect(tree.root.findAll(node => ['Search', 'Coins', 'Message one'].includes(node.props.accessibilityLabel))).toHaveLength(0);
  press('Create Reel');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('ClipComposer');
  press('Follow one');
  expect(mockFollow).toHaveBeenCalledWith('follow', expect.any(Object));
  expect(playerFor('one').props.centeredControls).toBe(true);
});

it('opens the exact validated Clip from Messages with Back and without unrelated feed items or creation controls', async () => {
  mockSharedClip = { ...mockReels[1], title: '', posterUrl: '' };
  await render();
  expect(list().props.data).toHaveLength(1);
  view(0);
  expect(players()[0].props.uri).toBe(mockReels[1].videoUrl);
  expect(tree.root.findAll(node => node.props.accessibilityLabel === 'Create Reel')).toHaveLength(0);
  press('Back to conversation');
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
});
afterEach(() => {
  Renderer.act(() => tree?.unmount());
  jest.clearAllTimers();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('opens the selected profile clip, pages through that profile, and keeps Back available', async () => {
  mockProfileClips = { profileType: 'personal', profileId: 'profile-1', reelId: 'two' };
  mockProfileClipQuery.mockReturnValue({ data: [{ ...mockReels[0], id: 'profile-first' }, ...mockReels.slice(1)] });
  const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => {});
  await render();
  Renderer.act(() => jest.runOnlyPendingTimers());
  expect(mockProfileClipQuery).toHaveBeenCalledWith('personal', 'profile-1', undefined);
  expect(scrollToIndex).toHaveBeenCalledWith({ index: 1, animated: false });
  expect(list().props.pagingEnabled).toBe(true);
  expect(list().props.data.map((entry: { reel: { id: string } }) => entry.reel.id)).toEqual(['profile-first', 'two', 'three']);
  view(1);
  expect(players()[0].props.uri).toBe(mockReels[1].videoUrl);
  view(2);
  expect(players()[0].props.uri).toBe(mockReels[2].videoUrl);
  expect(tree.root.findAll(node => node.props.accessibilityLabel === 'Search')).toHaveLength(0);
  press('Back to profile');
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
});

it('keeps ordered provider playback while attaching actions to the published intro Clip', async () => {
  mockProviderVideos = {
    initialIndex: 1,
    videos: mockReels.map(reel => ({ id: reel.id, name: reel.author, url: reel.videoUrl })),
  };
  await render();
  expect(list().props.initialScrollIndex).toBe(1);
  view(1);
  const player = players()[0];
  expect(player.props.uri).toBe(mockReels[1].videoUrl);
  mockIntroReel = {
    ...mockReels[1], id: 'published-clip', posterUrl: '', title: '',
    authorProfile: { type: 'business', id: 'two' },
    reportTarget: { kind: 'content_post', id: 'published-clip' },
    bookTarget: { entityType: 'product', entityId: 'product-1' },
    videoUrl: `${mockReels[1].videoUrl}?signature=latest`,
  };
  update();
  expect(players()[0]).toBe(player);
  expect(player.props.uri).toBe(mockReels[1].videoUrl);
  press('Clip comments, 0');
  expect(mockComments.openComments).toHaveBeenCalledWith(expect.objectContaining({ contentId: 'published-clip' }));
  press('Buy product');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('ProductDetail', { productId: 'product-1' });
  for (const label of ['Search', 'Coins', 'Create Reel']) {
    expect(tree.root.findAll(node => node.props.accessibilityLabel === label)).toHaveLength(0);
  }
  view(2);
  expect(players()[0].props.uri).toBe(mockReels[2].videoUrl);
  view(1);
  expect(players()[0].props.uri).toBe(mockReels[1].videoUrl);
  press('Back to provider list');
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
});

it('retains a paused decoder through visibility gaps and replaces it on a new page', async () => {
  await render();
  expect(players()).toHaveLength(0);
  view(0);
  expect(players()).toHaveLength(1);
  expect(players()[0].props.uri).toBe(mockReels[0].videoUrl);
  const decoder = players()[0];
  const staleProgress = players()[0].props.onPlaybackProgress;
  view(null);
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  view(0);
  expect(players()[0]).toBe(decoder);
  expect(players()[0].props.paused).toBe(false);
  view(1);
  expect(players()).toHaveLength(1);
  expect(players()[0].props.uri).toBe(mockReels[1].videoUrl);
  staleProgress(22, 30);
  expect(feedMediaMemory.get('clip:one').position).toBe(0);
});

it('keeps the prepared clip silent while the pager is moving and promotes it only at the settled offset', async () => {
  mockPreloadNetwork = true;
  await render();
  view(0);
  ready('one');
  const prepared = playerFor('two');

  pagerEvent('onScrollBeginDrag', 0);
  pagerEvent('onScroll', 0.9);
  view(1);
  expect(players().every(player => player.props.paused)).toBe(true);
  expect(playerFor('two')).toBe(prepared);

  pagerEvent('onScrollEndDrag', 0.9);
  view(1);
  expect(players().every(player => player.props.paused)).toBe(true);
  pagerEvent('onMomentumScrollEnd', 1);
  expect(players()).toEqual([prepared]);
  expect(prepared.props).toMatchObject({ preloading: false, paused: false });
});

it('returns a short drag to the same manually paused clip and ignores a stale settling event during reversal', async () => {
  await render();
  view(0);
  const first = playerFor('one');
  Renderer.act(() => first.props.onPausedChange(true));
  pagerEvent('onScrollBeginDrag', 0);
  pagerEvent('onScroll', 0.35);
  pagerEvent('onScrollEndDrag', 0.35);
  pagerEvent('onScroll', 0);
  Renderer.act(() => jest.advanceTimersByTime(200));
  expect(playerFor('one')).toBe(first);
  expect(first.props.paused).toBe(true);

  pagerEvent('onScrollBeginDrag', 0);
  pagerEvent('onScrollEndDrag', 0.4);
  pagerEvent('onScrollBeginDrag', 0.6);
  pagerEvent('onMomentumScrollEnd', 1);
  view(1);
  expect(players()).toEqual([first]);
  pagerEvent('onScrollEndDrag', 0.2);
  pagerEvent('onMomentumScrollEnd', 0);
  expect(players()).toEqual([first]);
  expect(first.props.paused).toBe(true);
});

it.each([2, 0])('commits one adjacent page even when native snaps back after a flick with velocity %s', async velocity => {
  const scrollToOffset = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
  await render();
  view(0);
  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScrollEndDrag', 0.29, velocity, 220);
  expect(players().every(player => player.props.paused)).toBe(true);
  pagerEvent('onMomentumScrollEnd', 0);
  expect(scrollToOffset).toHaveBeenCalledWith({
    offset: list().props.getItemLayout(undefined, 1).offset,
    animated: false,
  });
  expect(playerFor('two').props.paused).toBe(false);
});

it('repairs an interrupted native snap after motion stops away from the page boundary', async () => {
  const scrollToOffset = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
  await render();
  view(0);
  const first = playerFor('one');
  pagerEvent('onScrollBeginDrag', 0);
  pagerEvent('onScrollEndDrag', 0.38);
  Renderer.act(() => jest.advanceTimersByTime(299));
  expect(first.props.paused).toBe(true);
  expect(scrollToOffset).not.toHaveBeenCalled();
  Renderer.act(() => jest.advanceTimersByTime(1));
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
  expect(playerFor('one')).toBe(first);
  expect(first.props.paused).toBe(false);
});

it('keeps sound preference across clips and restores per-Clip manual pause and position', async () => {
  await render();
  view(0);
  Renderer.act(() => {
    players()[0].props.onMutedChange(true);
    players()[0].props.onPlaybackProgress(3, 30);
    players()[0].props.onPausedChange(true);
  });
  view(1);
  expect(players()[0].props.muted).toBe(true);
  expect(players()[0].props.paused).toBe(false);
  view(0);
  expect(players()[0].props.muted).toBe(true);
  expect(players()[0].props.paused).toBe(true);
  expect(players()[0].props.initialPositionSeconds).toBe(3);
});

it('prepares at most one adjacent decoder after the current first frame and promotes it without a remount', async () => {
  mockPreloadNetwork = true;
  await render();
  view(0);
  expect(players()).toHaveLength(1);
  ready('one');
  expect(players()).toHaveLength(2);
  const prepared = playerFor('two');
  expect(prepared.props).toMatchObject({ preloading: true, paused: true, controlsEnabled: false });
  view(null);
  expect(players().every(player => player.props.paused)).toBe(true);
  view(1);
  expect(players()).toHaveLength(1);
  expect(playerFor('two')).toBe(prepared);
  expect(prepared.props).toMatchObject({ preloading: false, paused: false, controlsEnabled: true });
  ready('two', true);
  expect(playerFor('three').props.preloading).toBe(true);
  Renderer.act(() => prepared.props.onBufferingChange(true));
  expect(players()).toEqual([prepared]);
  Renderer.act(() => prepared.props.onBufferingChange(false));
  expect(players()).toHaveLength(2);
  mockFocused = false;
  update();
  expect(players()).toEqual([prepared]);
  expect(prepared.props.paused).toBe(true);
  mockFocused = true;
  mockPreloadNetwork = false;
  update();
  expect(players()).toEqual([prepared]);
  expect(prepared.props.paused).toBe(false);
});

it('drops stale preparations on a fast jump and warms the previous clip after a reverse swipe', async () => {
  mockPreloadNetwork = true;
  await render();
  view(0);
  ready('one');
  const stale = playerFor('two');
  view(2);
  expect(players()).toHaveLength(1);
  expect(players()).not.toContain(stale);
  view(1);
  ready('two');
  expect(players()).toHaveLength(2);
  expect(playerFor('one').props.preloading).toBe(true);
});

it('promotes the canonical warmed player when the feed wraps', async () => {
  mockPreloadNetwork = true;
  const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => {});
  await render();
  view(2);
  ready('three');
  const prepared = playerFor('one');
  expect(prepared.props.preloading).toBe(true);
  expect(players()).toHaveLength(2);
  view(3);
  expect(players().every(player => player.props.paused)).toBe(true);
  Renderer.act(() => jest.runOnlyPendingTimers());
  expect(scrollToIndex).toHaveBeenCalledWith({ index: 0, animated: false });
  view(0);
  expect(players()).toEqual([prepared]);
  expect(prepared.props).toMatchObject({ preloading: false, paused: false });
});

it('coalesces double-tap Likes and retains the active player, source, mute and position through Like and Save', async () => {
  let confirm!: (result: { liked: boolean; likeCount: number }) => void;
  mockSetContentPostLike.mockReturnValueOnce(new Promise(resolve => { confirm = resolve; }));
  mockQuery.data = { pages: [{ items: mockReels.map(item => ({
    ...item, reportTarget: { kind: 'content_post', id: `like-playback-${item.id}` },
  })) }] };
  await render();
  view(0);
  const decoder = players()[0];
  Renderer.act(() => {
    decoder.props.onMutedChange(true);
    decoder.props.onPlaybackProgress(4, 30);
  });
  Renderer.act(() => {
    decoder.props.onMediaDoubleTap();
    decoder.props.onMediaDoubleTap();
  });
  expect(mockSetContentPostLike).toHaveBeenCalledTimes(1);
  expect(mockSetContentPostLike).toHaveBeenCalledWith('like-playback-one', true, undefined);
  expect(players()[0]).toBe(decoder);
  await Renderer.act(async () => { confirm({ liked: true, likeCount: 1 }); });
  Renderer.act(() => decoder.props.onMediaDoubleTap());
  expect(mockSetContentPostLike).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Unlike clip, 1 like' }).length).toBeGreaterThan(0);
  expect(tree.root.findAllByType(IconButton).find(button => button.props.accessibilityLabel === 'Unlike clip, 1 like')?.props).toMatchObject({ filled: true, color: palette.like, countColor: palette.white });
  expect(players()[0]).toBe(decoder);
  press('Save Clip');
  expect(mockSaveClip).toHaveBeenCalledWith({ id: 'like-playback-one', saved: true, previousSaved: false }, expect.any(Object));
  mockSavedClip = true;
  update();
  expect(players()[0]).toBe(decoder);
  expect(decoder.props).toMatchObject({ uri: mockReels[0].videoUrl, paused: false, muted: true, initialPositionSeconds: 4 });
});

it('pauses the retained player for tab blur, app background, comments and the assistant', async () => {
  await render();
  view(0);
  const decoder = players()[0];
  mockFocused = false;
  update();
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  mockFocused = true;
  update();
  expect(players()).toHaveLength(1);
  Renderer.act(() => appStateChanged('background'));
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  Renderer.act(() => appStateChanged('active'));
  expect(players()).toHaveLength(1);
  expect(players()[0]).toBe(decoder);
  mockComments.open = true; // Even partial comments with playbackActive=true cover the feed.
  update();
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  mockComments.open = false;
  mockComments.closing = true;
  update();
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  mockComments.closing = false;
  mockAssistantOpen = true;
  update();
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  mockAssistantOpen = false;
  update();
  expect(players()).toHaveLength(1);
  expect(players()[0]).toBe(decoder);
  expect(players()[0].props.paused).toBe(false);
});

it('pauses throughout the more menu, report sheet and native caption alert', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render();
  view(0);
  press('More options');
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  Renderer.act(() => tree.root.findByType(ClipMoreSheet).props.onAction('report'));
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  expect(tree.root.findByType(GuidedReportVideoSheet).props.visible).toBe(true);
  Renderer.act(() => tree.root.findByType(GuidedReportVideoSheet).props.onClose());
  expect(players()).toHaveLength(1);
  press('More options');
  Renderer.act(() => tree.root.findByType(ClipMoreSheet).props.onAction('caption'));
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  Renderer.act(() => alert.mock.calls[0][2]![0].onPress!());
  expect(players()).toHaveLength(1);
});

it('opens the Knock recipient picker and resumes the same Clip after external sharing', async () => {
  const publicClip = {
    ...mockReels[0],
    contentMetadata: { visibility: 'public' },
    authorProfile: { type: 'user', id: 'profile-1' },
  };
  mockProfile = { isPrivate: false };
  mockQuery.data = { pages: [{ items: [publicClip, ...mockReels.slice(1)] }] };
  let dismiss!: () => void;
  jest.spyOn(Share, 'share').mockImplementation(() => new Promise(resolve => {
    dismiss = () => resolve({ action: Share.dismissedAction });
  }));
  await render();
  view(0);
  const decoder = players()[0];
  press('Share clip');
  const sheet = tree.root.findByType(KnockShareSheet);
  expect(sheet.props.item).toEqual({ kind: 'clip', id: 'one' });
  expect(sheet.props.shareLink).toBe('https://anticlock.online/reels/one');
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  await Renderer.act(async () => {
    void sheet.props.onShareExternally();
    sheet.props.onClose();
  });
  await Renderer.act(async () => dismiss());
  expect(players()).toHaveLength(1);
  expect(players()[0]).toBe(decoder);
  expect(decoder.props.paused).toBe(false);
});

it.each([
  ['followers', false],
  ['public', true],
  ['public', undefined],
])('keeps Knock sharing available for %s clips with publisher privacy %s and hides external actions', async (visibility, isPrivate) => {
  const restrictedClip = {
    ...mockReels[0],
    contentMetadata: { visibility },
    authorProfile: { type: 'user', id: 'profile-1' },
  };
  mockProfile = { isPrivate };
  mockQuery.data = { pages: [{ items: [restrictedClip, ...mockReels.slice(1)] }] };
  await render();
  view(0);
  press('Share clip');
  const sheet = tree.root.findByType(KnockShareSheet);
  expect(sheet.props.item).toEqual({ kind: 'clip', id: 'one' });
  expect(sheet.props.shareLink).toBeUndefined();
  expect(sheet.props.onShareExternally).toBeUndefined();
});

it.each([
  ['public', 'https://site.anticlock.online/promotions/deal'],
  ['followers', undefined],
])('uses the published promotion URL only for a %s promotional clip', async (visibility, expectedLink) => {
  const promo = {
    ...mockReels[0],
    contentMetadata: { visibility },
    promotion: { id: 'deal', shareUrl: 'https://site.anticlock.online/promotions/deal', active: false },
  };
  mockQuery.data = { pages: [{ items: [promo, ...mockReels.slice(1)] }] };
  await render();
  view(0);
  press('Share clip');
  expect(tree.root.findByType(KnockShareSheet).props.shareLink).toBe(expectedLink);
});

it('resumes an unchanged first row after refresh without requiring a new viewability event', async () => {
  let finish!: () => void;
  mockQuery.refetch.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve(undefined);
  }));
  await render();
  view(0);
  let refresh: Promise<void>;
  Renderer.act(() => { refresh = list().props.refreshControl.props.onRefresh(); });
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  await Renderer.act(async () => { finish(); await refresh; });
  expect(players()).toHaveLength(1);
  expect(players()[0].props.uri).toBe(mockReels[0].videoUrl);
});

it('keeps pagination on the same owner and rejects displaced rows after refresh or removal', async () => {
  mockQuery.data = { pages: [{ items: mockReels.slice(0, 2) }] };
  await render();
  view(1);
  mockQuery.data = { pages: [{ items: mockReels.slice(0, 2) }, { items: [mockReels[2]] }] };
  update();
  expect(players()).toHaveLength(1);
  expect(players()[0].props.uri).toBe(mockReels[1].videoUrl);
  const displacedToken = { index: 1, key: 'clip:two', isViewable: true };
  const newClip = { ...mockReels[0], id: 'new', videoUrl: 'https://cdn.test/new.mp4' };
  mockQuery.data = { pages: [{ items: [newClip, ...mockReels] }] };
  update();
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  Renderer.act(() => list().props.onViewableItemsChanged({ viewableItems: [displacedToken] }));
  expect(players()).toHaveLength(1);
  expect(players()[0].props.paused).toBe(true);
  view(2);
  expect(players()[0].props.uri).toBe(mockReels[1].videoUrl);
  mockQuery.data = { pages: [{ items: [newClip] }] };
  update();
  expect(players()).toHaveLength(0);
  view(0);
  expect(players()).toHaveLength(1);
  expect(players()[0].props.uri).toBe(newClip.videoUrl);
});


test.each(['following', 'requested', 'not_following'])('relationship UI %s updates keep the same playing decoder and saved media state', async status => {
  const item = { ...mockReels[0], authorProfile: { id: 'creator', type: 'user' } };
  mockQuery.data = { pages: [{ items: [item, ...mockReels.slice(1)] }] };
  mockProfile = { relationship: { canFollow: true, followStatus: 'not_following' }, publisher: { displayName: item.author, avatarUrl: 'https://cdn.test/current-avatar.jpg' } };
  await render(); view(0);
  const decoder = players()[0];
  Renderer.act(() => { decoder.props.onPlaybackProgress(12, 30); decoder.props.onMutedChange(true); });
  press(`Follow ${item.author}`);
  expect(mockFollow).toHaveBeenCalledWith('follow', expect.any(Object));
  mockProfile = { ...mockProfile, relationship: { ...mockProfile.relationship, followStatus: status } };
  update();
  expect(players()[0]).toBe(decoder);
  expect(players()[0].props.uri).toBe(item.videoUrl);
  expect(players()[0].props.paused).toBe(false);
  expect(players()[0].props.muted).toBe(true);
  expect(feedMediaMemory.get('clip:one').position).toBe(12);
});
