import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Renderer from 'react-test-renderer';
import { FlashMediaCarousel } from './FlashMediaCarousel';
import type { PostMedia } from '@/shared/data/flash/types';
import { feedMediaMemory } from '@/features/video/playback/feedMediaMemory';
import { endFlashVideoHandoff, flashVideoHostName, useFlashVideoHandoff } from '../flashVideoHandoff';

import { Portal } from 'react-native-teleport';
let mockCanCapture = false;
const mockCaptureFrame = jest.fn();
jest.mock('../flashVideoFrame', () => ({
  canCaptureFlashVideoFrame: () => mockCanCapture,
  captureFlashVideoFrame: (bounds: unknown) => mockCaptureFrame(bounds),
}));

jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);

jest.mock('react-native-teleport', () => ({
  Portal: (props: any) => require('react').createElement('test-portal', props),
}));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));

jest.mock('@/shared/components/PinchZoomMedia', () => ({
  PinchZoomMedia: ({ children, overlay }: any) => <>{children}{overlay}</>,
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('@/features/video/components/VideoPlayer', () => ({
  VideoPlayer: (props: any) =>
    require('react').createElement('test-media-player', props),
}));
jest.mock('@/features/video/components/MediaTapArea', () => ({
  MediaTapArea: (props: any) => require('react').createElement('test-media-tap', props),
}));
jest.mock('react-native-svg', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: View, Defs: View, LinearGradient: View, Rect: View, Stop: View };
});
jest.mock('react-native/Libraries/Lists/FlatList', () => ({
  __esModule: true,
  default: (props: any) =>
    require('react').createElement(
      'test-media-list',
      props,
      props.data.map((item: any, index: number) =>
        require('react').createElement(
          require('react').Fragment,
          { key: item.id },
          props.renderItem({ item, index }),
        ),
      ),
    ),
}));
const video = (id: string): PostMedia => ({
  id,
  type: 'video',
  url: `https://cdn.example/${id}.mp4`,
});
let tree: Renderer.ReactTestRenderer;
test('moves the existing video into the comments host and restores it without changing its source', () => {
  const media = [video('comment-video')];
  Renderer.act(() => { tree = Renderer.create(<FlashMediaCarousel postId="post" media={media} playbackActive preparationEnabled />); });
  const player = tree.root.findByType('test-media-player' as any);
  const props = { hostName: 'comments-media:main:post', style: {} as any };
  Renderer.act(() => tree.update(<FlashMediaCarousel postId="post" media={media} playbackActive preparationEnabled commentsPreview={props} />));
  expect(tree.root.findByType('test-media-player' as any)).toBe(player);
  expect(tree.root.findByType(Portal).props.hostName).toBe(props.hostName);
  expect(player.props.uri).toBe(media[0].url);
  Renderer.act(() => tree.update(<FlashMediaCarousel postId="post" media={media} playbackActive preparationEnabled />));
  expect(tree.root.findByType('test-media-player' as any)).toBe(player);
  expect(tree.root.findByType(Portal).props.hostName).toBeUndefined();
});
const players = () => tree.root.findAllByType('test-media-player' as any);
const list = () => tree.root.findByType('test-media-list' as any);
const render = (postId: string, media: PostMedia[], playbackActive = true) =>
  Renderer.act(() => {
    tree = Renderer.create(
      <FlashMediaCarousel
        postId={postId}
        media={media}
        playbackActive={playbackActive}
      />,
    );
  });
const update = (postId: string, media: PostMedia[], playbackActive = true) =>
  Renderer.act(() => {
    tree.update(
      <FlashMediaCarousel
        postId={postId}
        media={media}
        playbackActive={playbackActive}
      />,
    );
  });
beforeEach(() => {
  jest.spyOn(Image, 'prefetch').mockResolvedValue(true);
  feedMediaMemory.clear();
  mockCanCapture = false;
  mockCaptureFrame.mockReset();
});
afterEach(() => Renderer.act(() => tree?.unmount()));

it('routes double-taps through the visible Flash photo or through the existing video player', () => {
  const photo: PostMedia = { id: 'photo', type: 'image', url: 'https://cdn.example/photo.jpg' };
  const movie = video('video');
  const onMediaDoubleTap = jest.fn();
  const onPhotoPress = jest.fn();
  const onVideoPress = jest.fn();
  const carousel = <FlashMediaCarousel postId="post" media={[photo, movie]} playbackActive onMediaDoubleTap={onMediaDoubleTap} onPhotoPress={onPhotoPress} onVideoPress={onVideoPress} />;
  Renderer.act(() => { tree = Renderer.create(carousel); });
  const tapAreas = () => tree.root.findAllByType('test-media-tap' as any);
  expect(tapAreas()).toHaveLength(1);
  expect(tree.root.findAllByType(Image)[0]?.props.resizeMode).toBe('contain');
  Renderer.act(() => tapAreas()[0].props.onSingleTap());
  expect(onPhotoPress).toHaveBeenCalledWith('photo');
  expect(onMediaDoubleTap).not.toHaveBeenCalled();
  Renderer.act(() => tapAreas()[0].props.onDoubleTap());
  Renderer.act(() => list().props.onScrollBeginDrag());
  expect(tapAreas()).toHaveLength(0);
  Renderer.act(() => {
    list().props.onViewableItemsChanged({ viewableItems: [{ item: movie, index: 1, isViewable: true }] });
    list().props.onMomentumScrollEnd();
  });
  const decoder = players()[0];
  expect(decoder.props.transparentControls).toBe(true);
  expect(decoder.props.controlsBackdrop.props.pointerEvents).toBe('none');
  expect(tapAreas()).toHaveLength(0);
  Renderer.act(() => decoder.props.onOpenFullscreen());
  expect(onVideoPress).toHaveBeenCalledWith(movie.id, expect.any(String));
  Renderer.act(() => decoder.props.onMediaDoubleTap());
  expect(onMediaDoubleTap).toHaveBeenCalledTimes(2);
  expect(players()[0]).toBe(decoder);
});

it('moves the already-mounted player into full screen and restores its controls on return', () => {
  const movie = video('handoff');
  const open = jest.fn();
  const carousel = (active: boolean) => (
    <FlashMediaCarousel postId="post" media={[movie]} playbackActive={active} onVideoPress={open} />
  );
  Renderer.act(() => { tree = Renderer.create(carousel(true)); });
  const player = players()[0];
  Renderer.act(() => player.props.onPlaybackProgress(8, 20));
  Renderer.act(() => player.props.onOpenFullscreen());
  const [mediaId, transferId] = open.mock.calls[0];
  expect(mediaId).toBe(movie.id);
  expect(tree.root.findByType('test-portal' as any).props.hostName).toBeUndefined();
  Renderer.act(() => tree.update(carousel(false)));
  expect(players()[0]).toBe(player);
  expect(player.props.preloading).toBe(false);

  Renderer.act(() => {
    useFlashVideoHandoff.getState().updateFullscreen(transferId, {
      controlsEnabled: true, centeredControls: true,
    });
  });
  expect(players()[0]).toBe(player);
  expect(player.props.initialPositionSeconds).toBe(8);
  expect(tree.root.findByType('test-portal' as any).props.hostName).toBe(flashVideoHostName(transferId));
  expect(player.props.onOpenFullscreen).toBeUndefined();
  expect(player.props.centeredControls).toBe(true);
  Renderer.act(() => {
    player.props.onPausedChange(true);
    player.props.onMutedChange(true);
    useFlashVideoHandoff.getState().updateFullscreen(transferId, null);
  });
  expect(player.props.controlsEnabled).toBe(false);
  expect(player.props.preloading).toBe(true);

  Renderer.act(() => endFlashVideoHandoff(transferId));
  expect(tree.root.findByType('test-portal' as any).props.hostName).toBeUndefined();
  Renderer.act(() => tree.update(carousel(true)));
  expect(players()[0]).toBe(player);
  expect(player.props.paused).toBe(true);
  expect(player.props.muted).toBe(true);
  expect(player.props.controlsEnabled).toBe(true);
  expect(useFlashVideoHandoff.getState().transfer).toBeNull();
});

it('releases the handoff if the inline attachment is removed or its URL changes', () => {
  const movie = video('removed');
  const carousel = (item?: PostMedia) => (
    <FlashMediaCarousel postId="post" media={item ? [item] : []} playbackActive onVideoPress={jest.fn()} />
  );
  Renderer.act(() => { tree = Renderer.create(carousel(movie)); });
  Renderer.act(() => players()[0].props.onOpenFullscreen());
  const original = useFlashVideoHandoff.getState().transfer;
  expect(original?.uri).toBe(movie.url);
  Renderer.act(() => tree.update(carousel({ ...movie, url: 'https://cdn.example/renewed.mp4' })));
  expect(useFlashVideoHandoff.getState().transfer).toBeNull();
  expect(players()[0].props.uri).toBe('https://cdn.example/renewed.mp4');
  expect(tree.root.findByType('test-portal' as any).props.hostName).toBeUndefined();
  Renderer.act(() => players()[0].props.onOpenFullscreen());
  expect(useFlashVideoHandoff.getState().transfer).not.toBeNull();
  Renderer.act(() => tree.update(carousel()));
  expect(useFlashVideoHandoff.getState().transfer).toBeNull();
  expect(players()).toHaveLength(0);
});

it('fits portrait photos and landscape videos using their dimensions', () => {
  render('post', [{
    id: 'portrait',
    type: 'image',
    url: 'https://cdn.example/portrait.jpg',
    aspectRatio: 9 / 16,
  }]);
  const photo = tree.root.findByType(Image);
  expect(photo.props.resizeMode).toBe('contain');
  let frame = photo.parent;
  while (frame && StyleSheet.flatten(frame.props.style)?.aspectRatio == null) frame = frame.parent;
  expect(StyleSheet.flatten(frame?.props.style)?.aspectRatio).toBe(9 / 16);
  update('post', [{ ...video('single'), aspectRatio: 16 / 9 }]);
  expect(players()[0].props.resizeMode).toBe('contain');
  expect(
    tree.root.findAll(
      node => StyleSheet.flatten(node.props.style)?.aspectRatio === 16 / 9,
    ).length,
  ).toBeGreaterThan(0);
});

it('uses the previous photo ratio when dimensions are missing and keeps carousel height stable', () => {
  const photo: PostMedia = {
    id: 'photo',
    type: 'image',
    url: 'https://cdn.example/photo.jpg',
  };
  const portrait: PostMedia = { ...photo, id: 'portrait', aspectRatio: 9 / 16 };
  render('post', [photo, portrait]);
  const frameRatio = () => {
    const frame = tree.root.findAll(node => node.props.onLayout && node.props.style)[0];
    return StyleSheet.flatten(frame?.props.style)?.aspectRatio;
  };
  expect(frameRatio()).toBe(3 / 2);
  Renderer.act(() =>
    list().props.onViewableItemsChanged({
      viewableItems: [{ item: portrait, index: 1, isViewable: true }],
    }),
  );
  expect(frameRatio()).toBe(3 / 2);
});

it('adopts decoded dimensions for an older video without replacing its player', () => {
  render('post', [{ ...video('old'), aspectRatio: Infinity }]);
  const decoder = players()[0];
  const ratio = () => StyleSheet.flatten(tree.root.findAllByType(View).find(node =>
    node.props.collapsable === false && StyleSheet.flatten(node.props.style)?.aspectRatio,
  )?.props.style)?.aspectRatio;
  expect(ratio()).toBe(4 / 5);
  Renderer.act(() => decoder.props.onVideoDimensions(0, 216));
  expect(ratio()).toBe(4 / 5);
  Renderer.act(() => decoder.props.onVideoDimensions(384, 216));
  expect(ratio()).toBe(16 / 9);
  expect(players()[0]).toBe(decoder);
  expect(decoder.props.uri).toBe(video('old').url);
});

it('bounds older photos using their decoded display dimensions', () => {
  render('post', [{ id: 'old-photo', type: 'image', url: 'https://cdn.example/photo.jpg' }]);
  const photo = tree.root.findByType(Image);
  const frame = () => tree.root.findAllByType(View).find(node =>
    node.props.collapsable === false && StyleSheet.flatten(node.props.style)?.aspectRatio,
  );
  expect(StyleSheet.flatten(frame()?.props.style)?.aspectRatio).toBe(3 / 2);
  Renderer.act(() => photo.props.onLoad({ nativeEvent: { source: { width: 200, height: 600 } } }));
  expect(StyleSheet.flatten(frame()?.props.style)?.aspectRatio).toBe(9 / 16);
  expect(photo.props.resizeMode).toBe('contain');
});

it('never mounts a playable native surface for an inactive vertical post or still image', () => {
  render('post', [video('one')], false);
  expect(players()).toHaveLength(0);
  update('post', [video('one')]);
  expect(players()).toHaveLength(1);
  update('post', [
    { id: 'photo', type: 'image', url: 'https://cdn.example/photo.jpg' },
  ]);
  expect(players()).toHaveLength(0);
});

it('keeps the outgoing decoder paused during a swipe and releases it when no page settles', () => {
  const media = [video('one'), video('two')];
  render('post', media);
  expect(players()).toHaveLength(1);
  expect(players()[0].props.uri).toContain('one.mp4');
  const outgoing = players()[0];
  Renderer.act(() => list().props.onScrollBeginDrag());
  expect(players()).toEqual([outgoing]);
  expect(outgoing.props.preloading).toBe(true);
  expect(outgoing.props.controlsEnabled).toBe(false);
  Renderer.act(() =>
    list().props.onViewableItemsChanged({ viewableItems: [] }),
  );
  expect(players()).toEqual([outgoing]);
  Renderer.act(() => list().props.onMomentumScrollEnd());
  expect(players()).toHaveLength(0);
  Renderer.act(() =>
    list().props.onViewableItemsChanged({
      viewableItems: [{ item: media[1], index: 1, isViewable: true }],
    }),
  );
  expect(players()).toHaveLength(1);
  expect(players()[0].props.uri).toContain('two.mp4');
  update('post', media, false);
  expect(players()).toHaveLength(0);
});

it('restores per-post sound, manual pause and position after virtualization without changing siblings defaults', () => {
  const media = [video('one')];
  render('post-a', media);
  expect(players()[0].props.muted).toBe(false);
  expect(players()[0].props.paused).toBe(false);
  Renderer.act(() => {
    players()[0].props.onMutedChange(true);
    players()[0].props.onPausedChange(true);
    players()[0].props.onPlaybackProgress(12, 30);
  });
  update('post-a', media, false);
  expect(players()).toHaveLength(0);
  update('post-a', media);
  expect(players()[0].props.muted).toBe(true);
  expect(players()[0].props.paused).toBe(true);
  expect(players()[0].props.initialPositionSeconds).toBe(12);
  update('post-b', media);
  expect(players()[0].props.muted).toBe(false);
  expect(players()[0].props.paused).toBe(false);
  expect(players()[0].props.initialPositionSeconds).toBe(0);
});

it('uses saved position and mute intent when a refreshed URL represents the same logical media', () => {
  render('post', [video('one')]);
  Renderer.act(() => {
    players()[0].props.onMutedChange(true);
    players()[0].props.onPausedChange(true);
    players()[0].props.onPlaybackProgress(18, 30);
  });
  update('post', [
    { ...video('one'), url: 'https://cdn.example/one.mp4?signature=renewed' },
  ]);
  expect(players()).toHaveLength(1);
  expect(players()[0].props.muted).toBe(true);
  expect(players()[0].props.paused).toBe(true);
  expect(players()[0].props.initialPositionSeconds).toBe(18);
});

it('restarts from the beginning after leaving at the native repeat boundary', () => {
  const media = [video('one')];
  render('post', media);
  Renderer.act(() => {
    players()[0].props.onPlaybackProgress(29.9, 30);
    players()[0].props.onPlaybackComplete(30);
  });
  update('post', media, false);
  update('post', media);
  expect(players()[0].props.initialPositionSeconds).toBe(0);
});

it('clears an interrupted horizontal gesture when the feed becomes inactive', () => {
  const media = [video('one'), video('two')];
  render('post', media);
  Renderer.act(() => list().props.onScrollBeginDrag());
  expect(players()[0].props.preloading).toBe(true);
  // A lifecycle interruption may prevent both native scroll-end events.
  update('post', media, false);
  update('post', media);
  expect(players()).toHaveLength(1);
  expect(players()[0].props.uri).toContain('one.mp4');
});

it('retains a posts sound preference across horizontal pages while keeping each medias pause and position', () => {
  const media = [video('one'), video('two')];
  render('post', media);
  Renderer.act(() => {
    players()[0].props.onMutedChange(true);
    players()[0].props.onPausedChange(true);
    players()[0].props.onPlaybackProgress(9, 30);
  });
  Renderer.act(() =>
    list().props.onViewableItemsChanged({
      viewableItems: [{ item: media[1], index: 1, isViewable: true }],
    }),
  );
  expect(players()).toHaveLength(1);
  expect(players()[0].props.muted).toBe(true);
  expect(players()[0].props.paused).toBe(false);
  expect(players()[0].props.initialPositionSeconds).toBe(0);
  Renderer.act(() => players()[0].props.onMutedChange(false));
  Renderer.act(() =>
    list().props.onViewableItemsChanged({
      viewableItems: [{ item: media[0], index: 0, isViewable: true }],
    }),
  );
  expect(players()[0].props.muted).toBe(false);
  expect(players()[0].props.paused).toBe(true);
  expect(players()[0].props.initialPositionSeconds).toBe(9);
});

it('ignores stale horizontal callbacks after media removal and renders audio with the shared sound controls', () => {
  const one = video('one');
  const audio: PostMedia = {
    id: 'audio',
    type: 'audio',
    url: 'https://cdn.example/audio.m4a',
  };
  render('post', [one, audio]);
  update('post', [
    audio,
    { id: 'photo', type: 'image', url: 'https://cdn.example/photo.jpg' },
  ]);
  Renderer.act(() =>
    list().props.onViewableItemsChanged({
      viewableItems: [{ item: one, index: 0, isViewable: true }],
    }),
  );
  expect(players()).toHaveLength(0);
  Renderer.act(() =>
    list().props.onViewableItemsChanged({
      viewableItems: [{ item: audio, index: 0, isViewable: true }],
    }),
  );
  expect(players()).toHaveLength(1);
  expect(players()[0].props.mediaKind).toBe('audio');
  expect(players()[0].props.transparentControls).toBe(false);
  expect(players()[0].props.controlsBackdrop).toBeUndefined();
  expect(players()[0].props.muted).toBe(false);
});

it('waits for a fresh horizontal owner after media reorder and ignores callbacks from the old indexes', () => {
  const one = video('one');
  const two = video('two');
  render('post', [one, two]);
  expect(players()).toHaveLength(1);
  update('post', [two, one]);
  expect(players()).toHaveLength(0);
  Renderer.act(() =>
    list().props.onViewableItemsChanged({
      viewableItems: [{ item: one, index: 0, isViewable: true }],
    }),
  );
  expect(players()).toHaveLength(0);
  Renderer.act(() =>
    list().props.onViewableItemsChanged({
      viewableItems: [{ item: two, index: 0, isViewable: true }],
    }),
  );
  expect(players()).toHaveLength(1);
  expect(players()[0].props.uri).toContain('two.mp4');
});

it('promotes a paused warm player without replacing it or losing post preferences', () => {
  const media = [video('warm')];
  Renderer.act(() => {
    tree = Renderer.create(
      <FlashMediaCarousel postId="post" media={media} preparationEnabled />,
    );
  });
  const warm = players()[0];
  expect(warm.props.preloading).toBe(true);
  Renderer.act(() =>
    tree.update(
      <FlashMediaCarousel postId="post" media={media} playbackActive />,
    ),
  );
  expect(players()[0]).toBe(warm);
  expect(players()[0].props.preloading).toBe(false);
  update('post', media, false);
  expect(players()).toHaveLength(0);
});

it('opens a video full screen when its inline player is still preparing silently', () => {
  const onVideoPress = jest.fn();
  Renderer.act(() => {
    tree = Renderer.create(
      <FlashMediaCarousel postId="post" media={[video('warm')]} preparationEnabled onVideoPress={onVideoPress} />,
    );
  });

  expect(players()[0].props.preloading).toBe(true);
  Renderer.act(() => tree.root.findByType('test-media-tap' as any).props.onSingleTap());
  expect(onVideoPress).toHaveBeenCalledWith('warm', expect.any(String));
});

it('keeps the same decoded cover underneath preparation, playback, and player removal', () => {
  const media = [{ ...video('cover'), posterUrl: 'https://cdn.example/cover.jpg' }];
  render('post', media, false);
  const cover = tree.root.findByProps({ testID: 'flash-video-placeholder' });
  Renderer.act(() => tree.update(
    <FlashMediaCarousel postId="post" media={media} preparationEnabled />,
  ));
  const warm = players()[0];
  expect(warm.props.showPreparedFrame).toBe(true);
  expect(tree.root.findByProps({ testID: 'flash-video-placeholder' })).toBe(cover);
  update('post', media);
  expect(players()[0]).toBe(warm);
  expect(tree.root.findByProps({ testID: 'flash-video-placeholder' })).toBe(cover);
  update('post', media, false);
  expect(players()).toHaveLength(0);
  expect(tree.root.findByProps({ testID: 'flash-video-placeholder' })).toBe(cover);
});

it('resumes the same decoder after a cancelled horizontal swipe and prepares only the incoming page', () => {
  const media = [video('one'), video('two'), video('three')];
  render('post', media);
  const outgoing = players()[0];
  Renderer.act(() => list().props.onScrollBeginDrag());
  Renderer.act(() => list().props.onViewableItemsChanged({ viewableItems: [] }));
  expect(players()).toEqual([outgoing]);
  Renderer.act(() => list().props.onViewableItemsChanged({
    viewableItems: [{ item: media[1], index: 1, isViewable: true }],
  }));
  expect(players()).toHaveLength(2);
  expect(players().every(player => player.props.preloading && !player.props.controlsEnabled)).toBe(true);
  Renderer.act(() => list().props.onViewableItemsChanged({
    viewableItems: [{ item: media[0], index: 0, isViewable: true }],
  }));
  Renderer.act(() => list().props.onMomentumScrollEnd());
  expect(players()).toEqual([outgoing]);
  expect(outgoing.props.preloading).toBe(false);
});

it('decodes the held video frame before navigating and keeps it under the transferred player', async () => {
  mockCanCapture = true;
  const frame = 'data:image/jpeg;base64,current-frame';
  mockCaptureFrame.mockResolvedValue(frame);
  const open = jest.fn();
  await Renderer.act(async () => {
    tree = Renderer.create(
      <FlashMediaCarousel postId="post" media={[video('frame')]} playbackActive onVideoPress={open} />,
    );
  });
  const surface = tree.root.findAllByType(View).find(node =>
    node.props.collapsable === false && StyleSheet.flatten(node.props.style)?.aspectRatio,
  )!;
  surface.instance.measureInWindow = (done: Function) => done(0, 100, 390, 400);
  const player = players()[0];
  await Renderer.act(async () => { player.props.onOpenFullscreen(); });
  expect(mockCaptureFrame).toHaveBeenCalledWith({ x: 0, y: 100, width: 390, height: 400 });
  expect(open).not.toHaveBeenCalled();
  const held = tree.root.findByProps({ testID: 'flash-video-placeholder' });
  expect(held.props.source.uri).toBe(frame);
  Renderer.act(() => held.props.onLoad());
  expect(open).toHaveBeenCalledWith('frame', expect.any(String));
  expect(useFlashVideoHandoff.getState().transfer?.frameUri).toBe(frame);
  expect(players()[0]).toBe(player);
});
