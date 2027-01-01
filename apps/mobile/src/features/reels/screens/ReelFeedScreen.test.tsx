jest.mock('react-native-reanimated', () => ({
  ...require('@/test/componentMocks').reanimatedModule,
  useSharedValue: (value: unknown) => require('react').useRef({ value }).current,
}));
jest.mock('react-native-gesture-handler', () => ({
  Gesture: { Native: () => ({ shouldCancelWhenOutside: () => ({}) }) },
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/shared/api/clipSaves', () => ({ useSetClipSavedMutation: () => ({ mutate: mockSaveClip, isPending: false }), useClipSaveStatus: (_id: string, fallback: boolean) => ({ data: { saved: mockSavedClip ?? fallback } }) }));
import React from 'react';
import Renderer from 'react-test-renderer';
import { AppState, Dimensions, Image, ScrollView, VirtualizedList, Platform, Share, StyleSheet, Text } from 'react-native';
import { ReelFeedScreen, ReelViewerBackHeader } from './ReelFeedScreen';
import { ClipsTabScreen, FlashVideosScreen, ProfileClipsScreen, ProviderVideosScreen, SearchVideosScreen } from './ReelViewerScreens';
import { PortalHost } from 'react-native-teleport';
import { VideoPlayer } from '@/features/video/components/VideoPlayer';
import { ClipSeekBar } from '@/features/reels/components/ClipSeekBar';
import { IconButton } from '@/shared/components/IconButton';
import { CaptionPreview } from '@/shared/components/CaptionPreview';
import { LikesAndViewsSheet } from '@/shared/components/engagement/LikesAndViewsSheet';
import { GlassActionDialog } from '@/shared/components/GlassActionDialog';
import { KnockShareSheet } from '@/features/messages/components/KnockShareSheet';
import { palette } from '@/shared/theme/colors';
import { ClipMoreSheet } from '../components/ClipMoreSheet';
import { GuidedReportVideoSheet } from '../components/GuidedReportVideoSheet';
import { feedMediaMemory } from '@/features/video/playback/feedMediaMemory';
import { beginFlashVideoHandoff, flashVideoHostName, releaseFlashVideoOwner, useFlashVideoHandoff } from '@/features/flash/flashVideoHandoff';
import type { RootStackParamList } from '@/shared/navigation/types';
import type { ReelItem } from '@/shared/types';
import { PressableScale } from '@/shared/components/PressableScale';

let mockFocused = true;
let mockPreloadNetwork = false;
let mockNativeSwipePreview = false;
let mockSharedClip: ReelItem | undefined;
let mockFlashVideos: RootStackParamList['FlashVideos'] | undefined;
let mockProfile: any;
const mockFollow = jest.fn();
const mockSetContentPostLike = jest.fn();
const mockTrack = jest.fn();
let mockTelemetryPreferences = { analytics: true, crashReports: false };
const mockSaveClip = jest.fn();
let mockSavedClip: boolean | undefined;
let mockAssistantOpen = false;
let mockProfileClips: RootStackParamList['ProfileClips'] | undefined;
let mockProviderVideos: RootStackParamList['ProviderVideos'] | undefined;
let mockSearchVideos: RootStackParamList['SearchVideos'] | undefined;
const mockDiscoveryPosts = jest.fn();
let mockIntroReel: ReelItem | undefined;
const mockProfileClipQuery = jest.fn();
const mockComments = {
  open: false,
  closing: false,
  playbackActive: true,
  hostKey: undefined as string | undefined,
  postDetails: undefined as object | undefined,
  clipPreviewProgress: null as { value: number } | null,
  openComments: jest.fn(),
  completeClose: jest.fn(),
};
const mockReels = ['one', 'two', 'three'].map(id => ({
  id, author: id, caption: id, videoUrl: `https://cdn.test/${id}.mp4`,
  posterUrl: '',
  likeCount: 0, commentCount: 0,
}));
const mockQuery = {
  data: { pages: [{ items: mockReels }] }, hasNextPage: false,
  isFetchingNextPage: false, isLoading: false, isSuccess: true,
  refetch: jest.fn().mockResolvedValue(undefined), fetchNextPage: jest.fn(),
};
const mockNavigation = {
  navigate: jest.fn(), goBack: jest.fn(), dispatch: jest.fn(), isFocused: () => mockFocused,
  getState: () => ({ type: 'stack', key: 'root-stack', index: 1, routes: [
    { key: 'origin', name: mockSearchVideos ? 'Search' : mockProfileClips ? 'Profile' : mockProviderVideos ? 'BusinessProfile' : 'Main',
      state: !mockSearchVideos && !mockProfileClips && !mockProviderVideos ? { index: 0, routes: [{ name: 'Flash' }] } : undefined },
    { key: 'viewer', name: 'FlashVideos' },
  ] }),
};
const mockLive = { pending: [], showPending: jest.fn(), revealClip: jest.fn() };
const mockCommentCounts = {};
jest.mock('@react-navigation/native', () => ({
  StackActions: jest.requireActual('@react-navigation/routers').StackActions,
  useNavigation: () => mockNavigation,
  useRoute: () => mockSearchVideos ? { key: 'search-videos', name: 'SearchVideos', params: mockSearchVideos }
    : mockFlashVideos ? { key: 'flash-videos', name: 'FlashVideos', params: mockFlashVideos } : mockSharedClip ? { key: 'shared-clip', name: 'SharedClip', params: { clipId: mockSharedClip.id, viewer: { type: 'personal', id: 'viewer' } } }
    : mockProviderVideos ? { key: 'provider-videos', name: 'ProviderVideos', params: mockProviderVideos }
    : mockProfileClips ? { key: 'profile-clips', name: 'ProfileClips', params: mockProfileClips } : { key: 'play-feed', name: 'PlayFeed' },
  useIsFocused: () => mockFocused,
  usePreventRemove: jest.fn(),
  useFocusEffect: (callback: () => unknown) => require('react').useEffect(callback, [callback]),
}));
jest.mock('./useClipPreload', () => ({ useClipPreload: (enabled: boolean) => enabled && mockPreloadNetwork }));
jest.mock('./AndroidClipSwipePreview', () => ({
  get AndroidClipSwipePreview() { return mockNativeSwipePreview ? 'AndroidClipSwipePreview' : null; },
}));
jest.mock('../sharedClipPlayback', () => ({ useSharedClipPlayback: () => mockSharedClip, useSharedClipRefresh: () => undefined }));
jest.mock('@/features/messages/chatRichModel', () => ({ loadSharedKnockPost: jest.fn() }));
jest.mock('@/features/messages/useSharedKnockPost', () => ({ isSharedPostUnavailable: () => false }));
jest.mock('@/features/messages/components/KnockShareSheet', () => ({ KnockShareSheet: () => null }));
jest.mock('@/features/video/components/VideoPlayer', () => ({ VideoPlayer: () => null }));
jest.mock('react-native-teleport', () => ({ PortalHost: () => null }));
jest.mock('@/features/reels/components/ClipSeekBar', () => ({ ClipSeekBar: () => null }));
jest.mock('@/features/reels/components/ClipPollDialog', () => ({ ClipPollDialog: () => null }));
jest.mock('@/shared/components/engagement/LikesAndViewsSheet', () => ({ LikesAndViewsSheet: () => null }));
jest.mock('../components/ClipMoreSheet', () => ({ ClipMoreSheet: () => null }));
jest.mock('../components/GuidedReportVideoSheet', () => ({ GuidedReportVideoSheet: () => null }));
jest.mock('@/shared/components/GlassActionDialog', () => ({ GlassActionDialog: () => null }));
jest.mock('@/features/assistant/store/assistantStore', () => ({
  useAssistantStore: (select: any) => select({ open: mockAssistantOpen }),
}));
jest.mock('@/shared/store/commentsSheetStore', () => ({
  getClipDetailsSheetTop: jest.requireActual('@/shared/store/commentsSheetStore').getClipDetailsSheetTop,
  getCommentsPreviewFrame: jest.requireActual('@/shared/store/commentsSheetStore').getCommentsPreviewFrame,
  useCommentsSheetStore: Object.assign((select: any) => select(mockComments), {
    getState: () => mockComments,
  }),
}));
jest.mock('@/shared/services/engagementRepository', () => ({
  useEngagementStore: (select: any) => select({ commentCounts: mockCommentCounts }),
}));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('react-native-safe-area-context', () => ({
  ...require('@/test/componentMocks').safeAreaModule,
  SafeAreaProvider: require('react-native').View,
}));
jest.mock('react-native-svg', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: View, Defs: View, LinearGradient: View, Rect: View, Stop: View };
});
jest.mock('@/shared/navigation/businessNavigation', () => ({ navigateToProfile: jest.fn() }));
jest.mock('@/shared/navigation/tabBarInset', () => ({ useTabBarTopInset: () => 82, CLIP_SEEK_TAB_GAP: 6, CLIP_SEEK_TOUCH_HEIGHT: 44 }));
jest.mock('@/shared/navigation/CommentsBottomSheetHost', () => ({ CommentsBottomSheetHost: () => null }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
jest.mock('@/shared/services/auth/authService', () => ({ readStoredSession: jest.fn() }));
jest.mock('@/shared/api/hooks', () => ({
  mapApiProfileClipToItem: jest.requireActual('@/shared/api/hooks').mapApiProfileClipToItem,
  useReelsQuery: () => mockQuery,
  useProviderCategoryClipsQuery: () => mockQuery,
  useProfileClipReelsQuery: (...args: unknown[]) => mockProfileClipQuery(...args),
  useProviderIntroReelQuery: (id?: string) => ({ data: mockIntroReel?.authorProfile?.id === id ? mockIntroReel : undefined }),
  deleteContentClip: jest.fn(),
}));
jest.mock('@/features/flash/useDiscoverySearch', () => ({ useDiscoveryPosts: (...args: unknown[]) => mockDiscoveryPosts(...args) }));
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
jest.mock('@/shared/analytics', () => ({
  track: (...args: unknown[]) => mockTrack(...args),
  getTelemetryPreferences: () => mockTelemetryPreferences,
  subscribeTelemetryPreferences: () => () => undefined,
}));
jest.mock('@/shared/api/contentEngagement', () => ({
  recordContentClipView: () => Promise.resolve(), recordContentFlashView: () => Promise.resolve(),
  setContentPostLike: (...args: unknown[]) => mockSetContentPostLike(...args),
}));

let tree: Renderer.ReactTestRenderer;
let appStateChanged: (state: string) => void;
const players = () => tree.root.findAllByType(VideoPlayer);
const playerFor = (id: string) => players().find(player => player.props.uri === `https://cdn.test/${id}.mp4`)!;
const list = () => tree.root.findByType(VirtualizedList);
function TestViewer() {
  if (mockSearchVideos) return <SearchVideosScreen />;
  if (mockFlashVideos) return <FlashVideosScreen />;
  if (mockProfileClips) return <ProfileClipsScreen />;
  if (mockProviderVideos) return <ProviderVideosScreen />;
  if (mockSharedClip) return <ReelFeedScreen header={
    <ReelViewerBackHeader accessibilityLabel="Back to conversation" onPress={mockNavigation.goBack} />
  } />;
  return <ClipsTabScreen />;
}
const pages = () => {
  const { data, getItem, getItemCount } = list().props;
  return Array.from({ length: getItemCount(data) }, (_, index) => getItem(data, index));
};
async function render() {
  await Renderer.act(async () => { tree = Renderer.create(<TestViewer />); });
}
function update() {
  Renderer.act(() => tree.update(<TestViewer />));
}
function view(index: number | null) {
  Renderer.act(() => {
    const entries = pages();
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
function syncVirtualWindow(index: number, timeStamp: number) {
  const height = list().props.getItemLayout(undefined, 0).length;
  const scroll = list().findByType(ScrollView);
  const contentHeight = height * pages().length;
  Renderer.act(() => {
    scroll.props.onLayout({ nativeEvent: { layout: { width: 390, height } } });
    scroll.props.onContentSizeChange(390, contentHeight);
    scroll.props.onScroll({
      timeStamp,
      nativeEvent: {
        contentOffset: { x: 0, y: height * index },
        contentSize: { width: 390, height: contentHeight },
        layoutMeasurement: { width: 390, height },
      },
    });
    jest.advanceTimersByTime(60);
  });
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
  mockNativeSwipePreview = false;
  mockFocused = true;
  mockPreloadNetwork = false;
  mockSharedClip = undefined;
  mockFlashVideos = undefined;
  mockProfile = undefined;
  mockFollow.mockReset();
  mockSetContentPostLike.mockReset();
  mockTrack.mockClear();
  mockTelemetryPreferences = { analytics: true, crashReports: false };
  mockSaveClip.mockReset();
  mockSavedClip = undefined;
  mockAssistantOpen = false;
  mockProfileClips = undefined;
  mockProviderVideos = undefined;
  mockSearchVideos = undefined;
  mockDiscoveryPosts.mockReset();
  mockIntroReel = undefined;
  mockProfileClipQuery.mockReset().mockReturnValue({ data: [] });
  mockNavigation.goBack.mockClear();
  mockNavigation.navigate.mockClear();
  mockComments.openComments.mockReset();
  mockComments.completeClose.mockReset();
  mockComments.open = false;
  mockComments.closing = false;
  mockComments.playbackActive = true;
  mockComments.hostKey = undefined;
  mockComments.postDetails = undefined;
  mockComments.clipPreviewProgress = null;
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
  press('Search Clips');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('Search');
  press('Create Reel');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('ClipComposer');
  press('Follow one');
  expect(mockFollow).toHaveBeenCalledWith('follow', expect.any(Object));
  expect(playerFor('one').props.centeredControls).toBe(true);
});

it('fills the space beneath the Clips video with a non-interactive blurred backdrop', async () => {
  mockQuery.data = { pages: [{ items: [{ ...mockReels[0], posterUrl: 'https://cdn.test/poster.jpg' }] }] };
  await render();
  view(0);
  const mediaHeight = list().props.getItemLayout(undefined, 0).length - 82;
  Renderer.act(() => playerFor('one').props.onVideoDimensions(Dimensions.get('window').width, mediaHeight * 0.9));
  const backdrop = tree.root.findAll(node => node.props.testID === 'clip-bottom-blur')[0];
  expect(backdrop.props.pointerEvents).toBe('none');
  expect(StyleSheet.flatten(backdrop.props.style)).toMatchObject({ bottom: 0, height: 82 });
  const image = backdrop.findByType(Image);
  expect(image.props.source.uri).toBe('https://cdn.test/poster.jpg');
  expect(image.props.blurRadius).toBe(24);
  expect(playerFor('one').props.resizeMode).toBe('contain');
  const seekBar = tree.root.findAllByType(ClipSeekBar).find(bar => bar.props.active);
  expect(StyleSheet.flatten(seekBar?.props.style)?.bottom).toBe(88);
  Renderer.act(() => playerFor('one').props.onVideoDimensions(1920, 1080));
  expect(tree.root.findAll(node => node.props.testID === 'clip-bottom-blur')).toHaveLength(0);
  Renderer.act(() => playerFor('one').props.onVideoDimensions(Dimensions.get('window').width, mediaHeight));
  expect(tree.root.findAll(node => node.props.testID === 'clip-bottom-blur')).toHaveLength(0);
});

it('hides Create Reel only after a swipe changes clips and restores it on a player tap or tab return', async () => {
  await render();
  view(0);
  const hasCreate = () => tree.root.findAllByType(IconButton)
    .some(button => button.props.accessibilityLabel === 'Create Reel');

  expect(hasCreate()).toBe(true);
  pagerEvent('onScrollBeginDrag', 0);
  pagerEvent('onScrollEndDrag', 0.2);
  pagerEvent('onMomentumScrollEnd', 0);
  expect(hasCreate()).toBe(true);

  pagerEvent('onScrollBeginDrag', 0);
  pagerEvent('onScrollEndDrag', 0.8);
  pagerEvent('onMomentumScrollEnd', 1);
  expect(hasCreate()).toBe(false);
  Renderer.act(() => playerFor('two').props.onMediaPress());
  expect(hasCreate()).toBe(true);

  pagerEvent('onScrollBeginDrag', 1);
  pagerEvent('onScrollEndDrag', 1.8);
  pagerEvent('onMomentumScrollEnd', 2);
  expect(hasCreate()).toBe(false);
  mockFocused = false;
  update();
  mockFocused = true;
  update();
  expect(hasCreate()).toBe(true);
  press('Create Reel');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('ClipComposer');
});

it('uses the Clips pager, seek controls, and back action for Flash video attachments', async () => {
  const first = { ...mockReels[0], title: '', posterUrl: '', id: 'flash-post', activeFlashVideoId: 'first', sourceFormat: 'flash' as const };
  const second = { ...first, activeFlashVideoId: 'second', videoUrl: mockReels[1].videoUrl };
  mockFlashVideos = { reels: [first, second], initialIndex: 1 };
  await render();
  expect(list().props.initialScrollIndex).toBe(1);
  expect(pages()).toHaveLength(2);
  expect(pages()[0].key).not.toBe(pages()[1].key);
  view(1);
  expect(players().some(player => player.props.uri === second.videoUrl && !player.props.paused)).toBe(true);
  const seekBar = tree.root.findAllByType(ClipSeekBar).find(bar => bar.props.active);
  expect(StyleSheet.flatten(seekBar?.props.style)?.bottom).toBe(14);
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Create Reel' })).toHaveLength(0);
  press('Back to Flash');
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'POP', target: 'root-stack', payload: { count: 1 } }));
});

it('uses the transferred Flash surface and pauses it when paging away', async () => {
  const first = { ...mockReels[0], title: '', posterUrl: '', activeFlashVideoId: 'first', sourceFormat: 'flash' as const };
  const second = { ...first, ...mockReels[1], activeFlashVideoId: 'second' };
  const ownerId = 'inline-flash-item';
  const mediaKey = 'flash:one:first';
  const handoffId = beginFlashVideoHandoff({ ownerId, mediaKey, uri: first.videoUrl, wasActive: true });
  if (!handoffId) throw new Error('Could not start Flash video handoff');
  const fullscreen = () => useFlashVideoHandoff.getState().transfer?.fullscreen;

  try {
    mockFlashVideos = { reels: [first, second], initialIndex: 0, handoffId };
    feedMediaMemory.update(mediaKey, { position: 3 });
    await render();
    expect(tree.root.findByType(PortalHost).props.name).toBe(flashVideoHostName(handoffId));
    expect(fullscreen()?.resizeMode).toBe('contain');
    expect(fullscreen()?.paused).toBe(false);
    expect(players()).toHaveLength(0);

    pagerEvent('onScrollBeginDrag', 0);
    expect(fullscreen()?.paused).toBe(true);
    pagerEvent('onScrollEndDrag', 0.8);
    pagerEvent('onMomentumScrollEnd', 1);
    expect(fullscreen()?.controlsEnabled).toBe(false);
    expect(playerFor('two').props.paused).toBe(false);
    expect(playerFor('two').props.resizeMode).toBe('contain');

    pagerEvent('onScrollBeginDrag', 1);
    pagerEvent('onScrollEndDrag', 0.2);
    pagerEvent('onMomentumScrollEnd', 0);
    expect(fullscreen()?.paused).toBe(false);
    expect(fullscreen()?.seekControllerId).toBe(pages()[0].key);
    expect(playerFor('one')).toBeUndefined();
    Renderer.act(() => fullscreen()?.onPlaybackProgress?.(8, 20));
    expect(feedMediaMemory.get(mediaKey).position).toBe(8);
    Renderer.act(() => fullscreen()?.onMutedChange?.(true));
    expect(fullscreen()?.muted).toBe(true);
    mockComments.open = true;
    update();
    expect(fullscreen()?.paused).toBe(true);
    mockComments.open = false;
    update();
    expect(fullscreen()?.paused).toBe(false);

    Renderer.act(() => releaseFlashVideoOwner(ownerId));
    expect(tree.root.findAllByType(PortalHost)).toHaveLength(0);
    expect(playerFor('one').props.initialPositionSeconds).toBe(8);
  } finally {
    Renderer.act(() => releaseFlashVideoOwner(ownerId));
  }
});

it('opens the exact validated Clip from Messages with Back and without unrelated feed items or creation controls', async () => {
  mockSharedClip = { ...mockReels[1], title: '', posterUrl: '' };
  await render();
  expect(pages()).toHaveLength(1);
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
  const scrollToIndex = jest.spyOn(VirtualizedList.prototype, 'scrollToIndex').mockImplementation(() => {});
  await render();
  Renderer.act(() => jest.runOnlyPendingTimers());
  expect(mockProfileClipQuery).toHaveBeenCalledWith('personal', 'profile-1', undefined);
  expect(scrollToIndex).toHaveBeenCalledWith({ index: 1, animated: false });
  expect(list().props.pagingEnabled).toBe(true);
  expect(pages().map((entry: { reel: { id: string } }) => entry.reel.id)).toEqual(['profile-first', 'two', 'three']);
  view(1);
  expect(players()[0].props.uri).toBe(mockReels[1].videoUrl);
  view(2);
  expect(players()[0].props.uri).toBe(mockReels[2].videoUrl);
  expect(tree.root.findAll(node => node.props.accessibilityLabel === 'Search')).toHaveLength(0);
  press('Back to profile');
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'POP', target: 'root-stack', payload: { count: 1 } }));
});

