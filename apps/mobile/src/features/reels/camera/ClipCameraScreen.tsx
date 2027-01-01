import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  useMicrophonePermission,
  useVideoOutput,
  type Recorder,
} from 'react-native-vision-camera';
import { captureClipVideo } from '@/features/reels/media/clipMediaPicker';
import { getVideoInfo, toMediaUri } from '@anticlock/react-native-clip-editor';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { GlassFill, GlassIconButton, HIT } from '@/features/reels/ui/GlassIconButton';
import {
  CreationModePicker,
  type CreationMode,
} from '@/features/reels/components/CreationCameraShell';
import {
  MAX_CLIP_SEGMENTS,
  MAX_CLIP_DURATION_SECONDS,
  RECORD_LIMITS_S,
  formatSeconds,
  totalDurationMs,
  type ClipSource,
  type RecordLimitSeconds,
} from '@/features/reels/editor/clipEditModel';
import { RecordProgressRing } from './RecordProgressRing';

type Props = {
  mode: CreationMode;
  onModeChange: (mode: CreationMode) => void;
  onClose: () => void;
  onGallery: () => void;
  /** Recorded takes, kept by the parent so "Back" from the editor keeps them. */
  segments: ClipSource[];
  onSegmentsChange: (segments: ClipSource[]) => void;
  onDone: (segments: ClipSource[]) => void;
  onCaptureBusyChange?: (busy: boolean) => void;
};

const RING = 96;
const MIN_TAKE_MS = 300;
const HOLD_THRESHOLD_MS = 450;
const DEFAULT_LIMIT: RecordLimitSeconds = 30;

