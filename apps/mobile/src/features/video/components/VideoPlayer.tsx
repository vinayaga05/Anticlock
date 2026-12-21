import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { IconButton } from '@/shared/components/IconButton';
import { AdaptiveGlyph } from '@/shared/components/AdaptiveGlyph';
import Video, {
  ViewType,
  OnLoadData,
  OnProgressData,
  VideoRef,
} from 'react-native-video';
import { AppIcon } from '@/shared/components/AppIcon';
import type { ClipSeekController } from '@/shared/store/clipPlaybackStore';
import { PinchZoomMedia } from '@/shared/components/PinchZoomMedia';
import { MediaTapArea } from './MediaTapArea';
import { isMissingVideoSource, isVideoDecodeError } from '../playback/isVideoDecodeError';
import { getNearFullVideoFrame } from '../playback/nearFullVideoFrame';

const clipPlaySize = 58;
const clipSpeakerSize = 46;

function PlaybackControlSlot({ size, shaded, children }: React.PropsWithChildren<{ size: number; shaded?: boolean }>) {
  return (
    <View style={[styles.playbackControlSlot, { width: size, height: size }]}>
      {shaded ? <View style={[styles.controlCircle, { width: size, height: size }]} /> : null}
      {children}
    </View>
  );
}

export type VideoSource = string | number;
export type PreviewPlayback = {
  session: number;
  maxSeconds: number;
  onLimit?: () => void;
};
export type VideoPlaybackTiming = {
  phase: 'load_start' | 'display_ready' | 'play_requested' | 'position_advanced';
  at: number;
  previewSession?: number;
  positionSeconds?: number;
};
type PlaybackStartup = {
  sourceStartedAt: number | null;
  playRequestedAt: number;
  firstFrameAt: number;
  prepared: boolean;
};
type PlaybackTelemetry = {
  scope: object;
  firstVisibleFrame: (at: number, playingPosition?: number) => void;
  progress: (position: number, at: number) => void;
  suspend: () => void;
  seek: () => void;
  nativeStopped: (at: number) => void;
  ended: (duration: number, at: number) => void;
};

export interface VideoPlayerProps {
  /** Tried after a decoder error or when the original object no longer exists. */
  compatibleUri?: VideoSource;
  uri: VideoSource;
  paused?: boolean;
  /** Persist user pause intent outside recycled feed cells. */
  onPausedChange?: (paused: boolean) => void;
  /** Restore the saved position once this source loads after a remount. */
  initialPositionSeconds?: number;
  mediaKind?: 'video' | 'audio';
  /** When true, playback has no audio. Clips/Reels should pass false. */
  muted?: boolean;
  /** When provided, muted is controlled by the caller. */
  onMutedChange?: (muted: boolean) => void;
  muteControlStyle?: StyleProp<ViewStyle>;
  transparentControls?: boolean;
  centeredControls?: boolean;
  controlsEnabled?: boolean;
  controlsBackdrop?: React.ReactNode;
  pinchToZoom?: boolean;
  pinchEscapesBounds?: boolean;
  poster?: string;
  resizeMode?: 'cover' | 'contain';
  alignNearFullHeightVideoToBottom?: boolean;
  openingAspectRatio?: number | null;
  extraBottomGapForBlur?: number;
  centerVideoInViewport?: boolean;
  onVideoDimensions?: (width: number, height: number) => void;
  /** ID used by an external full-screen Clip playback controller. */
  seekControllerId?: string;
  /** Registers an external seek controller for this playback attempt. */
  onSeekControllerChange?: (
    id: string,
    controller: ClipSeekController,
  ) => () => void;
  /** Optional, non-blocking playback signal for product analytics. */
  onPlaybackProgress?: (currentTime: number, duration: number) => void;
  /** Fired once each time native playback reaches the end. */
  onPlaybackComplete?: (duration: number) => void;
  /** Measures a visible playback impression without modifying the media controls. */
  playbackTelemetry?: PlaybackTelemetry;
  /** Reports playback failures so a feed can refresh expiring media URLs. */
  onPlaybackError?: (message: string) => void;
  /** Prepare a nearby feed item without exposing controls or playing audio. */
  preloading?: boolean;
  /** A likely swipe destination may play briefly, without audio or engagement. */
  previewPlayback?: PreviewPlayback;
  /** Identifies this video surface to the Android Clips pager. */
  nativePreviewId?: string;
  /** Reveal the native video as soon as it is ready, including while paused for preload. */
  showPreparedFrame?: boolean;
  /** Captures native load, play intent and first frame for the current source. */
  onPlaybackReady?: (startup: PlaybackStartup) => void;
  /** Report an existing first frame when this player moves to another presentation. */
  playbackReadyScope?: string;
  /** The presentation that owns this player's native view supplies its focus. */
  playbackFocusOverride?: boolean;
  /** First native playhead advance is a diagnostic, separate from visible motion. */
  onPlaybackTiming?: (event: VideoPlaybackTiming) => void;
  onBufferingChange?: (isBuffering: boolean) => void;
  onMediaDoubleTap?: () => void;
  onMediaPress?: () => void;
  onOpenFullscreen?: () => void;
}