it.each(['clips', 'flash'])('shows Book above the creator in %s and opens the linked booking destination', async surface => {
  const clip = { ...mockReels[0], title: '', posterUrl: '', bookTarget: { entityType: 'event' as const, entityId: 'event-1' } };
  mockQuery.data = { pages: [{ items: [clip] }] };
  if (surface === 'flash') mockFlashVideos = { reels: [clip], initialIndex: 0 };
  await render();
  view(0);

  const labels = tree.root.findAllByType(PressableScale).map(node => node.props.accessibilityLabel);
  expect(labels.filter(label => label === 'Book with business' || label === 'Open one profile'))
    .toEqual(['Book with business', 'Open one profile']);
  press('Book with business');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('EventDetail', { eventId: 'event-1' });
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
  expect(mockComments.openComments).toHaveBeenCalledWith(expect.objectContaining({
    contentId: 'published-clip',
    hostKey: 'provider-videos',
  }));
  press('Buy product');
  expect(mockNavigation.navigate).toHaveBeenCalledWith('ProductDetail', { productId: 'product-1' });
  for (const label of ['Search', 'Coins', 'Create Reel']) {
    expect(tree.root.findAll(node => node.props.accessibilityLabel === label)).toHaveLength(0);
  }
  view(2);
  expect(players()[0].props.uri).toBe(mockReels[2].videoUrl);
  view(1);
  expect(players()[0].props.uri).toBe(mockReels[1].videoUrl);
  press('Back to profile');
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'POP', target: 'root-stack', payload: { count: 1 } }));
  mockComments.hostKey = 'provider-videos';
  mockComments.open = true;
  mockFocused = false;
  update();
  expect(mockComments.completeClose).toHaveBeenCalledTimes(1);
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