function makeId() {
  return `take-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function DurationChoices({
  limit,
  recordedMs = 0,
  onChange,
}: {
  limit: RecordLimitSeconds;
  recordedMs?: number;
  onChange?: (value: RecordLimitSeconds) => void;
}) {
  return (
    <View style={styles.pills}>
      {RECORD_LIMITS_S.map(value => {
        const disabled = value * 1000 < recordedMs;
        const active = value === limit;
        return (
          <PressableScale
            key={value}
            onPress={onChange ? () => onChange(value) : undefined}
            disabled={disabled}
            accessibilityLabel={value === MAX_CLIP_DURATION_SECONDS ? '3 minute limit' : `${value} second limit`}
            style={active ? [styles.pill, styles.pillActive] : disabled ? [styles.pill, styles.pillDisabled] : styles.pill}
          >
            <Text style={[styles.pillText, active && styles.pillTextActive]}>
              {value === MAX_CLIP_DURATION_SECONDS ? '3m' : value}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

function ClipGalleryButton({ onPress }: { onPress?: () => void }) {
  return (
    <PressableScale onPress={onPress} accessibilityLabel="Open gallery" style={styles.gallery}>
      {onPress ? <GlassFill radius={10} /> : null}
      <AppIcon name="images" size={17} color="#fff" strokeWidth={2} />
      <Text style={styles.galleryLabel}>Gallery</Text>
    </PressableScale>
  );
}

/** Renders the uploader during a swipe without mounting native camera or recorder hooks. */
export function ClipCameraSwipePreview() {
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="clip-camera-swipe-preview"
      style={styles.root}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={styles.placeholder}>
        <AppIcon name="camera" size={40} color="rgba(255,255,255,0.9)" strokeWidth={1.5} />
      </View>
      <View style={[styles.topBar, { top: insets.top + 8 }]}>
        <GlassIconButton icon="close" accessibilityLabel="Close creator" iconSize={24} bare />
      </View>
      <View style={[styles.rail, { top: insets.top + 8 }]}>
        <GlassIconButton icon="switch-camera" accessibilityLabel="Switch camera" bare />
        <GlassIconButton icon="timer" accessibilityLabel="Duration" badge={String(DEFAULT_LIMIT)} bare />
      </View>
      <View style={[styles.bottom, { paddingBottom: insets.bottom }]}>
        <DurationChoices limit={DEFAULT_LIMIT} />
        <View style={styles.captureRow}>
          <View style={styles.side}><ClipGalleryButton /></View>
          <View style={styles.captureWrap}>
            <RecordProgressRing size={RING} strokeWidth={5} recorded={0} live={0} marks={[]} />
            <View style={styles.captureOuter}><View style={styles.captureInner} /></View>
          </View>
          <View style={styles.side} />
        </View>
        <CreationModePicker mode="reel" />
      </View>
    </View>
  );
}

/**
 * Reels camera: tap or hold to record multiple takes (segments) up to the
 * selected limit, flip camera, torch, undo the last take, then continue to the
 * editor. Built on VisionCamera v5.
 */
export function ClipCameraScreen({
  mode,
  onModeChange,
  onClose,
  onGallery,
  segments,
  onSegmentsChange,
  onDone,
  onCaptureBusyChange,
}: Props) {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [position, setPosition] = useState<'back' | 'front'>('back');
  const [torch, setTorch] = useState(false);
  const [limitS, setLimitS] = useState(DEFAULT_LIMIT);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [finishingTake, setFinishingTake] = useState(false);
  const [liveMs, setLiveMs] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const [silentRecovery, setSilentRecovery] = useState(false);
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [systemCameraOpen, setSystemCameraOpen] = useState(false);
  const [leavingCamera, setLeavingCamera] = useState(false);
  const cameraRunning = useRef(false);
  const afterCameraStops = useRef<(() => void) | null>(null);
  const [durationsOpen, setDurationsOpen] = useState(true);

  const cameraPermission = useCameraPermission();
  const micPermission = useMicrophonePermission();
  const device = useCameraDevice(position);
  const videoOutput = useVideoOutput({
    enableAudio: micPermission.hasPermission && !silentRecovery,
    fileType: Platform.OS === 'ios' ? 'mov' : 'mp4',
    // The iOS movie-file output can abort while detaching from a stopped session.
    // The frame recorder writes the MOV without that output.
    enablePersistentRecorder: Platform.OS === 'ios',
  });

  const recorderRef = useRef<Recorder | null>(null);
  const startedAtRef = useRef(0);
  const pressAtRef = useRef(0);
  const pressStartedRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;

  const recordedMs = useMemo(() => totalDurationMs(segments), [segments]);
  const limitMs = limitS * 1000;
  const remainingMs = Math.max(0, limitMs - recordedMs);
  const full = remainingMs < 500 || segments.length >= MAX_CLIP_SEGMENTS;

  useLayoutEffect(() => {
    onCaptureBusyChange?.(recording || busy || finishingTake);
  }, [busy, finishingTake, onCaptureBusyChange, recording]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', next => setAppActive(next === 'active'));
    return () => sub.remove();
  }, []);

  // Live timer for the take in progress.
  useEffect(() => {
    if (!recording) {
      setLiveMs(0);
      return;
    }
    const timer = setInterval(() => {
      const elapsed = Date.now() - startedAtRef.current;
      setLiveMs(elapsed);
      // Backup for maxDuration: never exceed the selected limit.
      if (elapsed >= remainingMs + 250) recorderRef.current?.stopRecording().catch(() => {});
    }, 100);
    return () => clearInterval(timer);
  }, [recording, remainingMs]);

  const finishTake = useCallback(
    async (filePath: string) => {
      const elapsed = Date.now() - startedAtRef.current;
      recorderRef.current = null;
      setFinishingTake(true);
      setRecording(false);
      const uri = toMediaUri(filePath);
      let durationMs = elapsed;
      let width: number | undefined;
      let height: number | undefined;
      let hasAudio: boolean | undefined;
      try {
        const info = await getVideoInfo(uri);
        durationMs = info.durationMs;
        width = info.width;
        height = info.height;
        hasAudio = info.hasAudio;
      } catch {
        // Fall back to the wall-clock duration.
      }
      if (durationMs >= MIN_TAKE_MS) {
        onSegmentsChange([
          ...segmentsRef.current,
          { id: makeId(), uri, durationMs, width, height, hasAudio, origin: 'camera' },
        ]);
      }
      setFinishingTake(false);
    },
    [onSegmentsChange],
  );

  const stop = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder) {
      stopRequestedRef.current = true;
      return;
    }
    try {
      await recorder.stopRecording();
    } catch {
      // The finished/error callback reports the outcome.
    }
  }, []);

  const start = useCallback(async () => {
    if (recording || busy || finishingTake || full || !device || cameraError) return;
    setBusy(true);
    stopRequestedRef.current = false;
    try {
      if (micPermission.canRequestPermission) await micPermission.requestPermission();
      const recorder = await videoOutput.createRecorder({
        maxDuration: Math.max(0.5, remainingMs / 1000),
      });
      recorderRef.current = recorder;
      await recorder.startRecording(
        filePath => {
          finishTake(filePath).catch(() => {});
        },
        error => {
          recorderRef.current = null;
          setRecording(false);
          Alert.alert('Recording stopped', error.message || 'Please try again.');
        },
      );
      startedAtRef.current = Date.now();
      setRecording(true);
      if (stopRequestedRef.current) await stop();
    } catch (error) {
      recorderRef.current = null;
      Alert.alert(
        'Couldn’t start recording',
        error instanceof Error ? error.message : 'Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }, [busy, cameraError, device, finishTake, finishingTake, full, micPermission, recording, remainingMs, stop, videoOutput]);

  const onCapturePressIn = () => {
    pressAtRef.current = Date.now();
    if (recording) {
      pressStartedRef.current = false;
      stop();
    } else {
      pressStartedRef.current = true;
      start();
    }
  };
  const onCapturePressOut = () => {
    // Hold-to-record: releasing after a long press ends the take.
    if (pressStartedRef.current && Date.now() - pressAtRef.current > HOLD_THRESHOLD_MS) {
      stop();
    }
    pressStartedRef.current = false;
  };

  // Stop recording when leaving the screen or backgrounding the app.
  useEffect(() => {
    if ((!isFocused || !appActive) && recorderRef.current) {
      recorderRef.current.stopRecording().catch(() => {});
    }
  }, [appActive, isFocused]);

  const undo = () => {
    if (recording || segments.length === 0) return;
    onSegmentsChange(segments.slice(0, -1));
  };

  const requestAccess = async () => {
    if (cameraPermission.canRequestPermission) {
      const granted = await cameraPermission.requestPermission();
      if (granted && micPermission.canRequestPermission) await micPermission.requestPermission();
      return;
    }
    Linking.openSettings().catch(() => {});
  };

  const hasCamera = cameraPermission.hasPermission && device != null;
  const isActive = hasCamera && isFocused && appActive && !systemCameraOpen && !leavingCamera;
  const leaveCamera = (next: () => void) => {
    if (afterCameraStops.current) return;
    if (!cameraRunning.current) {
      next();
      return;
    }
    // AVFoundation needs the session to stop before its recording output detaches.
    afterCameraStops.current = next;
    setLeavingCamera(true);
  };
  const cameraStopped = () => {
    cameraRunning.current = false;
    const next = afterCameraStops.current;
    afterCameraStops.current = null;
    if (next) {
      setLeavingCamera(false);
      next();
    }
  };
  const marks = useMemo(() => {
    const out: number[] = [];
    let at = 0;
    for (const segment of segments) {
      at += segment.durationMs;
      out.push(Math.min(1, at / limitMs));
    }
    return out;
  }, [limitMs, segments]);

  const hasTakes = segments.length > 0;
  const retryCamera = () => {
    setCameraError(null);
    setPreviewReady(false);
    setSilentRecovery(false);
    setCameraAttempt(value => value + 1);
  };
  const flip = () => {
    retryCamera();
    setPosition(value => value === 'back' ? 'front' : 'back');
  };
  const useSystemCamera = async () => {
    setSystemCameraOpen(true);
    try {
      // Give the embedded session time to release the hardware before iOS opens its camera.
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const clip = await captureClipVideo(Math.floor(remainingMs / 1000));
      if (!clip?.localUri) return;
      const info = await getVideoInfo(clip.localUri);
      const take: ClipSource = { ...info, id: makeId(), uri: clip.localUri, origin: 'camera' };
      const takes = [...segmentsRef.current, take];
      onSegmentsChange(takes);
      onDone(takes);
    } catch (error) {
      Alert.alert('Couldn’t record a clip', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setSystemCameraOpen(false);
    }
  };
  const shutterDisabled = !recording && (
    !hasCamera || (Platform.OS === 'ios' && !previewReady) ||
    Boolean(cameraError) || leavingCamera || finishingTake || full
  );

  return (
    <View style={styles.root}>
      {hasCamera && !systemCameraOpen ? (
        <Camera
          key={`${cameraAttempt}:${silentRecovery}`}
          style={StyleSheet.absoluteFill}
          isActive={isActive}
          device={device}
          outputs={[videoOutput]}
          torchMode={torch && position === 'back' && device?.hasTorch ? 'on' : 'off'}
          enableNativeZoomGesture
          resizeMode="cover"
          onStarted={() => {
            cameraRunning.current = true;
            setCameraError(null);
          }}
          onStopped={cameraStopped}
          onPreviewStarted={() => setPreviewReady(true)}
          onPreviewStopped={() => setPreviewReady(false)}
          onError={error => {
            setPreviewReady(false);
            if (Platform.OS === 'ios' && micPermission.hasPermission && !silentRecovery && !recorderRef.current) {
              setSilentRecovery(true);
              return;
            }
            setCameraError(error.message);
          }}
        />
      ) : (
        <View style={styles.placeholder}>
          <AppIcon name="camera" size={40} color="rgba(255,255,255,0.9)" strokeWidth={1.5} />
          {!cameraPermission.hasPermission ? (
            <>
              <Text style={styles.placeholderLine}>Camera access needed</Text>
              <PressableScale
                onPress={requestAccess}
                accessibilityLabel={cameraPermission.canRequestPermission ? 'Allow camera access' : 'Open Settings'}
                style={styles.allowButton}
              >
                <Text style={styles.allowText}>
                  {cameraPermission.canRequestPermission ? 'Allow' : 'Settings'}
                </Text>
              </PressableScale>
            </>
          ) : (
            <Text style={styles.placeholderLine}>No camera</Text>
          )}
        </View>
      )}

      {cameraError && !systemCameraOpen ? (
        <View style={[styles.errorBanner, { top: insets.top + 64 }]}>
          <AppIcon name="alert" size={14} color="#fff" />
          <View style={styles.errorActions}>
            <Text accessibilityRole="alert" style={styles.errorText}>Camera couldn’t start</Text>
            <PressableScale accessibilityLabel="Retry camera" onPress={retryCamera} style={styles.recoveryButton}>
              <Text style={styles.errorText}>Retry camera</Text>
            </PressableScale>
            {Platform.OS === 'ios' && !full && remainingMs >= 1000 ? (
              <PressableScale accessibilityLabel="Use iPhone camera" onPress={() => leaveCamera(() => { void useSystemCamera(); })} style={styles.recoveryButton}>
                <Text style={styles.errorText}>Use iPhone camera</Text>
              </PressableScale>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Top: close + timer */}
      <View style={[styles.topBar, { top: insets.top + 8 }]}>
        <GlassIconButton icon="close" accessibilityLabel="Close creator" onPress={() => leaveCamera(onClose)} disabled={recording || leavingCamera} iconSize={24} />
        {recording || recordedMs > 0 ? (
          <View style={[styles.timer, recording && styles.timerRecording]}>
            {recording ? <View style={styles.recDot} /> : null}
            <Text style={styles.timerText}>{formatSeconds(recordedMs + liveMs)}</Text>
          </View>
        ) : null}
        <View style={styles.topSpacer} />
      </View>

      {/* Right rail: flip, flash, duration */}
      {!recording ? (
        <View style={[styles.rail, { top: insets.top + 8 }]}>
          <GlassIconButton
            icon="switch-camera"
            accessibilityLabel="Switch camera"
            onPress={flip}
            disabled={!cameraPermission.hasPermission}
          />
          {device?.hasTorch && position === 'back' ? (
            <GlassIconButton
              icon={torch ? 'zap' : 'zap-off'}
              accessibilityLabel={torch ? 'Turn flash off' : 'Turn flash on'}
              onPress={() => setTorch(value => !value)}
              active={torch}
            />
          ) : null}
          <GlassIconButton
            icon="timer"
            accessibilityLabel={`Duration ${limitS} seconds. ${durationsOpen ? 'Hide' : 'Show'} durations`}
            onPress={() => setDurationsOpen(value => !value)}
            badge={String(limitS)}
          />
          {(!micPermission.hasPermission || silentRecovery) && cameraPermission.hasPermission ? (
            <View style={styles.micOff} accessible accessibilityLabel="Microphone off. Takes will be silent.">
              <AppIcon name="mic-off" size={18} color="#ffcf70" strokeWidth={2} />
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Bottom: duration pills, capture row, mode picker */}
      <View style={[styles.bottom, { paddingBottom: insets.bottom }]} pointerEvents="box-none">
        {!recording && durationsOpen ? (
          <DurationChoices limit={limitS} recordedMs={recordedMs} onChange={setLimitS} />
        ) : null}

        <View style={styles.captureRow}>
          <View style={styles.side}>
            {!recording ? <ClipGalleryButton onPress={onGallery} /> : null}
            {hasTakes && !recording ? (
              <GlassIconButton icon="undo" accessibilityLabel="Delete last take" onPress={undo} />
            ) : null}
          </View>

          <View style={styles.captureWrap}>
            <RecordProgressRing
              size={RING}
              strokeWidth={5}
              recorded={recordedMs / limitMs}
              live={(recordedMs + liveMs) / limitMs}
              marks={marks}
            />
            <Pressable
              onPressIn={onCapturePressIn}
              onPressOut={onCapturePressOut}
              disabled={shutterDisabled}
              accessibilityRole="button"
              accessibilityLabel={recording ? 'Stop recording' : 'Record a take. Tap to start and stop, or hold.'}
              style={[styles.captureOuter, shutterDisabled && styles.captureDisabled]}
            >
              <View style={[styles.captureInner, recording && styles.captureInnerRecording]} />
            </Pressable>
          </View>

          <View style={[styles.side, styles.sideRight]}>
            {hasTakes && !recording ? (
              <GlassIconButton
                icon="check"
                accessibilityLabel="Continue to editor"
                onPress={() => leaveCamera(() => onDone(segments))}
                disabled={leavingCamera}
                active
                iconSize={24}
              />
            ) : null}
          </View>
        </View>

        {!recording ? <CreationModePicker mode={mode} onChange={next => {
          if (next !== mode) leaveCamera(() => onModeChange(next));
        }} /> : <View style={styles.modeSpacer} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  placeholder: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    backgroundColor: '#0c0c0e',
  },
  placeholderLine: { color: 'rgba(255,255,255,0.85)', fontWeight: '600', fontSize: 15 },
  allowButton: {
    minHeight: HIT,
    justifyContent: 'center',
    backgroundColor: '#fff',
    borderRadius: 22,
    paddingHorizontal: 26,
  },
  allowText: { color: '#111', fontWeight: '800', fontSize: 15 },
  errorActions: { gap: 3 },
  recoveryButton: { minHeight: 44, justifyContent: 'center' },
  errorBanner: {
    position: 'absolute',
    left: 64,
    right: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: 'rgba(200,40,55,0.85)',
  },
  errorText: { flex: 1, color: '#fff', fontSize: 12, fontWeight: '600' },
  topBar: {
    position: 'absolute',
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topSpacer: { width: HIT },
  timer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  timerRecording: { backgroundColor: '#ff3b4e' },
  recDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#fff' },
  timerText: { color: '#fff', fontWeight: '800', fontSize: 13, fontVariant: ['tabular-nums'] },
  rail: { position: 'absolute', right: 10, alignItems: 'center', gap: 14 },
  micOff: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
  pills: { flexDirection: 'row', gap: 6, marginBottom: 14 },
  pill: {
    minWidth: HIT,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.38)',
  },
  pillActive: { backgroundColor: '#fff' },
  pillDisabled: { opacity: 0.35 },
  pillText: { color: '#fff', fontWeight: '800', fontSize: 12, fontVariant: ['tabular-nums'] },
  pillTextActive: { color: '#111' },
  captureRow: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
  },
  side: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14 },
  sideRight: { justifyContent: 'flex-end' },
  gallery: {
    width: HIT,
    height: HIT,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  galleryLabel: { color: '#fff', fontSize: 10, fontWeight: '700' },
  captureWrap: { width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  captureOuter: {
    width: 78,
    height: 78,
    borderRadius: 39,
    padding: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  captureDisabled: { opacity: 0.4 },
  captureInner: { width: '100%', height: '100%', borderRadius: 34, backgroundColor: '#fff' },
  captureInnerRecording: { width: '52%', height: '52%', borderRadius: 8, backgroundColor: '#ff3b4e' },
  modeSpacer: { height: 78 },
});