/** Metro serves assets on the host; emulator localhost ≠ host without adb reverse. */
function rewriteMetroHostForAndroid(url: string): string {
  if (Platform.OS !== 'android' || !url) return url;
  return url.replace(/:\/\/(localhost|127\.0\.0\.1)(:\d+)?/, '://10.0.2.2$2');
}

function resolvePlaybackUri(uri: VideoSource): string {
  if (typeof uri === 'number') {
    const resolved = Image.resolveAssetSource(uri);
    return rewriteMetroHostForAndroid(resolved?.uri ?? '');
  }
  return rewriteMetroHostForAndroid(uri);
}

function redactPlaybackUri(uri: string): string {
  return uri.split(/[?#]/, 1)[0];
}

const ANDROID_VIDEO_CACHE_MB = 256;
const CLIP_PRELOAD_BUFFER_SECONDS = 1.5;
const PREVIEW_MAX_WALL_MS = 350;
const PREVIEW_RESET_TIMEOUT_MS = 150;
const ANDROID_CLIP_BUFFER_CONFIG = {
  minBufferMs: 2_500,
  maxBufferMs: 5_000,
  bufferForPlaybackMs: 750,
  bufferForPlaybackAfterRebufferMs: 1_500,
  backBufferDurationMs: 1_000,
  cacheSizeMB: ANDROID_VIDEO_CACHE_MB,
} as const;
const ANDROID_FEED_BUFFER_CONFIG = {
  ...ANDROID_CLIP_BUFFER_CONFIG,
  minBufferMs: CLIP_PRELOAD_BUFFER_SECONDS * 1000,
};

function toSource(playbackUri: string, mediaKind: 'video' | 'audio', feedPreview: boolean) {
  if (!playbackUri) return undefined;
  const bufferConfig =
    Platform.OS === 'android'
      ? (feedPreview ? ANDROID_FEED_BUFFER_CONFIG : ANDROID_CLIP_BUFFER_CONFIG)
      : undefined;
  if (
    /\.m3u8(\?|$)/i.test(playbackUri) ||
    playbackUri.includes('/manifest/video.m3u8')
  ) {
    return { uri: playbackUri, type: 'm3u8' as const, bufferConfig };
  }
  if (
    mediaKind === 'video' &&
    /\.mp4(\?|$)/i.test(playbackUri)
  ) {
    return { uri: playbackUri, type: 'mp4' as const, bufferConfig };
  }
  // Metro asset URIs: http://localhost:8081/assets/...
  return { uri: playbackUri, bufferConfig };
}

export function VideoPlayer({
  compatibleUri,
  uri,
  paused = false,
  muted = true,
  onMutedChange,
  muteControlStyle,
  transparentControls = false,
  centeredControls = false,
  controlsEnabled = true,
  controlsBackdrop,
  pinchToZoom = false,
  pinchEscapesBounds = false,
  onPausedChange,
  initialPositionSeconds = 0,
  mediaKind = 'video',
  poster,
  resizeMode = 'cover',
  alignNearFullHeightVideoToBottom = false,
  openingAspectRatio,
  extraBottomGapForBlur,
  centerVideoInViewport = false,
  onVideoDimensions,
  seekControllerId,
  onSeekControllerChange,
  onPlaybackProgress,
  onPlaybackComplete,
  playbackTelemetry,
  onPlaybackError,
  preloading = false,
  previewPlayback,
  nativePreviewId,
  showPreparedFrame = false,
  onPlaybackReady,
  playbackReadyScope,
  playbackFocusOverride,
  onPlaybackTiming,
  onBufferingChange,
  onMediaDoubleTap,
  onMediaPress,
  onOpenFullscreen,
}: VideoPlayerProps) {
  const ref = useRef<VideoRef>(null);
  const durationRef = useRef(0);
  const positionRef = useRef(0);
  const pendingSeek = useRef<{ seconds: number; until: number } | null>(null);
  const scrub = useRef<{ key: string; shouldResume: boolean } | null>(null);
  const [scrubbingAttempt, setScrubbingAttempt] = useState<string | null>(null);
  const screenFocused = useIsFocused();
  const isFocused = playbackFocusOverride ?? screenFocused;
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === 'active',
  );
  const [localPaused, setLocalPaused] = useState(false);
  const [localMuted, setLocalMuted] = useState(muted);
  const [interrupted, setInterrupted] = useState(false);
  const restoredPosition = useRef(false);
  const isMuted = onMutedChange ? muted : localMuted;
  const userPaused = onPausedChange ? paused : localPaused;
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [showLoading, setShowLoading] = useState(false);
  const posterOpacity = useRef(new Animated.Value(1)).current;
  const originalUri = useMemo(() => resolvePlaybackUri(uri), [uri]);
  const [undecodableUri, setUndecodableUri] = useState<string | null>(null);
  const playbackUri = undecodableUri === originalUri && compatibleUri !== undefined
    ? resolvePlaybackUri(compatibleUri) : originalUri;
  const attemptKey = `${playbackUri}:${attempt}`;
  const startup = useRef<{
    key: string;
    sourceStartedAt: number | null;
    playRequestedAt: number | null;
    firstFrameAt: number | null;
    prepared: boolean;
    reported: boolean;
    failedWhilePreparing: boolean;
  } | null>(null);
  if (startup.current?.key !== attemptKey) {
    startup.current = {
      key: attemptKey,
      sourceStartedAt: null,
      playRequestedAt: null,
      firstFrameAt: null,
      prepared: false,
      reported: false,
      failedWhilePreparing: false,
    };
  }
  const timing = startup.current;
  const [readyAttempt, setReadyAttempt] = useState<typeof timing | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number }>();
  const [videoAspect, setVideoAspect] = useState<{ attempt: typeof timing; ratio: number | null }>();
  const fitOnOpen = alignNearFullHeightVideoToBottom && resizeMode === 'contain' && mediaKind === 'video';
  const loadedAspect = videoAspect?.attempt === timing ? videoAspect : undefined;
  const knownAspect = loadedAspect?.ratio ?? openingAspectRatio ?? 0;
  // The decoder can announce a frame before either its dimensions or the
  // viewport. Keep that frame hidden and paused until we can place it.
  const framePositionReady = !fitOnOpen || Boolean(viewport && loadedAspect);
  const ready = readyAttempt === timing && framePositionReady;
  const fittedVideoStyle = fitOnOpen && viewport
    ? getNearFullVideoFrame(viewport, knownAspect, Boolean(poster), extraBottomGapForBlur, centerVideoInViewport)
    : undefined;
  const canShowPoster = !fitOnOpen || failed || (viewport &&
    (Boolean(loadedAspect) || (Number.isFinite(knownAspect) && knownAspect > 0)));
  const currentAttempt = useRef(timing);
  currentAttempt.current = timing;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const isCurrentAttempt = () =>
    mounted.current && currentAttempt.current === timing;
  // Playback state must not recreate the source: the adjacent preloaded
  // player is promoted by toggling `paused`, not by reloading its manifest.
  const source = useMemo(
    () => toSource(playbackUri, mediaKind, showPreparedFrame),
    [playbackUri, mediaKind, showPreparedFrame],
  );
  const previewRun = useRef<{
    attempt: typeof timing;
    session: number;
    start: number;
    limited: boolean;
  } | null>(null);
  const [limited, setLimited] = useState<{ attempt: typeof timing; session: number } | null>(null);
  const [resetting, setResetting] = useState<{ attempt: typeof timing; seconds: number } | null>(null);
  const previewSession = preloading ? previewPlayback?.session : undefined;
  const previewBudget = Math.min(0.25, previewPlayback?.maxSeconds ?? 0);
  const existingPreview = previewRun.current;
  const previewEligible = previewSession !== undefined && previewBudget > 0 &&
    ready && duration > 0 && mediaKind === 'video' && isFocused && appActive &&
    !failed && !interrupted &&
    (existingPreview?.attempt === timing || duration - positionRef.current > previewBudget + 0.05);
  const abandonedPreview = existingPreview?.attempt === timing &&
    (preloading ? !previewEligible || existingPreview.session !== previewSession : !controlsEnabled);
  const previewing = previewEligible && resetting?.attempt !== timing && !abandonedPreview &&
    !(limited?.attempt === timing && limited.session === previewSession);
  // Pause on tab blur / navigation away / app background so audio does not
  // keep playing under other screens.
  const playbackPaused =
    !framePositionReady ||
    failed ||
    interrupted ||
    !isFocused ||
    !appActive ||
    resetting?.attempt === timing ||
    (preloading ? !previewing : userPaused || paused);
  const isPaused = playbackPaused || scrubbingAttempt === attemptKey;
  const preloadBufferSeconds = showPreparedFrame ? CLIP_PRELOAD_BUFFER_SECONDS : 1;
  const latestPlaybackPaused = useRef(playbackPaused);
  latestPlaybackPaused.current = playbackPaused;
  const latestControlsEnabled = useRef(controlsEnabled);
  latestControlsEnabled.current = controlsEnabled;

  const onTiming = useRef(onPlaybackTiming);
  onTiming.current = onPlaybackTiming;
  const interval = useRef<{
    attempt: typeof timing;
    start: number;
    session?: number;
    reportedAdvance: boolean;
  } | null>(null);
  const previewLimit = useRef(previewPlayback?.onLimit);
  previewLimit.current = previewPlayback?.onLimit;

  useLayoutEffect(() => {
    const priorRun = previewRun.current;
    if (priorRun && (priorRun.attempt !== timing || abandonedPreview || !preloading)) {
      previewRun.current = null;
      if (abandonedPreview) {
        ref.current?.pause?.();
        positionRef.current = priorRun.start;
        if (!timing.reported) timing.playRequestedAt = null;
        setLimited({ attempt: timing, session: priorRun.session });
        setResetting({ attempt: timing, seconds: priorRun.start });
        ref.current?.seek(priorRun.start, 0);
      }
    }
    if (previewing && previewSession !== undefined && !previewRun.current) {
      previewRun.current = { attempt: timing, session: previewSession, start: positionRef.current, limited: false };
    }
  }, [abandonedPreview, preloading, previewing, previewSession, timing]);

  useEffect(() => {
    if (!resetting || resetting.attempt !== timing) return;
    // A seek inside already-buffered Android media may not emit onSeek while
    // paused. The native seek is posted before the next playback request.
    const timeout = setTimeout(() => setResetting(current => current === resetting ? null : current), PREVIEW_RESET_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [resetting, timing]);

  const stopPreviewAtLimit = useCallback((run: NonNullable<typeof previewRun.current>) => {
    if (run.limited || previewRun.current !== run || currentAttempt.current !== run.attempt) return;
    run.limited = true;
    ref.current?.pause?.();
    setLimited({ attempt: run.attempt, session: run.session });
    previewLimit.current?.();
  }, []);

  useLayoutEffect(() => {
    const run = previewRun.current;
    if (!previewing || !run || isPaused) return;
    const timeout = setTimeout(
      () => stopPreviewAtLimit(run),
      Math.min(PREVIEW_MAX_WALL_MS, previewBudget * 1000 + 100),
    );
    return () => clearTimeout(timeout);
  }, [isPaused, previewBudget, previewing, previewSession, stopPreviewAtLimit, timing]);

  const currentPreviewSession = useRef(previewSession);
  currentPreviewSession.current = previewSession;
  useLayoutEffect(() => {
    // The prop transitions to playing in this commit. Keep the preview's
    // request timestamp on promotion so it reflects when playback began.
    if (isPaused) {
      interval.current = null;
      return;
    }
    const at = Date.now();
    const session = currentPreviewSession.current;
    const start = positionRef.current;
    timing.playRequestedAt ??= at;
    interval.current = { attempt: timing, session, start, reportedAdvance: false };
    onTiming.current?.({ phase: 'play_requested', at, previewSession: session, positionSeconds: start });
  }, [isPaused, timing]);

  const latestPaused = useRef(isPaused);
  latestPaused.current = isPaused;
  const telemetry = useRef(playbackTelemetry);
  telemetry.current = playbackTelemetry;
  const nativePlayingAttempt = useRef<typeof timing | null>(null);
  const bufferingAttempt = useRef<typeof timing | null>(null);

  useLayoutEffect(() => {
    if (isPaused) telemetry.current?.suspend();
  }, [isPaused, timing]);
  useLayoutEffect(() => {
    telemetry.current?.suspend();
  }, [timing]);

  const telemetryScope = playbackTelemetry?.scope;
  useEffect(() => {
    if (!telemetryScope || !ready || failed || preloading || !controlsEnabled || !isFocused || !appActive) return;
    // Readiness can arrive while a neighbor is offscreen. Wait for the commit
    // that both reveals the native frame and promotes its page to active.
    const frame = requestAnimationFrame(() => {
      if (currentAttempt.current !== timing || telemetry.current?.scope !== telemetryScope) return;
      telemetry.current.firstVisibleFrame(performance.now(),
        nativePlayingAttempt.current === timing && bufferingAttempt.current !== timing && !latestPaused.current
          ? positionRef.current : undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [appActive, controlsEnabled, failed, isFocused, preloading, ready, telemetryScope, timing]);

  // Native commands close the small update window during a visibility/focus change.
  useEffect(() => {
    if (isPaused) ref.current?.pause?.();
  }, [isPaused]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      setAppActive(next === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    setFailed(false);
    setErrorMsg(null);
    setLocalPaused(false);
    setLocalMuted(muted);
    setInterrupted(false);
    restoredPosition.current = false;
    durationRef.current = 0;
    positionRef.current = 0;
    pendingSeek.current = null;
    scrub.current = null;
    setScrubbingAttempt(null);
    setDuration(0);
    setShowLoading(false);
    posterOpacity.stopAnimation();
    posterOpacity.setValue(1);
    // Reset mute to the caller's default only when the clip source changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- muted is an initial value per uri
  }, [playbackUri, posterOpacity, attempt]);

  useEffect(() => {
    if (!preloading && controlsEnabled && timing.failedWhilePreparing) {
      timing.failedWhilePreparing = false;
      setAttempt(value => value + 1);
    }
  }, [controlsEnabled, preloading, timing]);

  useEffect(() => {
    if (ready || failed || preloading || userPaused || paused) {
      setShowLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowLoading(true), 700);
    return () => clearTimeout(timer);
  }, [failed, preloading, ready, userPaused, paused]);

  useEffect(() => {
    if (
      ready ||
      failed ||
      preloading ||
      userPaused ||
      paused ||
      !isFocused ||
      !appActive
    )
      return;
    const deadline = setTimeout(() => {
      setFailed(true);
      setShowLoading(false);
      posterOpacity.stopAnimation();
      posterOpacity.setValue(1);
      setErrorMsg('Loading took too long. Try again.');
    }, 20_000);
    return () => clearTimeout(deadline);
  }, [
    ready,
    failed,
    userPaused,
    paused,
    preloading,
    isFocused,
    appActive,
    attempt,
    playbackUri,
    posterOpacity,
  ]);

  const handleReadyForDisplay = useCallback(() => {
    if (failed) return;
    if (timing.firstFrameAt === null) {
      timing.firstFrameAt = Date.now();
      onTiming.current?.({ phase: 'display_ready', at: timing.firstFrameAt });
    }
    if (preloading) timing.prepared = true;
    setReadyAttempt(timing);
    setShowLoading(false);
  }, [failed, preloading, timing]);

  useEffect(() => {
    if (!ready || failed || preloading || showPreparedFrame) return;
    Animated.timing(posterOpacity, {
      toValue: 0,
      duration: 140,
      useNativeDriver: true,
    }).start();
  }, [failed, posterOpacity, preloading, ready, showPreparedFrame]);

  const reportedReady = useRef<{ timing: typeof timing; scope?: string } | null>(null);
  useEffect(() => {
    if (!ready || isPaused || preloading || !onPlaybackReady) return;
    if (reportedReady.current?.timing === timing && reportedReady.current.scope === playbackReadyScope) return;
    const { sourceStartedAt, playRequestedAt, firstFrameAt, prepared } = timing;
    if (playRequestedAt === null || firstFrameAt === null) return;
    timing.reported = true;
    reportedReady.current = { timing, scope: playbackReadyScope };
    onPlaybackReady({ sourceStartedAt, playRequestedAt, firstFrameAt, prepared });
  }, [isPaused, onPlaybackReady, playbackReadyScope, preloading, ready, timing]);

  const handleLoad = (data: OnLoadData) => {
    // AVPlayer and ExoPlayer report display dimensions after applying rotation.
    const size = data.naturalSize;
    if (mediaKind === 'video') {
      if (size) onVideoDimensions?.(size.width, size.height);
      const ratio = size ? size.width / size.height : 0;
      setVideoAspect({ attempt: timing, ratio: Number.isFinite(ratio) && ratio > 0 ? ratio : null });
    }
    const mediaDuration = Number.isFinite(data.duration) ? data.duration : 0;
    durationRef.current = mediaDuration;
    setDuration(mediaDuration);
    setFailed(false);
    setErrorMsg(null);
    if (!restoredPosition.current && mediaDuration > 0) {
      restoredPosition.current = true;
      const position = Number.isFinite(initialPositionSeconds)
        ? Math.min(
            Math.max(0, initialPositionSeconds),
            Math.max(0, mediaDuration - 0.05),
          )
        : 0;
      positionRef.current = position;
      if (interval.current?.attempt === timing && !interval.current.reportedAdvance) {
        interval.current.start = position;
      }
      if (position > 0) {
        telemetry.current?.seek();
        ref.current?.seek(position);
      }
    }
    // An audio source has no video frame to emit onReadyForDisplay.
    if (mediaKind === 'audio') handleReadyForDisplay();
  };

  const handleProgress = (data: OnProgressData) => {
    const mediaDuration = Math.max(0, durationRef.current);
    const currentTime = Math.min(Math.max(0, data.currentTime), mediaDuration);
    if (
      !isCurrentAttempt() || latestPaused.current || scrub.current?.key === attemptKey
    ) return;
    const pending = pendingSeek.current;
    if (pending && Math.abs(currentTime - pending.seconds) > 1 && Date.now() < pending.until) return;
    pendingSeek.current = null;
    positionRef.current = currentTime;
    const currentInterval = interval.current;
    if (currentInterval?.attempt === timing &&
        !currentInterval.reportedAdvance && currentTime > currentInterval.start + 0.008) {
      currentInterval.reportedAdvance = true;
      onTiming.current?.({
        phase: 'position_advanced',
        at: Date.now(),
        previewSession: currentInterval.session,
        positionSeconds: currentTime,
      });
    }
    if (preloading) {
      const run = previewRun.current;
      if (run?.attempt === timing && currentTime - run.start >= previewBudget) stopPreviewAtLimit(run);
      return;
    }
    if (!controlsEnabled) return;
    if (ready && nativePlayingAttempt.current === timing && bufferingAttempt.current !== timing) {
      telemetry.current?.progress(currentTime, performance.now());
    }
    onPlaybackProgress?.(currentTime, mediaDuration);
  };

  useEffect(() => {
    if (
      !seekControllerId || !onSeekControllerChange || failed ||
      duration <= 0 || durationRef.current <= 0
    ) return;
    const current = () => mounted.current && currentAttempt.current === timing;
    return onSeekControllerChange(seekControllerId, {
      duration,
      getPosition: () => positionRef.current,
      pauseForScrub: () => {
        if (!current() || !ref.current || !latestControlsEnabled.current) return false;
        telemetry.current?.suspend();
        scrub.current = { key: attemptKey, shouldResume: !latestPlaybackPaused.current };
        ref.current.pause?.();
        setScrubbingAttempt(attemptKey);
        return true;
      },
      finishScrub: (seconds, resume = true) => {
        if (!current() || !ref.current) return;
        const wasScrubbing = scrub.current?.key === attemptKey ? scrub.current : null;
        if (wasScrubbing) scrub.current = null;
        let target: number | undefined;
        if (seconds !== undefined && durationRef.current > 0 && latestControlsEnabled.current) {
          telemetry.current?.seek();
          target = Math.min(Math.max(0, durationRef.current - 0.05), Math.max(0, seconds));
          pendingSeek.current = { seconds: target, until: Date.now() + 800 };
          positionRef.current = target;
          ref.current.seek(target, 0);
        }
        if (wasScrubbing) {
          setScrubbingAttempt(null);
          if (
            resume && wasScrubbing.shouldResume && latestControlsEnabled.current &&
            !latestPlaybackPaused.current &&
            AppState.currentState === 'active'
          ) {
            ref.current.resume?.();
          }
        }
        return target;
      },
    });
  }, [attemptKey, duration, failed, onSeekControllerChange, seekControllerId, timing]);

  const togglePlayback = () => {
    onMediaPress?.();
    if (failed || preloading || !controlsEnabled) return;
    // Permanent Android focus loss requires an explicit Play to request focus again.
    if (interrupted) {
      setInterrupted(false);
      if (onPausedChange) onPausedChange(false);
      else setLocalPaused(false);
      return;
    }
    if (onPausedChange) onPausedChange(!userPaused);
    else setLocalPaused(value => !value);
  };
  const playbackLabel = onOpenFullscreen
    ? 'Open video full screen'
    : `${isPaused ? 'Play' : 'Pause'} ${mediaKind}`;
  const onTap = onOpenFullscreen ?? togglePlayback;
  const showClipPauseControls = centeredControls && (userPaused || paused || interrupted)
    && isFocused && appActive && ready && !failed;
  const showPauseOverlay = centeredControls ? showClipPauseControls : (userPaused || interrupted) && ready;
  const playIcon = (
    <AdaptiveGlyph enabled={!centeredControls} fallback="#fff">
      {ink => <AppIcon name="play" size={centeredControls ? 26 : transparentControls ? 30 : 36} color={ink} fill={ink} strokeWidth={0} />}
    </AdaptiveGlyph>
  );
  const muteButton = (
    <IconButton
      testID="media-mute-toggle"
      name={isMuted ? 'mute' : 'volume'}
      variant={centeredControls ? 'plain' : transparentControls ? 'over-media' : 'media'}
      adaptiveGlyph={!centeredControls}
      color={centeredControls ? '#fff' : undefined}
      accessibilityLabel={isMuted ? 'Unmute audio' : 'Mute audio'}
      active={isMuted}
      hitSlop={transparentControls || centeredControls ? undefined : 8}
      onPress={event => {
        event.stopPropagation();
        if (onMutedChange) onMutedChange(!isMuted);
        else setLocalMuted(value => !value);
      }}
    />
  );

  const zoomable = pinchToZoom && mediaKind === 'video';
  const surface = (
    <>
      {source && !failed ? (
        <Video
          key={`${playbackUri}:${attempt}`}
          ref={ref}
          nativeID={nativePreviewId}
          source={source}
          style={[
            styles.video,
            fittedVideoStyle,
            !ready && (poster || fitOnOpen) ? styles.transparentFrame : null,
          ]}
          resizeMode={resizeMode}
          controls={false}
          viewType={Platform.OS === 'android' ? ViewType.TEXTURE : undefined}
          hideShutterView
          repeat={!preloading}
          paused={isPaused}
          muted={preloading || isMuted}
          playInBackground={false}
          playWhenInactive={false}
          ignoreSilentSwitch="ignore"
          mixWithOthers="mix"
          shutterColor="transparent"
          // A prepared Clips frame can start from its existing buffer. Leave
          // AVPlayer's wait policy enabled for cold loads and other players.
          automaticallyWaitsToMinimizeStalling={!(Platform.OS === 'ios' && showPreparedFrame && ready && preloading)}
          preferredForwardBufferDuration={preloading ? preloadBufferSeconds : 5}
          // Keep a positive interval when preview ends. Fabric resets a
          // removed numeric prop to zero, which AVPlayer cannot schedule.
          progressUpdateInterval={previewing || onPlaybackTiming ? 50 : playbackTelemetry ? 100 : 250}
          maxBitRate={0}
          reportBandwidth={!preloading && Platform.OS === 'android'}
          onLoadStart={() => {
            if (!isCurrentAttempt() || timing.sourceStartedAt !== null) return;
            timing.sourceStartedAt = Date.now();
            onTiming.current?.({ phase: 'load_start', at: timing.sourceStartedAt });
          }}
          onLoad={data => {
            if (isCurrentAttempt()) handleLoad(data);
          }}
          onAudioFocusChanged={({ hasAudioFocus }) => {
            if (isCurrentAttempt() && !preloading && latestControlsEnabled.current)
              setInterrupted(!hasAudioFocus);
          }}
          onAudioBecomingNoisy={() => {
            if (!isCurrentAttempt() || preloading || !controlsEnabled) return;
            if (onPausedChange) onPausedChange(true);
            else setLocalPaused(true);
          }}
          onBuffer={({ isBuffering }) => {
            if (!isCurrentAttempt()) return;
            bufferingAttempt.current = isBuffering ? timing : null;
            if (isBuffering) telemetry.current?.suspend();
            if (ready && !preloading) onBufferingChange?.(isBuffering);
          }}
          onPlaybackStateChanged={({ isPlaying }) => {
            if (!isCurrentAttempt()) return;
            nativePlayingAttempt.current = isPlaying ? timing : null;
            if (isPlaying && ready && !latestPaused.current && bufferingAttempt.current !== timing) {
              telemetry.current?.suspend();
              telemetry.current?.progress(positionRef.current, performance.now());
            } else if (!isPlaying) {
              telemetry.current?.nativeStopped(performance.now());
            }
          }}
          onProgress={handleProgress}
          onSeek={({ seekTime }) => {
            if (isCurrentAttempt()) telemetry.current?.seek();
            if (isCurrentAttempt() && resetting?.attempt === timing && Math.abs(seekTime - resetting.seconds) < 0.05) {
              setResetting(current => current === resetting ? null : current);
            }
          }}
          onEnd={() => {
            if (!isCurrentAttempt() || latestPaused.current || scrub.current?.key === attemptKey) return;
            if (preloading) {
              const run = previewRun.current;
              if (run?.attempt === timing) stopPreviewAtLimit(run);
              return;
            }
            if (!controlsEnabled) return;
            telemetry.current?.ended(durationRef.current, performance.now());
            onPlaybackComplete?.(Math.max(0, durationRef.current));
          }}
          onError={e => {
            if (!isCurrentAttempt()) return;
            telemetry.current?.suspend();
            if (playbackUri === originalUri && compatibleUri !== undefined &&
                resolvePlaybackUri(compatibleUri) !== originalUri &&
                (isVideoDecodeError(e?.error ?? {}) || isMissingVideoSource(e?.error ?? {}))) {
              posterOpacity.stopAnimation();
              posterOpacity.setValue(1);
              setReadyAttempt(null);
              setUndecodableUri(originalUri);
              return;
            }
            const msg =
              e?.error?.errorString ||
              e?.error?.localizedDescription ||
              'Playback failed';
            if (__DEV__) {
              console.warn(
                '[VideoPlayer]',
                msg,
                redactPlaybackUri(playbackUri),
                e?.error,
              );
            }
            onPlaybackError?.(msg);
            timing.failedWhilePreparing = preloading;
            posterOpacity.stopAnimation();
            posterOpacity.setValue(1);
            setFailed(true);
            setReadyAttempt(null);
            setErrorMsg(msg);
          }}
          onReadyForDisplay={() => {
            if (isCurrentAttempt()) handleReadyForDisplay();
          }}
        />
      ) : null}
      {poster && canShowPoster && (!showPreparedFrame || !ready || failed) ? (
        <Animated.Image
          testID="video-poster"
          source={{ uri: poster }}
          resizeMode={resizeMode}
          style={[styles.poster, fittedVideoStyle, { opacity: posterOpacity }]}
        />
      ) : null}
      {mediaKind === 'audio' ? (
        <View style={styles.audioPresentation} pointerEvents="none">
          <AppIcon name="music" size={48} color="#fff" />
          <Text style={styles.audioLabel}>Audio</Text>
        </View>
      ) : null}
    </>
  );
  const controls = (
    <>
      {controlsBackdrop}
      {controlsEnabled && !preloading && (onMediaDoubleTap || zoomable) && !failed ? (
        <MediaTapArea
          onDoubleTap={onMediaDoubleTap}
          onSingleTap={onTap}
          accessibilityLabel={playbackLabel}
        />
      ) : controlsEnabled && !preloading ? (
        <Pressable
          testID="video-playback-toggle"
          style={styles.playbackToggle}
          onPress={onTap}
          accessibilityRole="button"
          accessibilityLabel={playbackLabel}
          accessibilityState={{ disabled: failed }}
        />
      ) : null}
      {showLoading && !ready && !failed ? (
        <View style={styles.loadingBadge} pointerEvents="none">
          <ActivityIndicator color="#fff" />
        </View>
      ) : null}
      {failed && controlsEnabled && !preloading ? (
        <View style={styles.recovery}>
          <Text style={styles.failText}>Unable to load this {mediaKind}</Text>
          <Pressable
            testID="media-retry"
            accessibilityRole="button"
            accessibilityLabel="Retry media"
            onPress={() => setAttempt(value => value + 1)}
            style={styles.retryButton}
          >
            <Text style={styles.failText}>Try again</Text>
          </Pressable>
          {__DEV__ && errorMsg ? (
            <Text style={styles.failHint} numberOfLines={2}>
              {errorMsg}
            </Text>
          ) : null}
        </View>
      ) : null}
      {controlsEnabled && !preloading && showPauseOverlay ? (
        <View style={styles.pauseOverlay} pointerEvents="none" testID="video-play-overlay">
          <PlaybackControlSlot shaded={centeredControls} size={centeredControls ? clipPlaySize : transparentControls ? 56 : 72}>
            <View style={styles.playIcon}>{playIcon}</View>
          </PlaybackControlSlot>
        </View>
      ) : null}
      {controlsEnabled && !preloading && source && !failed && (!centeredControls || showClipPauseControls) ? (
        <View style={[centeredControls ? styles.centerMuteButton : styles.muteButton, muteControlStyle]} pointerEvents="box-none">
          {centeredControls ? <PlaybackControlSlot size={clipSpeakerSize}><View pointerEvents="none" style={[styles.controlCircle, styles.soundCircle]} />{muteButton}</PlaybackControlSlot> : muteButton}
        </View>
      ) : null}
    </>
  );

  return (
    <View
      style={[styles.container, poster && !fitOnOpen ? styles.transparent : null]}
      onLayout={fitOnOpen ? event => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) {
          setViewport(previous => previous?.width === width && previous.height === height
            ? previous : { width, height });
        }
      } : undefined}>
      {poster && canShowPoster && !failed && fittedVideoStyle ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Image
            testID="video-gap-backdrop"
            source={{ uri: poster }}
            resizeMode="cover"
            blurRadius={24}
            style={styles.gapBackdrop}
          />
        </View>
      ) : null}
      {zoomable ? (
        <PinchZoomMedia mediaKey={attemptKey} focusedOverride={playbackFocusOverride} liftOnPinch={pinchEscapesBounds}
          enabled={controlsEnabled && !preloading && !failed} overlay={controls}>
          {surface}
        </PinchZoomMedia>
      ) : <>{surface}{controls}</>}
    </View>
  );
}

const styles = StyleSheet.create({
  loadingBadge: {
    position: 'absolute',
    left: 16,
    bottom: 16,
    padding: 10,
    borderRadius: 24,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  recovery: {
    position: 'absolute',
    bottom: 24,
    alignSelf: 'center',
    padding: 16,
    gap: 10,
    alignItems: 'center',
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.7)',
  },
  retryButton: {
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#fff',
  },
  transparent: { backgroundColor: 'transparent' },
  transparentFrame: { opacity: 0 },
  // A video surface is rendered by a native AVPlayer layer on iOS. Give that
  // layer one explicit, clipped viewport so its intrinsic video size can
  // never participate in the Reel cell's layout as playback starts/stops.
  container: {
    flex: 1,
    minHeight: 0,
    backgroundColor: '#000',
    overflow: 'hidden',
  },
  video: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  gapBackdrop: { width: '100%', height: '100%', opacity: 0.65 },
  poster: {
    ...StyleSheet.absoluteFill,
    width: '100%',
    height: '100%',
  },
  playbackToggle: {
    ...StyleSheet.absoluteFill,
  },
  pauseOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playIcon: {
    // Slight optical nudge so the play triangle reads centered
    paddingLeft: 4,
  },
  muteButton: {
    position: 'absolute',
    right: 12,
    bottom: 16,
  },
  centerMuteButton: {
    position: 'absolute',
    alignSelf: 'center',
    top: '50%',
    marginTop: -(clipPlaySize / 2 + 8 + clipSpeakerSize),
  },
  controlCircle: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: 'rgba(17, 22, 29, 0.42)',
  },
  soundCircle: { width: 36, height: 36 },
  playbackControlSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioPresentation: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#171d37',
    gap: 12,
  },
  audioLabel: { color: '#fff', fontSize: 16, fontWeight: '600' },
  loading: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000',
    paddingHorizontal: 24,
    gap: 8,
  },
  loadingOverPoster: {
    backgroundColor: 'transparent',
  },
  failText: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 14,
    fontWeight: '600',
  },
  failHint: {
    color: 'rgba(255,255,255,0.45)',
    fontSize: 11,
    textAlign: 'center',
  },
});