it('previews a likely destination during motion and promotes the same player at the settled offset', async () => {
  mockPreloadNetwork = true;
  await render();
  view(0);
  ready('one');
  const prepared = playerFor('two');
  expect(prepared.props.showPreparedFrame).toBe(true);

  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScroll', 0.43, undefined, 225);
  view(1);
  expect(players().every(player => player.props.paused)).toBe(true);
  expect(playerFor('two')).toBe(prepared);
  expect(prepared.props).toMatchObject({
    previewPlayback: { session: 1, maxSeconds: 0.22 }, preloading: true, controlsEnabled: false,
  });

  pagerEvent('onScrollEndDrag', 0.9, 1, 250);
  view(1);
  expect(players().every(player => player.props.paused)).toBe(true);
  pagerEvent('onMomentumScrollEnd', 1, undefined, 420);
  expect(players()).toEqual([prepared]);
  expect(prepared.props).toMatchObject({ preloading: false, paused: false, previewPlayback: undefined });
});

it('lets Android preview the adjacent surface and promotes it without a JS preview', async () => {
  mockNativeSwipePreview = true;
  mockPreloadNetwork = true;
  await render();
  view(0);
  ready('one');
  const prepared = playerFor('two');
  const nativePreview = () => tree.root.find(node => node.props.previewConfig?.activeId);
  expect(nativePreview().props.previewConfig).toEqual({ activeId: 'clip:one', targetId: 'clip:two', direction: 1, pageHeight: expect.any(Number) });
  expect(prepared.props.nativePreviewId).toBe('clip:two');

  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScroll', 0.43, undefined, 225);
  expect(prepared.props.previewPlayback).toBeUndefined();
  pagerEvent('onScrollEndDrag', 0.9, 1, 250);
  Renderer.act(() => nativePreview().props.onPageSettled({ nativeEvent: { offset: list().props.getItemLayout(undefined, 1).offset } }));

  expect(playerFor('two')).toBe(prepared);
  expect(prepared.props).toMatchObject({ paused: false, preloading: false });
  expect(nativePreview().props.previewConfig).toEqual({ activeId: 'clip:two', targetId: null, direction: 0, pageHeight: expect.any(Number) });
});

