import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { GroupProfileRef } from '@anticlock/contracts';
import { GlassIconButton } from '@/features/reels/ui/GlassIconButton';
import { ApiError } from '@/shared/api/client';
import type { RootStackParamList } from '@/shared/navigation/types';
import { LiveAction, liveColors } from './LiveChrome';
import {
  isLiveAccessError,
  isLiveTerminal,
  liveKeys,
  touchLiveSession,
  type LiveSession,
} from './liveApi';
import { type LiveMediaPreferences, useLiveMedia } from './useLiveMedia';
import {
  CallingState,
  OwnCapability,
  StreamCall,
  StreamVideo,
  VideoRenderer,
  callManager,
  hasVideo,
  useCall,
  useCallStateHooks,
} from '@stream-io/video-react-native-sdk';
import {
  useCameraPermission,
  useMicrophonePermission,
} from 'react-native-vision-camera';

type StageProps = {
  session: LiveSession;
  isHost: boolean;
  viewer?: GroupProfileRef;
  foreground: boolean;
  setup?: RootStackParamList['LiveRoom']['setup'];
  startRequested: boolean;
  guestPublish?: LiveMediaPreferences;
  onStartRequest: () => void;
  onStart: (session: LiveSession) => void;
  onHeartbeat: (healthy: boolean) => void;
  onAccessChanged: () => void;
  canUseMic?: boolean;
  requestMic?: () => void;
};

export function LiveMediaStage(props: StageProps) {
  return props.isHost ? <HostMedia {...props} /> : <MediaStage {...props} />;
}

function HostMedia(props: StageProps) {
  const camera = useCameraPermission();
  const microphone = useMicrophonePermission();
  if (!camera.hasPermission)
    return (
      <View style={styles.centerStage}>
        <View style={styles.stagePanel}>
          <Text style={styles.white}>Camera access is required to host.</Text>
          <LiveAction
            label={
              camera.canRequestPermission
                ? 'Allow camera access'
                : 'Open camera settings'
            }
            onPress={() => {
              if (camera.canRequestPermission) void camera.requestPermission();
              else void Linking.openSettings();
            }}
          />
        </View>
      </View>
    );
  return (
    <MediaStage
      {...props}
      canUseMic={microphone.hasPermission}
      requestMic={() => {
        if (microphone.canRequestPermission)
          void microphone.requestPermission();
        else void Linking.openSettings();
      }}
    />
  );
}

function MediaStage(props: StageProps) {
  const everConnected = useRef(false);
  const preferences = useRef<LiveMediaPreferences>({
    position: props.setup?.position ?? 'front',
    muted: (props.setup?.muted ?? false) || !props.canUseMic,
    videoOff: false,
  });
  const { media, failure, reconnect } = useLiveMedia({
    sessionId: props.session.id,
    viewer: props.viewer,
    isHost: props.isHost,
    enabled: props.foreground,
    preferences,
  });
  const { onHeartbeat, onAccessChanged } = props;
  useEffect(() => {
    if (!media) onHeartbeat(false);
  }, [media, onHeartbeat]);
  useEffect(() => {
    if (isLiveAccessError(failure)) onAccessChanged();
  }, [failure, onAccessChanged]);
  if (media) {
    everConnected.current = true;
    return (
      <StreamVideo client={media.client}>
        <StreamCall call={media.call}>
          <JoinedStage
            {...props}
            preferences={preferences}
            reconnect={reconnect}
          />
        </StreamCall>
      </StreamVideo>
    );
  }
  return (
    <View style={styles.centerStage}>
      <View style={styles.stagePanel}>
        <Text accessibilityLiveRegion="polite" style={styles.white}>
          {failure
            ? isLiveAccessError(failure)
              ? 'Live is unavailable'
              : 'Could not connect to Live'
            : everConnected.current
            ? 'Reconnecting…'
            : 'Connecting…'}
        </Text>
        {failure && !isLiveAccessError(failure) ? (
          <LiveAction label="Retry connection" onPress={reconnect} />
        ) : null}
      </View>
    </View>
  );
}

