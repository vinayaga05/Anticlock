import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { AppState, StyleSheet, View } from 'react-native';
import { BlurView } from '@react-native-community/blur';
import { VideoPlayer } from './VideoPlayer';
import { createClipPlaybackStore } from '@/shared/store/clipPlaybackStore';

let mockFocused = true;
const mockSeek = jest.fn();
const mockPause = jest.fn();
const mockResume = jest.fn();
jest.mock('@react-native-community/blur', () => ({ BlurView: () => null }));
jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Tap: () => ({
      numberOfTaps(this: any, count: number) { this.taps = count; return this; },
      maxDelay() { return this; },
      maxDistance() { return this; },
      runOnJS() { return this; },
      onEnd(this: any, callback: () => void) { this.end = callback; return this; },
    }),
    Exclusive: (...gestures: unknown[]) => gestures,
  },
  GestureDetector: ({ children, gesture }: any) =>
    require('react').createElement('media-gesture', { gesture }, children),
}));
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockFocused,
}));
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('react-native-video', () => {
  const ReactModule = require('react');
  const { View: MockVideoView } = require('react-native');
  return {
    __esModule: true,
    ViewType: { TEXTURE: 0 },
    default: ReactModule.forwardRef((props: object, ref: unknown) => {
      ReactModule.useImperativeHandle(ref, () => ({
        seek: mockSeek,
        pause: mockPause,
        resume: mockResume,
      }));
      return <MockVideoView testID="native-video" {...props} />;
    }),
  };
});

let renderer: ReactTestRenderer.ReactTestRenderer;
let appStateChanged: (state: string) => void;
const removed = jest.fn();
const video = () => renderer.root.findByProps({ testID: 'native-video' });
const playback = () =>
  renderer.root.findByProps({ testID: 'video-playback-toggle' });
const mute = () => renderer.root.findAllByProps({ testID: 'media-mute-toggle' })[0];
const render = (element: React.ReactElement) =>
  ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(element);
  });
const update = (element: React.ReactElement) =>
  ReactTestRenderer.act(() => renderer.update(element));
const pressMute = () =>
  ReactTestRenderer.act(() =>
    mute().props.onPress({ stopPropagation: jest.fn() }),
  );