it('settles a Flash video page when Android emits scroll events without a native settlement event', async () => {
  mockNativeSwipePreview = true;
  mockPreloadNetwork = true;
  mockFlashVideos = {
    reels: mockReels.slice(0, 2).map(reel => ({
      ...reel, title: '', posterUrl: '', sourceFormat: 'flash', activeFlashVideoId: reel.id,
    })),
    initialIndex: 0,
  };
  await render();
  view(0);
  ready('one');

  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScroll', 0.6, undefined, 200);
  pagerEvent('onScrollEndDrag', 0.8, 1, 250);
  expect(players().every(player => player.props.paused)).toBe(true);

  pagerEvent('onScroll', 1, undefined, 350);
  Renderer.act(() => { jest.advanceTimersByTime(140); });
  expect(playerFor('two').props).toMatchObject({ paused: false, preloading: false });
  expect(players().filter(player => !player.props.paused)).toHaveLength(1);
});

it('keeps a halfway hold still and abandons a predicted preview when the drag reverses', async () => {
  mockPreloadNetwork = true;
  await render();
  view(0);
  ready('one');
  const next = playerFor('two');

  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScroll', 0.49, undefined, 650);
  Renderer.act(() => jest.advanceTimersByTime(1000));
  expect(next.props.previewPlayback).toBeUndefined();
  pagerEvent('onScroll', 0.5, undefined, 1420);
  pagerEvent('onScroll', 0.85, undefined, 1450);
  expect(next.props.previewPlayback?.session).toBe(1);
  pagerEvent('onScroll', 0.71, undefined, 1500);
  expect(next.props.previewPlayback).toBeUndefined();
  pagerEvent('onScrollEndDrag', 0.40, -1.2, 1560);
  pagerEvent('onMomentumScrollEnd', 0, undefined, 1650);
  expect(playerFor('one').props.paused).toBe(false);
  expect(next.props.previewPlayback).toBeUndefined();
});