function JoinedStage({
  session,
  viewer,
  isHost,
  preferences,
  reconnect,
  canUseMic,
  requestMic,
  startRequested,
  onStartRequest,
  onStart,
  onHeartbeat,
  onAccessChanged,
  guestPublish,
}: StageProps & {
  preferences: React.RefObject<LiveMediaPreferences>;
  reconnect: () => void;
}) {
  const {
    useCallCallingState,
    useCallCreatedBy,
    useParticipants,
    useCameraState,
    useMicrophoneState,
  } = useCallStateHooks();
  const state = useCallCallingState();
  const call = useCall();
  const participants = useParticipants();
  const camera = useCameraState();
  const mic = useMicrophoneState();
  const creator = useCallCreatedBy();
  const host =
    participants.find(person => person.userId === creator?.id) ??
    (!creator
      ? participants.find(person =>
          isHost
            ? person.isLocalParticipant
            : !person.isLocalParticipant && hasVideo(person),
        )
      : undefined);
  const guest = participants.find(
    person => person.userId !== host?.userId && hasVideo(person),
  );
  const connected = state === CallingState.JOINED;
  const closed =
    state === CallingState.LEFT || state === CallingState.RECONNECTING_FAILED;
  const [error, setError] = useState('');
  const [guestNeedsRetry, setGuestNeedsRetry] = useState(false);
  const [guestAttempt, setGuestAttempt] = useState(0);
  useEffect(() => {
    if (!guestPublish || !call || !connected) return;
    let active = true;
    setGuestNeedsRetry(false);
    async function activateDevices() {
      await call!.get();
      if (
        !active ||
        !call!.state.ownCapabilities.includes(OwnCapability.SEND_VIDEO)
      ) {
        if (active) setGuestNeedsRetry(true);
        return;
      }
      callManager.start({
        audioRole: 'communicator',
        deviceEndpointType: 'speaker',
      });
      await call!.camera.selectDirection(guestPublish!.position, {
        enableCamera: false,
      });
      if (!active) return;
      await call!.camera.enable();
      if (
        active &&
        !guestPublish!.muted &&
        call!.state.ownCapabilities.includes(OwnCapability.SEND_AUDIO)
      )
        await call!.microphone.enable();
    }
    void activateDevices().catch(() => {
      if (active) setGuestNeedsRetry(true);
    });
    return () => {
      active = false;
      void call.camera.disable().catch(() => undefined);
      void call.microphone.disable().catch(() => undefined);
    };
  }, [call, connected, guestAttempt, guestPublish]);
  useEffect(() => {
    if (closed) onAccessChanged();
  }, [closed, onAccessChanged]);
  const [startBusy, setStartBusy] = useState(false);
  const started = useRef(false);
  const query = useQueryClient();
  const canStart =
    isHost &&
    !session.practice &&
    connected &&
    host &&
    hasVideo(host) &&
    (session.status === 'backstage' || session.status === 'starting');

  useEffect(() => {
    if (!connected) {
      onHeartbeat(false);
      return;
    }
    let active = true;
    let inFlight = false;
    async function check() {
      if (inFlight) return;
      inFlight = true;
      try {
        const latest = await touchLiveSession(session.id, 'heartbeat', viewer);
        if (active) {
          onHeartbeat(!isLiveTerminal(latest.status));
          if (
            isLiveTerminal(latest.status) ||
            latest.status !== session.status ||
            latest.reconnecting !== session.reconnecting
          )
            onAccessChanged();
        }
      } catch (cause) {
        if (active) {
          onHeartbeat(false);
          if (cause instanceof ApiError && cause.code === 'live_rejoin')
            reconnect();
          else if (isLiveAccessError(cause)) onAccessChanged();
        }
      } finally {
        inFlight = false;
      }
    }
    void check();
    const timer = setInterval(check, 12_000);
    return () => {
      active = false;
      clearInterval(timer);
      onHeartbeat(false);
    };
  }, [
    connected,
    onAccessChanged,
    onHeartbeat,
    reconnect,
    session.id,
    session.reconnecting,
    session.status,
    viewer,
  ]);

  const start = useCallback(async () => {
    if (!canStart || started.current) return;
    started.current = true;
    setStartBusy(true);
    setError('');
    try {
      const startedSession = await touchLiveSession(
        session.id,
        'start',
        viewer,
      );
      onStart(startedSession);
      onAccessChanged();
      void query.invalidateQueries({ queryKey: liveKeys.discovery });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not go live. Try again.',
      );
      started.current = false;
    } finally {
      setStartBusy(false);
    }
  }, [canStart, onAccessChanged, onStart, query, session.id, viewer]);
  useEffect(() => {
    if (startRequested || session.status === 'starting') void start();
  }, [session.status, start, startRequested]);

  function run(task: () => Promise<unknown>) {
    setError('');
    void task().catch(cause =>
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not change media settings.',
      ),
    );
  }

  const stageText = !connected
    ? closed
      ? 'Live connection lost'
      : 'Reconnecting…'
    : !isHost && session.reconnecting
    ? 'Host reconnecting…'
    : !isHost && (!host || (hasVideo(host) && !host.videoStream))
    ? 'Buffering video…'
    : !isHost && host && !hasVideo(host)
    ? 'Host camera is off'
    : isHost && session.practice
    ? 'Private practice connected'
    : isHost && camera.optimisticIsMute
    ? 'Camera is off'
    : undefined;

  return (
    <>
      {host && hasVideo(host) ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <VideoRenderer
            participant={host}
            trackType="videoTrack"
            objectFit="cover"
          />
        </View>
      ) : null}
      {guest ? (
        <View style={styles.guestVideo} pointerEvents="none">
          <VideoRenderer
            participant={guest}
            trackType="videoTrack"
            objectFit="cover"
          />
        </View>
      ) : null}
      {stageText || isHost || guestPublish ? (
        <View style={styles.centerStage} pointerEvents="box-none">
          <View style={styles.stagePanel}>
            {stageText ? (
              <Text style={styles.white} accessibilityLiveRegion="polite">
                {stageText}
              </Text>
            ) : null}
            {closed ? (
              <LiveAction label="Reconnect" onPress={reconnect} />
            ) : null}
            {session.practice && connected ? (
              <Text style={styles.white}>
                {mic.optimisticIsMute
                  ? 'Microphone muted'
                  : host?.isSpeaking || (host?.audioLevel ?? 0) > 0.05
                  ? 'Microphone detects sound'
                  : 'Speak to test the microphone'}
              </Text>
            ) : null}
            {guestNeedsRetry ? (
              <LiveAction
                label="Retry guest camera"
                onPress={() => setGuestAttempt(value => value + 1)}
              />
            ) : null}
            {guestPublish && connected && !guestNeedsRetry && call ? (
              <View style={styles.controls}>
                <GlassIconButton
                  size={48}
                  icon={mic.optimisticIsMute ? 'mic-off' : 'mic'}
                  accessibilityLabel={
                    mic.optimisticIsMute
                      ? 'Unmute microphone'
                      : 'Mute microphone'
                  }
                  onPress={() => run(() => call.microphone.toggle())}
                />
                <GlassIconButton
                  size={48}
                  icon="video"
                  accessibilityLabel={
                    camera.optimisticIsMute
                      ? 'Turn camera on'
                      : 'Turn camera off'
                  }
                  active={!camera.optimisticIsMute}
                  onPress={() => run(() => call.camera.toggle())}
                />
                <GlassIconButton
                  size={48}
                  icon="switch-camera"
                  accessibilityLabel="Flip camera"
                  onPress={() => run(() => call.camera.flip())}
                />
              </View>
            ) : null}
            {isHost && connected && call ? (
              <View style={styles.controls}>
                <GlassIconButton
                  size={48}
                  icon={mic.optimisticIsMute ? 'mic-off' : 'mic'}
                  accessibilityLabel={
                    mic.optimisticIsMute
                      ? 'Unmute microphone'
                      : 'Mute microphone'
                  }
                  onPress={() => {
                    if (!canUseMic) {
                      requestMic?.();
                      return;
                    }
                    run(async () => {
                      await call.microphone.toggle();
                      preferences.current.muted = !call.microphone.enabled;
                    });
                  }}
                />
                <GlassIconButton
                  size={48}
                  icon="video"
                  accessibilityLabel={
                    camera.optimisticIsMute
                      ? 'Turn camera on'
                      : 'Turn camera off'
                  }
                  active={!camera.optimisticIsMute}
                  onPress={() =>
                    run(async () => {
                      await call.camera.toggle();
                      preferences.current.videoOff = !call.camera.enabled;
                    })
                  }
                />
                <GlassIconButton
                  size={48}
                  icon="switch-camera"
                  accessibilityLabel="Flip camera"
                  onPress={() =>
                    run(async () => {
                      await call.camera.flip();
                      preferences.current.position =
                        call.camera.state.direction ?? 'front';
                    })
                  }
                />
              </View>
            ) : null}
            {canStart && (session.status === 'backstage' || error) ? (
              <LiveAction
                emphasis="primary"
                label="Go Live"
                busy={startBusy}
                onPress={() => {
                  onStartRequest();
                  void start();
                }}
              />
            ) : null}
            {isHost && session.status === 'starting' && !error ? (
              <Text style={styles.white}>Preparing broadcast…</Text>
            ) : null}
            {error ? (
              <Text accessibilityRole="alert" style={styles.feedback}>
                {error}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  centerStage: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guestVideo: {
    position: 'absolute',
    top: '24%',
    right: 12,
    width: '31%',
    maxWidth: 190,
    aspectRatio: 3 / 4,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: liveColors.panel,
  },
  stagePanel: {
    backgroundColor: liveColors.panel,
    borderRadius: 18,
    padding: 8,
    margin: 10,
    gap: 6,
    alignItems: 'center',
  },
  white: { color: liveColors.text, fontSize: 15, flexShrink: 1 },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  feedback: { color: liveColors.error, paddingHorizontal: 8, fontSize: 14 },
});
