import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CallingState,
  StreamVideoClient,
  callManager,
  type Call,
} from '@stream-io/video-react-native-sdk';
import type { GroupProfileRef } from '@anticlock/contracts';
import { joinLiveSession, leaveLiveSession } from './liveApi';

export type LiveMediaPreferences = {
  position: 'front' | 'back';
  muted: boolean;
  videoOff: boolean;
};
type LiveMedia = { call: Call; client: StreamVideoClient };

export function useLiveMedia({
  sessionId,
  viewer,
  isHost,
  enabled,
  preferences,
}: {
  sessionId: string;
  viewer?: GroupProfileRef;
  isHost: boolean;
  enabled: boolean;
  preferences: React.RefObject<LiveMediaPreferences>;
}) {
  const [media, setMedia] = useState<LiveMedia>();
  const [failure, setFailure] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  // Dispose of the previous provider call and its viewer membership before a rejoin.
  const previous = useRef(Promise.resolve());

  useEffect(() => {
    setMedia(undefined);
    setFailure(undefined);
    if (!enabled) return;
    let closed = false;
    let admitted = false;
    let activeCall: Call | undefined;
    let client: StreamVideoClient | undefined;
    let audioStarted = false;

    async function disconnect() {
      if (activeCall && activeCall.state.callingState !== CallingState.LEFT) {
        await activeCall.leave().catch(() => undefined);
      }
      if (client) await client.disconnectUser().catch(() => undefined);
      if (admitted && !isHost)
        await leaveLiveSession(sessionId, viewer).catch(() => undefined);
    }

    const connecting = previous.current
      .then(async () => {
        if (closed) return;
        const { video } = await joinLiveSession(sessionId, viewer);
        if (!video) throw new Error('This Live session has ended.');
        admitted = true;
        if (closed) return;
        client = new StreamVideoClient({ apiKey: video.apiKey });
        let firstToken: string | undefined = video.token;
        await client.connectUser({ id: video.userId }, async () => {
          if (firstToken) {
            const token = firstToken;
            firstToken = undefined;
            return token;
          }
          if (closed) throw new Error('This Live connection has closed.');
          const updated = (await joinLiveSession(sessionId, viewer)).video;
          if (!updated) throw new Error('This Live session has ended.');
          return updated.token;
        });
        if (closed) return;
        const call = client.call(video.callType, video.callId);
        activeCall = call;
        // Mark both devices disabled before joining. The recipient never requests permissions.
        await call.camera.disable();
        await call.microphone.disable();
        if (isHost)
          await call.camera.selectDirection(preferences.current.position, {
            enableCamera: false,
          });
        if (closed) return;
        callManager.start(
          isHost
            ? { audioRole: 'communicator', deviceEndpointType: 'speaker' }
            : { audioRole: 'listener' },
        );
        audioStarted = true;
        await call.join({ create: false });
        if (closed) return;
        if (isHost) {
          if (!preferences.current.videoOff) await call.camera.enable();
          if (closed) return;
          if (!preferences.current.muted) await call.microphone.enable();
        }
        if (!closed) setMedia({ call, client });
      })
      .catch(async error => {
        if (closed) return;
        if (audioStarted) {
          callManager.stop();
          audioStarted = false;
        }
        await disconnect();
        if (!closed) setFailure(error);
      });

    return () => {
      closed = true;
      if (audioStarted) callManager.stop();
      // Stop tracks immediately on blur or background, including when an incoming call opens.
      const leaving =
        activeCall?.state.callingState !== CallingState.LEFT
          ? activeCall?.leave().catch(() => undefined)
          : undefined;
      previous.current = connecting.then(async () => {
        await leaving;
        await disconnect();
      });
    };
  }, [attempt, enabled, isHost, preferences, sessionId, viewer]);

  const reconnect = useCallback(() => setAttempt(value => value + 1), []);
  return { media: enabled ? media : undefined, failure, reconnect };
}