it.each([100, 400])('uses recent scroll velocity when the drag ends at the same offset at %s ms', async releasedAt => {
  mockPreloadNetwork = true;
  await render();
  view(0);
  ready('one');
  const next = playerFor('two');

  pagerEvent('onScrollBeginDrag', 0, undefined, 30);
  pagerEvent('onScroll', 0.23, undefined, 90);
  expect(next.props.previewPlayback).toBeUndefined();
  pagerEvent('onScrollEndDrag', 0.23, 0, releasedAt);
  expect(next.props.previewPlayback?.session).toBe(releasedAt === 100 ? 1 : undefined);
});

it('ignores a delayed settlement from an older drag and gives playback to the page actually reached', async () => {
  mockPreloadNetwork = true;
  mockQuery.data = { pages: [{ items: ['one', 'two', 'three', 'four', 'five'].map(id => ({
    ...mockReels[0], id, videoUrl: `https://cdn.test/${id}.mp4`,
  })) }] };
  await render();
  view(0);
  ready('one');
  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScrollEndDrag', 0.6, 1, 180);
  expect(playerFor('two').props.previewPlayback?.session).toBe(1);

  pagerEvent('onScrollBeginDrag', 0.6, undefined, 240);
  pagerEvent('onScrollEndDrag', 0.95, 1, 300);
  pagerEvent('onMomentumScrollEnd', 1, undefined, 200);
  expect(playerFor('two').props.controlsEnabled).toBe(false);
  syncVirtualWindow(3, 460);
  pagerEvent('onMomentumScrollEnd', 3, undefined, 480);
  expect(players()).toHaveLength(1);
  expect(players()[0].props).toMatchObject({
    uri: 'https://cdn.test/four.mp4', paused: false, previewPlayback: undefined,
  });
});

it('does not arm an incoming clip during seek-bar scrubbing', async () => {
  mockPreloadNetwork = true;
  await render();
  view(0);
  ready('one');
  const seekBar = tree.root.findAllByType(ClipSeekBar).find(bar => bar.props.active)!;
  const store = seekBar.props.playbackStore.getState();
  store.registerSeekController(seekBar.props.clipId, {
    duration: 30, getPosition: () => 2, pauseForScrub: () => true, finishScrub: () => 4,
  });
  expect(store.beginScrub(seekBar.props.clipId)).toBe(true);
  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScroll', 0.8, undefined, 180);
  pagerEvent('onScrollEndDrag', 0.8, 2, 210);
  pagerEvent('onMomentumScrollEnd', 1, undefined, 260);
  expect(playerFor('two').props.previewPlayback).toBeUndefined();
  expect(playerFor('one').props.controlsEnabled).toBe(true);
});

it('keeps a cold incoming page on the loading path when preloading is unavailable', async () => {
  await render();
  view(0);
  ready('one');
  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScroll', 0.8, undefined, 180);
  pagerEvent('onScrollEndDrag', 0.8, 2, 210);
  expect(playerFor('two')).toBeUndefined();
  pagerEvent('onMomentumScrollEnd', 1, undefined, 260);
  expect(playerFor('two').props).toMatchObject({
    preloading: false, paused: false, previewPlayback: undefined,
  });
});

it('keeps the next video prepared while the current clip is paused and starts it on release at rest', async () => {
  mockPreloadNetwork = true;
  await render();
  view(0);
  ready('one');
  const prepared = playerFor('two');

  Renderer.act(() => playerFor('one').props.onPausedChange(true));
  expect(playerFor('two')).toBe(prepared);
  pagerEvent('onScrollBeginDrag', 0);
  pagerEvent('onScroll', 1);
  expect(prepared.props).toMatchObject({ preloading: true, paused: true });
  pagerEvent('onScrollEndDrag', 1, 0);
  expect(playerFor('two')).toBe(prepared);
  expect(prepared.props).toMatchObject({ preloading: false, paused: false, controlsEnabled: true });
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
  const scrollToOffset = jest.spyOn(VirtualizedList.prototype, 'scrollToOffset').mockImplementation(() => {});
  await render();
  view(0);
  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScrollEndDrag', 0.29, velocity, 220);
  expect(players().every(player => player.props.paused)).toBe(true);
  pagerEvent('onMomentumScrollEnd', 0, undefined, 240);
  expect(scrollToOffset).toHaveBeenCalledWith({
    offset: list().props.getItemLayout(undefined, 1).offset,
    animated: false,
  });
  expect(playerFor('two').props.paused).toBe(false);
});

it('waits for the native Android snap even when React receives a stale drag-end or momentum offset', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const scrollToOffset = jest.spyOn(VirtualizedList.prototype, 'scrollToOffset').mockImplementation(() => {});
  mockNativeSwipePreview = true;
  mockPreloadNetwork = true;
  await render();
  view(0);
  ready('one');
  const prepared = playerFor('two');

  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScroll', 0.25, undefined, 180);
  pagerEvent('onScrollEndDrag', 0.25, 0, 400);
  pagerEvent('onMomentumScrollEnd', 0.25, undefined, 420);
  Renderer.act(() => jest.advanceTimersByTime(350));
  expect(scrollToOffset).not.toHaveBeenCalled();
  expect(prepared.props.paused).toBe(true);
  expect(list().props.pagingEnabled).toBe(false);
  const nativePager = tree.root.find(node => node.props.previewConfig?.activeId);
  Renderer.act(() => nativePager.props.onPageSettled({ nativeEvent: { offset: list().props.getItemLayout(undefined, 1).offset } }));

  expect(scrollToOffset).not.toHaveBeenCalled();
  expect(playerFor('two')).toBe(prepared);
  expect(prepared.props).toMatchObject({ preloading: false, paused: false });
});

