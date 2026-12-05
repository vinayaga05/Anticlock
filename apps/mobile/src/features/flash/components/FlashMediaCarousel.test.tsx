import React from 'react';
import { Image, StyleSheet } from 'react-native';
import Renderer from 'react-test-renderer';
import { FlashMediaCarousel } from './FlashMediaCarousel';
import type { PostMedia } from '@/shared/data/flash/types';
import { feedMediaMemory } from '@/features/video/playback/feedMediaMemory';
import { endFlashVideoHandoff, flashVideoHostName, useFlashVideoHandoff } from '../flashVideoHandoff';

jest.mock('react-native-teleport', () => ({
  Portal: (props: any) => require('react').createElement('test-portal', props),
}));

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
beforeEach(() => feedMediaMemory.clear());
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
  expect(tree.root.findByType('test-portal' as any).props.hostName).toBe(flashVideoHostName(transferId));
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

it('allows only one horizontal page and stops promptly while swiping or with no visible page', () => {
  const media = [video('one'), video('two')];
  render('post', media);
  expect(players()).toHaveLength(1);
  expect(players()[0].props.uri).toContain('one.mp4');
  Renderer.act(() => list().props.onScrollBeginDrag());
  expect(players()).toHaveLength(0);
  Renderer.act(() =>
    list().props.onViewableItemsChanged({ viewableItems: [] }),
  );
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
  expect(players()).toHaveLength(0);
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