beforeEach(() => {
  jest.useFakeTimers();
  mockFocused = true;
  AppState.currentState = 'active';
  mockSeek.mockReset();
  mockPause.mockReset();
  mockResume.mockReset();
  removed.mockReset();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event: any, listener: any) => {
      appStateChanged = listener;
      return { remove: removed };
    });
});
afterEach(() => {
  ReactTestRenderer.act(() => renderer?.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('pauses and resumes on surface press without hiding the speaker during playback', () => {
  render(<VideoPlayer uri="https://cdn.example.com/clip.mp4" muted={false} />);
  expect(video().props.paused).toBe(false);
  expect(playback().props.accessibilityLabel).toBe('Pause video');
  expect(mute().props.accessibilityLabel).toBe('Mute audio');
  ReactTestRenderer.act(() => playback().props.onPress());
  expect(video().props.paused).toBe(true);
  expect(playback().props.accessibilityLabel).toBe('Play video');
  ReactTestRenderer.act(() => playback().props.onPress());
  expect(video().props.paused).toBe(false);
});

it('only shows the frosted Clips controls when paused and keeps the chosen audio state on resume', () => {
  render(<VideoPlayer uri="https://cdn.example.com/clip.mp4" centeredControls transparentControls muted={false} />);
  const decoder = video();
  ReactTestRenderer.act(() => decoder.props.onReadyForDisplay());
  expect(mute()).toBeUndefined();
  expect(renderer.root.findAllByType(BlurView)).toHaveLength(0);

  ReactTestRenderer.act(() => playback().props.onPress());
  expect(playback().props.accessibilityLabel).toBe('Play video');
  expect(mute().props.accessibilityLabel).toBe('Mute audio');
  expect(renderer.root.findAllByType(BlurView)).toHaveLength(2);
  pressMute();
  expect(mute().props.accessibilityLabel).toBe('Unmute audio');
  expect(video().props.paused).toBe(true);

  ReactTestRenderer.act(() => playback().props.onPress());
  expect(mute()).toBeUndefined();
  expect(renderer.root.findAllByType(BlurView)).toHaveLength(0);
  expect(video()).toBe(decoder);
  expect(video().props).toMatchObject({ muted: true, paused: false });
});

it('keeps the same playing video through repeated double-taps and clears the heart', () => {
  const onMediaDoubleTap = jest.fn();
  const animateHeart = jest.spyOn(require('react-native-reanimated'), 'withSequence');
  render(<VideoPlayer uri="https://cdn.example.com/clip.mp4" onMediaDoubleTap={onMediaDoubleTap} muted={false} initialPositionSeconds={7} />);
  const decoder = video();
  const source = decoder.props.source;
  const [doubleTap, singleTap] = renderer.root.findByType('media-gesture' as any).props.gesture;
  const heart = () => renderer.root.findAllByProps({ testID: 'media-like-heart' });
  expect(doubleTap.taps).toBe(2);
  expect(heart()).toHaveLength(0);
  ReactTestRenderer.act(() => decoder.props.onLoad({ duration: 30 }));

  ReactTestRenderer.act(() => {
    doubleTap.end({}, true);
    singleTap.end({}, false);
  });
  expect(heart().length).toBeGreaterThan(0);
  expect(animateHeart).toHaveBeenCalledWith('system', 1.15, 1);
  ReactTestRenderer.act(() => jest.advanceTimersByTime(400));
  ReactTestRenderer.act(() => doubleTap.end({}, true));
  ReactTestRenderer.act(() => jest.advanceTimersByTime(200));
  expect(onMediaDoubleTap).toHaveBeenCalledTimes(2);
  expect(heart().length).toBeGreaterThan(0);
  expect(video()).toBe(decoder);
  expect(video().props.source).toBe(source);
  expect(video().props.paused).toBe(false);
  expect(video().props.muted).toBe(false);
  expect(mockSeek).toHaveBeenCalledTimes(1);
  expect(mockPause).not.toHaveBeenCalled();

  ReactTestRenderer.act(() => jest.advanceTimersByTime(350));
  expect(heart()).toHaveLength(0);
  ReactTestRenderer.act(() => {
    doubleTap.end({}, false);
    singleTap.end({}, true);
  });
  expect(video().props.paused).toBe(true);
  expect(onMediaDoubleTap).toHaveBeenCalledTimes(2);
  ReactTestRenderer.act(() => playback().props.onAccessibilityTap());
  expect(video().props.paused).toBe(false);
});

it('speaker matches actual native mute during buffering and toggles sound without reloading', () => {
  render(<VideoPlayer uri="https://cdn.example.com/clip.mp4" muted={false} />);
  const source = video().props.source;
  expect(video().props.muted).toBe(false);
  ReactTestRenderer.act(() => video().props.onBuffer({ isBuffering: true }));
  pressMute();
  expect(video().props.muted).toBe(true);
  expect(mute().props.accessibilityLabel).toBe('Unmute audio');
  expect(video().props.source).toBe(source);
  pressMute();
  expect(video().props.muted).toBe(false);
  expect(mute().props.accessibilityLabel).toBe('Mute audio');
});

it('keeps the overlay speaker transparent as mute changes without replacing the media', () => {
  render(<VideoPlayer uri="https://cdn.example.com/clip.mp4" muted={false} transparentControls />);
  const decoder = video();
  const source = decoder.props.source;
  expect(mute().props).toMatchObject({ name: 'volume', variant: 'over-media', accessibilityLabel: 'Mute audio' });
  const targets = mute().findAllByType(View).map(view => StyleSheet.flatten(view.props.style));
  expect(targets).toContainEqual(expect.objectContaining({ minWidth: 48, minHeight: 48, backgroundColor: undefined }));
  pressMute();
  expect(mute().props).toMatchObject({ name: 'mute', variant: 'over-media', accessibilityLabel: 'Unmute audio' });
  expect(video()).toBe(decoder);
  expect(video().props.source).toBe(source);
  expect(video().props).toMatchObject({ muted: true, paused: false });
});

it('keeps an uncontrolled source mute choice across visibility changes and resets for a new source', () => {
  render(<VideoPlayer uri="https://cdn.example.com/one.mp4" muted={false} />);
  pressMute();
  update(
    <VideoPlayer uri="https://cdn.example.com/one.mp4" muted={false} paused />,
  );
  expect(video().props.muted).toBe(true);
  update(<VideoPlayer uri="https://cdn.example.com/one.mp4" muted={false} />);
  expect(video().props.muted).toBe(true);
  update(<VideoPlayer uri="https://cdn.example.com/two.mp4" muted={false} />);
  expect(video().props.muted).toBe(false);
});

it('supports feed-owned mute and user pause preferences across remounts', () => {
  const onMutedChange = jest.fn();
  const onPausedChange = jest.fn();
  const player = (muted: boolean, paused: boolean) => (
    <VideoPlayer
      uri="https://cdn.example.com/clip.mp4"
      muted={muted}
      paused={paused}
      onMutedChange={onMutedChange}
      onPausedChange={onPausedChange}
    />
  );
  render(player(false, false));
  pressMute();
  expect(onMutedChange).toHaveBeenCalledWith(true);
  expect(video().props.muted).toBe(false);
  update(player(true, false));
  expect(video().props.muted).toBe(true);
  expect(mute().props.accessibilityLabel).toBe('Unmute audio');
  ReactTestRenderer.act(() => playback().props.onPress());
  expect(onPausedChange).toHaveBeenCalledWith(true);
  update(player(true, true));
  expect(video().props.paused).toBe(true);
});

it('prepares adjacent clips silently without sound controls or poster removal', () => {
  render(
    <VideoPlayer
      uri="https://cdn.example.com/next/manifest/video.m3u8"
      poster="https://cdn.example.com/poster.jpg"
      muted={false}
      preloading
    />,
  );
  expect(video().props.paused).toBe(true);
  expect(video().props.muted).toBe(true);
  expect(video().props.source.type).toBe('m3u8');
  expect(video().props.preferredForwardBufferDuration).toBe(1);
  expect(
    renderer.root.findAllByProps({ testID: 'media-mute-toggle' }),
  ).toHaveLength(0);
  expect(
    renderer.root.findByProps({ testID: 'video-poster' }).props.source.uri,
  ).toContain('poster.jpg');
});

it('promotes the prepared native source and reports load, play and first frame timing once', () => {
  const ready = jest.fn();
  const player = (preloading: boolean) => (
    <VideoPlayer uri="https://cdn.example.com/next.mp4" muted={false} preloading={preloading} onPlaybackReady={ready} />
  );
  jest.setSystemTime(1000);
  render(player(true));
  const decoder = video();
  const source = decoder.props.source;
  ReactTestRenderer.act(() => decoder.props.onLoadStart());
  jest.setSystemTime(1040);
  ReactTestRenderer.act(() => {
    decoder.props.onLoad({ duration: 10 });
    decoder.props.onReadyForDisplay();
  });
  expect(ready).not.toHaveBeenCalled();
  jest.setSystemTime(1100);
  update(player(false));
  expect(video()).toBe(decoder);
  expect(decoder.props.source).toBe(source);
  expect(decoder.props).toMatchObject({ muted: false, paused: false });
  expect(ready).toHaveBeenCalledWith({ sourceStartedAt: 1000, playRequestedAt: 1100, firstFrameAt: 1040, prepared: true });
  ReactTestRenderer.act(() => decoder.props.onReadyForDisplay());
  expect(ready).toHaveBeenCalledTimes(1);
});

it('hides speculative errors and retries once on promotion', () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  const player = (preloading: boolean) => <VideoPlayer uri="https://cdn.example.com/retry.mp4" preloading={preloading} />;
  render(player(true));
  ReactTestRenderer.act(() => video().props.onError({ error: { errorString: 'Network connection lost' } }));
  expect(renderer.root.findAllByProps({ testID: 'media-retry' })).toHaveLength(0);
  update(player(false));
  expect(video().props.paused).toBe(false);
  ReactTestRenderer.act(() => video().props.onError({ error: { errorString: 'Network connection lost' } }));
  expect(renderer.root.findAllByProps({ testID: 'media-retry' }).length).toBeGreaterThan(0);
});

it('pauses on screen blur, app background and audio focus loss; user pause survives interruptions', () => {
  const player = (
    <VideoPlayer uri="https://cdn.example.com/clip.mp4" muted={false} />
  );
  render(player);
  mockFocused = false;
  update(<VideoPlayer uri="https://cdn.example.com/clip.mp4" muted={false} />);
  expect(video().props.paused).toBe(true);
  mockFocused = true;
  update(<VideoPlayer uri="https://cdn.example.com/clip.mp4" muted={false} />);
  expect(video().props.paused).toBe(false);
  ReactTestRenderer.act(() => appStateChanged('background'));
  expect(video().props.paused).toBe(true);
  expect(mockPause).toHaveBeenCalled();
  ReactTestRenderer.act(() => appStateChanged('active'));
  expect(video().props.paused).toBe(false);
  ReactTestRenderer.act(() =>
    video().props.onAudioFocusChanged({ hasAudioFocus: false }),
  );
  expect(video().props.paused).toBe(true);
  ReactTestRenderer.act(() =>
    video().props.onAudioFocusChanged({ hasAudioFocus: true }),
  );
  expect(video().props.paused).toBe(false);
  ReactTestRenderer.act(() => playback().props.onPress());
  ReactTestRenderer.act(() =>
    video().props.onAudioFocusChanged({ hasAudioFocus: false }),
  );
  ReactTestRenderer.act(() =>
    video().props.onAudioFocusChanged({ hasAudioFocus: true }),
  );
  expect(video().props.paused).toBe(true);
});

it('allows explicit Play to recover after permanent Android focus loss', () => {
  render(<VideoPlayer uri="https://cdn.example.com/clip.mp4" muted={false} />);
  ReactTestRenderer.act(() =>
    video().props.onAudioFocusChanged({ hasAudioFocus: false }),
  );
  expect(video().props.paused).toBe(true);
  ReactTestRenderer.act(() => playback().props.onPress());
  expect(video().props.paused).toBe(false);
});

it('pauses when headphones disconnect and unsubscribes lifecycle listeners on unmount', () => {
  render(<VideoPlayer uri="https://cdn.example.com/clip.mp4" muted={false} />);
  ReactTestRenderer.act(() => video().props.onAudioBecomingNoisy());
  expect(video().props.paused).toBe(true);
  expect(video().props.playInBackground).toBe(false);
  expect(video().props.playWhenInactive).toBe(false);
  ReactTestRenderer.act(() => renderer.unmount());
  expect(removed).toHaveBeenCalledTimes(1);
});

it('restores a saved position once, without seeking again on mute or pause updates', () => {
  render(
    <VideoPlayer
      uri="https://cdn.example.com/clip.mp4"
      initialPositionSeconds={12}
    />,
  );
  ReactTestRenderer.act(() => video().props.onLoad({ duration: 30 }));
  expect(mockSeek).toHaveBeenCalledWith(12);
  pressMute();
  update(
    <VideoPlayer
      uri="https://cdn.example.com/clip.mp4"
      initialPositionSeconds={14}
      paused
    />,
  );
  ReactTestRenderer.act(() => video().props.onLoad({ duration: 30 }));
  expect(mockSeek).toHaveBeenCalledTimes(1);
});

it('restores refreshed sources while preserving parent-owned mute and manual pause intent', () => {
  const player = (signature: string, position: number) => (
    <VideoPlayer
      uri={`https://cdn.example.com/clip.mp4?signature=${signature}`}
      initialPositionSeconds={position}
      muted
      paused
      onMutedChange={jest.fn()}
      onPausedChange={jest.fn()}
    />
  );
  render(player('old', 8));
  ReactTestRenderer.act(() => video().props.onLoad({ duration: 30 }));
  expect(mockSeek).toHaveBeenLastCalledWith(8);
  update(player('renewed', 18));
  ReactTestRenderer.act(() => video().props.onLoad({ duration: 30 }));
  expect(mockSeek).toHaveBeenLastCalledWith(18);
  expect(mockSeek).toHaveBeenCalledTimes(2);
  expect(video().props.muted).toBe(true);
  expect(video().props.paused).toBe(true);
  expect(mute().props.accessibilityLabel).toBe('Unmute audio');
  expect(playback().props.accessibilityLabel).toBe('Play video');
});

it('renders audio-only media with the same sound and pause controls and lets native infer local audio format', () => {
  render(
    <VideoPlayer
      uri="file:///voice-note.m4a"
      mediaKind="audio"
      muted={false}
    />,
  );
  expect(video().props.source.type).toBeUndefined();
  expect(playback().props.accessibilityLabel).toBe('Pause audio');
  ReactTestRenderer.act(() => video().props.onLoad({ duration: 20 }));
  expect(mute().props.accessibilityLabel).toBe('Mute audio');
  pressMute();
  expect(video().props.muted).toBe(true);
  expect(mute().props.accessibilityLabel).toBe('Unmute audio');
});

it('keeps errors silent and ignores late progress/end events from an inactive source', () => {
  const progress = jest.fn();
  const complete = jest.fn();
  render(
    <VideoPlayer
      uri="https://cdn.example.com/clip.mp4"
      paused
      onPlaybackProgress={progress}
      onPlaybackComplete={complete}
    />,
  );
  ReactTestRenderer.act(() => video().props.onLoad({ duration: 30 }));
  ReactTestRenderer.act(() => video().props.onProgress({ currentTime: 2 }));
  ReactTestRenderer.act(() => video().props.onEnd());
  expect(progress).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  ReactTestRenderer.act(() =>
    video().props.onError({ error: { errorString: 'Decode failed' } }),
  );
  expect(renderer.root.findAllByProps({ testID: 'native-video' })).toHaveLength(
    0,
  );
  expect(
    renderer.root.findAllByProps({ testID: 'media-mute-toggle' }),
  ).toHaveLength(0);
});

it('retains its poster, delays the spinner, and offers retry after a startup timeout', () => {
  render(
    <VideoPlayer
      uri="https://cdn.example/slow.mp4"
      poster="https://cdn.example/poster.jpg"
      muted={false}
    />,
  );
  expect(renderer.root.findByProps({ testID: 'video-poster' })).toBeTruthy();
  ReactTestRenderer.act(() => jest.advanceTimersByTime(500));
  expect(
    renderer.root.findAllByType(require('react-native').ActivityIndicator),
  ).toHaveLength(0);
  ReactTestRenderer.act(() => jest.advanceTimersByTime(20_000));
  expect(renderer.root.findByProps({ testID: 'video-poster' })).toBeTruthy();
  expect(renderer.root.findAllByProps({ testID: 'native-video' })).toHaveLength(
    0,
  );
  ReactTestRenderer.act(() =>
    renderer.root.findByProps({ testID: 'media-retry' }).props.onPress(),
  );
  expect(video().props.paused).toBe(false);
  ReactTestRenderer.act(() => video().props.onReadyForDisplay());
  ReactTestRenderer.act(() => jest.advanceTimersByTime(21_000));
  expect(renderer.root.findAllByProps({ testID: 'media-retry' })).toHaveLength(
    0,
  );
});


it('seeks through the active controller while paused and retains that pause', () => {
  const store = createClipPlaybackStore().getState;
  render(<VideoPlayer
    uri="https://cdn.example/paused.mp4"
    paused
    seekControllerId="paused"
    onSeekControllerChange={store().registerSeekController}
  />);
  ReactTestRenderer.act(() => video().props.onLoad({ duration: 40 }));
  // Registration can precede the feed's activation effect. A paused video
  // still supplies the seek duration without waiting for a progress event.
  store().setActiveClip('paused');
  expect(store()).toMatchObject({ canSeek: true, duration: 40, currentTime: 0 });
  ReactTestRenderer.act(() => { expect(store().beginScrub('paused')).toBe(true); });
  expect(mockSeek).not.toHaveBeenCalled();
  ReactTestRenderer.act(() => { expect(store().commitScrub('paused', 0.6)).toBe(24); });
  expect(mockSeek).toHaveBeenCalledTimes(1);
  expect(mockSeek).toHaveBeenCalledWith(24, 0);
  expect(video().props.paused).toBe(true);
  expect(mockResume).not.toHaveBeenCalled();
});

it('cancels a running scrub without seeking and rejects a stale release after paging', () => {
  const store = createClipPlaybackStore().getState;
  render(<VideoPlayer
    uri="https://cdn.example/playing.mp4"
    seekControllerId="playing"
    onSeekControllerChange={store().registerSeekController}
    onPlaybackProgress={(seconds, duration) => store().updateProgress('playing', seconds, duration)}
  />);
  store().setActiveClip('playing');
  ReactTestRenderer.act(() => video().props.onLoad({ duration: 60 }));
  ReactTestRenderer.act(() => video().props.onProgress({ currentTime: 12 }));
  ReactTestRenderer.act(() => { expect(store().beginScrub('playing')).toBe(true); });
  expect(video().props.paused).toBe(true);
  ReactTestRenderer.act(() => store().cancelScrub('playing'));
  expect(mockSeek).not.toHaveBeenCalled();
  expect(store().currentTime).toBe(12);
  expect(video().props.paused).toBe(false);
  expect(mockResume).toHaveBeenCalledTimes(1);

  ReactTestRenderer.act(() => {
    store().beginScrub('playing');
    store().setActiveClip('next-entry');
  });
  expect(store().commitScrub('playing', 0.9)).toBeUndefined();
  expect(mockSeek).not.toHaveBeenCalled();
  expect(mockResume).toHaveBeenCalledTimes(1);
  expect(store()).toMatchObject({ activeClipId: 'next-entry', currentTime: 0, canSeek: false });
});

it('commits one seek per release and resumes a previously playing clip', () => {
  const store = createClipPlaybackStore().getState;
  render(<VideoPlayer
    uri="https://cdn.example/playing.mp4"
    seekControllerId="playing"
    onSeekControllerChange={store().registerSeekController}
  />);
  store().setActiveClip('playing');
  ReactTestRenderer.act(() => video().props.onLoad({ duration: 60 }));
  ReactTestRenderer.act(() => { store().beginScrub('playing'); });
  expect(mockSeek).not.toHaveBeenCalled();
  ReactTestRenderer.act(() => { store().commitScrub('playing', 0.75); });
  expect(mockSeek).toHaveBeenLastCalledWith(45, 0);
  expect(mockResume).toHaveBeenCalledTimes(1);
  expect(video().props.paused).toBe(false);

  ReactTestRenderer.act(() => { store().beginScrub('playing'); });
  ReactTestRenderer.act(() => { store().commitScrub('playing', 0.25); });
  expect(mockSeek.mock.calls).toEqual([[45, 0], [15, 0]]);
  expect(store().currentTime).toBe(15);
  expect(mockResume).toHaveBeenCalledTimes(2);
});