it('preserves an explicit Android reversal even if native momentarily aligns the next page', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const scrollToOffset = jest.spyOn(VirtualizedList.prototype, 'scrollToOffset').mockImplementation(() => {});
  await render();
  view(0);
  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScroll', 0.75, undefined, 200);
  pagerEvent('onScrollEndDrag', 0.56, -2, 245);
  pagerEvent('onMomentumScrollEnd', 1, undefined, 400);

  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
  expect(playerFor('one').props.paused).toBe(false);
});

it('hands off playback when Android settles a flick without a React drag event', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockNativeSwipePreview = true;
  await render();
  view(0);

  const nativePager = tree.root.find(node => node.props.previewConfig?.activeId);
  const offset = list().props.getItemLayout(undefined, 1).offset;
  Renderer.act(() => nativePager.props.onPageSettled({ nativeEvent: { offset } }));

  expect(playerFor('two').props.paused).toBe(false);
  expect(tree.root.find(node => node.props.previewConfig?.activeId).props.previewConfig.activeId).toBe('clip:two');
});

it('opens the selected search result and swipes in both directions through the results', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockNativeSwipePreview = true;
  mockSearchVideos = { postId: 'two', format: 'clip', term: 'fitness', viewer: { id: 'viewer', type: 'personal' } };
  const posts = mockReels.map(reel => ({
    id: reel.id, caption: reel.caption, format: 'clip', mediaType: 'video',
    author: { id: 'author', type: 'user', name: 'Author' },
    media: [{ id: reel.id, kind: 'video', url: reel.videoUrl, width: 1080, height: 1920 }],
  }));
  const fetchNextPage = jest.fn().mockResolvedValue(undefined);
  mockDiscoveryPosts.mockReturnValue({
    data: { pages: [{ items: posts.slice(0, 2) }, { items: [posts[1], posts[2]] }] },
    fetchNextPage, hasNextPage: true, isFetching: false, refetch: jest.fn(),
  });

  await render();
  expect(mockDiscoveryPosts).toHaveBeenCalledWith('clip', 'fitness', mockSearchVideos.viewer, true);
  expect(list().props.initialScrollIndex).toBe(1);
  expect(pages().map(page => page.reel.id)).toEqual(['one', 'two', 'three']);
  view(1);
  expect(playerFor('two').props).toMatchObject({
    paused: false, resizeMode: 'contain', centerVideoInViewport: true, openingAspectRatio: 9 / 16,
  });

  let swipeTime = 1000;
  const settleAt = (index: number) => {
    syncVirtualWindow(index, swipeTime);
    swipeTime += 100;
    const nativePager = tree.root.find(node => node.props.previewConfig?.activeId);
    const offset = list().props.getItemLayout(undefined, index).offset;
    Renderer.act(() => nativePager.props.onPageSettled({ nativeEvent: { offset } }));
  };
  settleAt(2);
  expect(playerFor('three').props.paused).toBe(false);
  expect(fetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
  settleAt(1);
  expect(playerFor('two').props.paused).toBe(false);
  settleAt(0);
  expect(playerFor('one').props.paused).toBe(false);
  expect(mockQuery.fetchNextPage).not.toHaveBeenCalled();
});

it('repairs an interrupted native snap after motion stops away from the page boundary', async () => {
  const scrollToOffset = jest.spyOn(VirtualizedList.prototype, 'scrollToOffset').mockImplementation(() => {});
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

it('counts a settled active page, suspends a bounceback, and rejects callbacks from the previous impression', async () => {
  mockPreloadNetwork = true;
  await render();
  expect(mockTrack).not.toHaveBeenCalled();
  view(0);
  ready('one');
  const original = playerFor('one').props.playbackTelemetry;
  expect(playerFor('two').props.playbackTelemetry).toBeUndefined();
  Renderer.act(() => {
    original.firstVisibleFrame(5, 0);
    original.progress(0.1, 105);
  });
  pagerEvent('onScrollBeginDrag', 0);
  pagerEvent('onScrollEndDrag', 0.2, 0);
  pagerEvent('onMomentumScrollEnd', 0);
  expect(mockTrack.mock.calls.map(([name]) => name)).toEqual(['clip_impression', 'clip_start']);

  pagerEvent('onScrollBeginDrag', 0, undefined, 100);
  pagerEvent('onScrollEndDrag', 0.85, 1, 200);
  pagerEvent('onMomentumScrollEnd', 1, undefined, 300);
  const next = playerFor('two').props.playbackTelemetry;
  Renderer.act(() => {
    original.progress(30, 300);
    original.ended(30, 300);
    next.firstVisibleFrame(performance.now() + 250);
  });
  expect(mockTrack.mock.calls.map(([name]) => name)).toEqual([
    'clip_impression', 'clip_start', 'clip_watch_summary', 'clip_impression', 'clip_start',
  ]);
  expect(mockTrack.mock.calls[2][1].watch_ms).toBe(100);
  expect(mockTrack.mock.calls[4][1].time_to_first_frame_ms).toBe(250);
});

it('discards in-progress playback when consent is revoked and starts fresh if it returns', async () => {
  await render();
  view(0);
  const beforeRevocation = playerFor('one').props.playbackTelemetry;
  Renderer.act(() => {
    beforeRevocation.firstVisibleFrame(0, 0);
    beforeRevocation.progress(0.8, 800);
  });
  mockTelemetryPreferences = { analytics: false, crashReports: false };
  update();
  expect(playerFor('one').props.playbackTelemetry).toBeUndefined();
  mockTelemetryPreferences = { analytics: true, crashReports: false };
  update();
  const afterOptIn = playerFor('one').props.playbackTelemetry;
  Renderer.act(() => {
    beforeRevocation.ended(1, 1000);
    afterOptIn.firstVisibleFrame(1500, 0.8);
    afterOptIn.progress(1, 1700);
  });
  view(1);
  expect(mockTrack.mock.calls.map(([name]) => name)).toEqual([
    'clip_impression', 'clip_start', 'clip_impression', 'clip_start', 'clip_watch_summary', 'clip_impression',
  ]);
  expect(mockTrack.mock.calls[4][1].watch_ms).toBe(200);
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

it('plays the prepared first reel on the next loop page without a jump or replacement', async () => {
  mockPreloadNetwork = true;
  const scrollToIndex = jest.spyOn(VirtualizedList.prototype, 'scrollToIndex').mockImplementation(() => {});
  await render();
  syncVirtualWindow(2, 80);
  view(2);
  ready('three');
  const prepared = playerFor('one');
  expect(prepared.props.preloading).toBe(true);

  pagerEvent('onScrollBeginDrag', 2, undefined, 100);
  pagerEvent('onScroll', 2.8, undefined, 240);
  expect(prepared.props.previewPlayback).toMatchObject({ session: 1 });
  expect(playerFor('one')).toBe(prepared);
  pagerEvent('onScrollEndDrag', 2.9, 1, 270);
  pagerEvent('onMomentumScrollEnd', 3, undefined, 300);
  expect(players()).toEqual([prepared]);
  expect(prepared.props).toMatchObject({ preloading: false, paused: false, previewPlayback: undefined });
  expect(scrollToIndex).not.toHaveBeenCalled();
  ready('one', true);
  expect(pages().slice(2).map(entry => entry.reel.id)).toEqual(['three', 'one', 'two']);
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
  expect(tree.root.findAllByProps({ accessibilityLabel: 'View likes and views, 1 like' }).length).toBeGreaterThan(0);
  expect(tree.root.findAllByType(IconButton).find(button => button.props.accessibilityLabel === 'Unlike clip')?.props).toMatchObject({ filled: true, color: palette.like });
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

it.each(['inactive', 'background', 'unknown'])('resumes the same later clip after %s and a feed revalidation', async state => {
  const scrollToIndex = jest.spyOn(VirtualizedList.prototype, 'scrollToIndex').mockImplementation(() => {});
  await render();
  view(1);
  const decoder = playerFor('two');
  Renderer.act(() => {
    decoder.props.onPlaybackProgress(6, 30);
    decoder.props.onMutedChange(true);
    appStateChanged(state);
  });
  expect(decoder.props.paused).toBe(true);
  // React Query revalidates the existing page without dropping its rows.
  mockQuery.data = { pages: [{ items: mockReels.map(reel => ({ ...reel, likeCount: 3 })) }] };
  update();
  Renderer.act(() => appStateChanged('active'));
  expect(playerFor('two')).toBe(decoder);
  expect(decoder.props).toMatchObject({ paused: false, muted: true, initialPositionSeconds: 6 });
  expect(mockQuery.refetch).not.toHaveBeenCalled();
  expect(scrollToIndex).not.toHaveBeenCalled();
});

it('returns an interrupted swipe to the last committed clip', async () => {
  const scrollToOffset = jest.spyOn(VirtualizedList.prototype, 'scrollToOffset').mockImplementation(() => {});
  await render();
  view(1);
  const decoder = playerFor('two');
  pagerEvent('onScrollBeginDrag', 1);
  pagerEvent('onScroll', 1.6);
  Renderer.act(() => appStateChanged('inactive'));
  view(2);
  pagerEvent('onMomentumScrollEnd', 2);
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: list().props.getItemLayout(undefined, 1).offset, animated: false });
  Renderer.act(() => appStateChanged('active'));
  expect(playerFor('two')).toBe(decoder);
  expect(decoder.props.paused).toBe(false);
});

it('keeps a manually paused clip paused through foregrounding', async () => {
  await render();
  view(1);
  const decoder = playerFor('two');
  Renderer.act(() => {
    decoder.props.onPlaybackProgress(6, 30);
    decoder.props.onPausedChange(true);
  });
  Renderer.act(() => appStateChanged('background'));
  Renderer.act(() => appStateChanged('active'));
  expect(playerFor('two')).toBe(decoder);
  expect(decoder.props).toMatchObject({ paused: true, initialPositionSeconds: 6 });
});

it('pauses throughout the more menu, report sheet and caption details sheet', async () => {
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
  expect(mockComments.openComments).toHaveBeenCalledWith(expect.objectContaining({
    contentId: 'one',
    postDetails: expect.objectContaining({ caption: 'one' }),
  }));
  expect(players()).toHaveLength(1);
});

it('shows published metadata directly on the clip and expands it without losing playback state', async () => {
  const clip = {
    ...mockReels[0],
    sourceFormat: 'clip',
    contentMetadata: {
      hashtags: ['making', '#workshop'],
      taggedUserIds: ['tagged-person'],
      location: { name: 'Chennai' },
      visibility: 'only_me',
    },
  };
  mockProfile = { publisher: { handle: 'casey', displayName: 'Casey' } };
  mockQuery.data = { pages: [{ items: [clip, ...mockReels.slice(1)] }] };
  await render();
  view(0);
  const chip = tree.root.findAllByType(PressableScale).find(node =>
    node.props.accessibilityLabel === 'Clip details. Hashtags #making, #workshop. Tagged @casey. Location Chennai',
  )!;
  Renderer.act(() => chip.props.onPress());
  expect(playerFor('one').props.paused).toBe(true);
  for (const label of ['#workshop', 'Casey', 'Chennai']) {
    expect(tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''))).toContain(label);
  }
  const close = tree.root.findAllByType(PressableScale).find(node => node.props.accessibilityLabel === 'Back to clip')!;
  Renderer.act(() => close.props.onPress());
  expect(playerFor('one').props.paused).toBe(false);
});

it('opens the full caption with comments settings and resizes the same player until the sheet closes', async () => {
  const caption = 'An entire clip caption. '.repeat(25);
  const clip = {
    ...mockReels[0],
    caption,
    authorAvatarUrl: 'https://cdn.test/author.jpg',
    clipSettings: { commentsDisabled: true },
    contentMetadata: { hashtags: ['knock'], location: { name: 'Chennai' } },
  };
  mockQuery.data = { pages: [{ items: [clip, ...mockReels.slice(1)] }] };
  mockComments.openComments.mockImplementation(payload => {
    mockComments.open = true;
    mockComments.postDetails = payload.postDetails;
    mockComments.clipPreviewProgress = payload.clipPreviewProgress;
    payload.clipPreviewProgress.value = 1;
  });
  await render();
  view(0);
  const decoder = playerFor('one');
  const viewport = () => StyleSheet.flatten(decoder.parent?.props.style);
  const fullHeight = viewport().height;
  Renderer.act(() => decoder.props.onPlaybackProgress(4, 30));
  const fullCaption = tree.root.findAllByType(CaptionPreview).find(node => node.props.text === caption);
  Renderer.act(() => fullCaption!.props.onMore());
  update();

  expect(mockComments.openComments).toHaveBeenCalledWith(expect.objectContaining({
    sourceType: 'clip',
    contentId: 'one',
    commentsEnabled: false,
    postDetails: expect.objectContaining({
      authorName: 'one',
      authorAvatarUrl: 'https://cdn.test/author.jpg',
      caption,
      hashtags: ['knock'],
      locationName: 'Chennai',
    }),
  }));
  expect(playerFor('one')).toBe(decoder);
  expect(decoder.props).toMatchObject({ paused: true, initialPositionSeconds: 4 });
  expect(viewport().height).toBeLessThan(fullHeight);
  expect(list().props.scrollEnabled).toBe(false);

  mockComments.clipPreviewProgress!.value = 0;
  mockComments.open = false;
  mockComments.clipPreviewProgress = null;
  update();
  expect(playerFor('one')).toBe(decoder);
  expect(decoder.props).toMatchObject({ paused: false, initialPositionSeconds: 4 });
  expect(viewport().height).toBe(fullHeight);
});

it('fits the same playing Clip above comments and restores it on dismissal', async () => {
  mockComments.openComments.mockImplementation(payload => {
    mockComments.open = true;
    mockComments.clipPreviewProgress = payload.clipPreviewProgress;
    payload.clipPreviewProgress.value = 1;
  });
  await render();
  view(0);
  const decoder = playerFor('one');
  const viewportHeight = () => StyleSheet.flatten(decoder.parent?.props.style).height;
  const fullHeight = viewportHeight();
  press('Clip comments, 0');
  update();
  expect(mockComments.openComments).toHaveBeenCalledWith(expect.objectContaining({
    contentId: 'one', clipPreviewProgress: expect.any(Object),
  }));
  expect(playerFor('one')).toBe(decoder);
  expect(decoder.props.paused).toBe(false);
  expect(viewportHeight()).toBeLessThan(fullHeight);
  expect(list().props.scrollEnabled).toBe(false);

  mockComments.playbackActive = false;
  update();
  expect(decoder.props.paused).toBe(true);

  mockComments.clipPreviewProgress!.value = 0;
  mockComments.open = false;
  mockComments.clipPreviewProgress = null;
  update();
  expect(playerFor('one')).toBe(decoder);
  expect(decoder.props.paused).toBe(false);
  expect(viewportHeight()).toBe(fullHeight);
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

it('plays each Flash video on the same page and shares its canonical Flash post', async () => {
  const flash = {
    ...mockReels[0],
    sourceFormat: 'flash',
    contentMetadata: { visibility: 'public' },
    authorProfile: { type: 'user', id: 'profile-1' },
    flashVideos: [
      { id: 'original', videoUrl: mockReels[0].videoUrl, posterUrl: '' },
      { id: 'alternative', videoUrl: 'https://cdn.test/alternative.mov', posterUrl: 'https://cdn.test/cover.jpg' },
    ],
  };
  mockProfile = { isPrivate: false };
  mockQuery.data = { pages: [{ items: [flash, ...mockReels.slice(1)] }] };
  await render();
  view(0);
  expect(players()[0].props.uri).toBe(mockReels[0].videoUrl);
  press('Choose video. Video 1 of 2');
  const choices = tree.root.findByType(GlassActionDialog).props;
  expect(players()[0].props.paused).toBe(true);
  Renderer.act(() => {
    choices.onClose();
    choices.content.buttons[1].onPress();
  });
  expect(players()[0].props.uri).toBe('https://cdn.test/alternative.mov');
  expect(players()[0].props.poster).toBe('https://cdn.test/cover.jpg');
  expect(pages()[0].reel.id).toBe('one');
  press('Share clip');
  const sheet = tree.root.findByType(KnockShareSheet);
  expect(sheet.props.item).toEqual({ kind: 'flash', id: 'one' });
  expect(sheet.props.shareLink).toBe('https://anticlock.online/flash/one');
});

it('fits large engagement counts and opens totals without liking the Clip or dimming the player', async () => {
  const clip = {
    ...mockReels[0],
    likeCount: 2_300_000,
    commentCount: 12_300,
    reportTarget: { kind: 'content_post', id: 'clip-for-likers' },
    contentMetadata: { location: { name: 'Chennai' }, viewCount: 18 },
  };
  mockQuery.data = { pages: [{ items: [clip] }] };
  await render();
  view(0);
  expect(players()[0].props.controlsBackdrop).toBeUndefined();
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Open Clip details' })).toHaveLength(0);
  const likeCount = tree.root.findAllByType(Text).find(node => node.props.children === '2.3M');
  const comment = tree.root.findAllByType(IconButton).find(button => button.props.name === 'comment');
  expect(likeCount?.props.numberOfLines).toBe(1);
  expect(comment?.props.count).toBe('12.3K');
  expect(comment?.props.accessibilityLabel).toBe('Clip comments, 12300');
  expect(StyleSheet.flatten(likeCount?.props.style)).toEqual(StyleSheet.flatten(comment?.props.countStyle));
  expect(likeCount?.props.maxFontSizeMultiplier).toBe(comment?.props.countMaxFontSizeMultiplier);
  press('View likes and views, 2300000 likes');
  expect(mockSetContentPostLike).not.toHaveBeenCalled();
  const sheet = tree.root.findByType(LikesAndViewsSheet);
  expect(sheet.props).toMatchObject({ likeCount: 2_300_000, viewCount: 18 });
  expect(players()[0].props.paused).toBe(true);
  Renderer.act(() => sheet.props.onClose());
  expect(players()[0].props.paused).toBe(false);
});

it.each([false, true])('applies private counters and comments controls for owner=%s', async viewerCanManage => {
  const clip = {
    ...mockReels[0],
    viewerCanManage,
    reportTarget: { kind: 'content_post', id: 'private-count-clip' },
    likeCount: 40,
    contentMetadata: { shareCount: 30 },
    clipSettings: { hideLikeCount: true, hideShareCount: true, commentsDisabled: true, aiLabel: true },
  };
  mockQuery.data = { pages: [{ items: [clip] }] };
  await render();
  view(0);
  const buttons = tree.root.findAllByType(IconButton);
  expect(buttons.find(button => button.props.name === 'heart')?.props.count).toBeUndefined();
  expect(Boolean(tree.root.findAllByProps({ accessibilityLabel: 'View likes and views, 40 likes' }).length)).toBe(viewerCanManage);
  expect(buttons.find(button => button.props.name === 'send')?.props.count).toBe(viewerCanManage ? '30' : undefined);
  expect(buttons.some(button => button.props.name === 'comment')).toBe(false);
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
