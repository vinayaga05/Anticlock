import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  NativeModules,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';
import { IconButton } from '@/shared/components/IconButton';
import { createGroupChatId, type GroupUpload } from '../groupChatClient';
import {
  ChatAudio,
  chatDuration,
  pauseChatPlayback,
} from './ChatAttachmentView';
import { GroupButton, GroupError } from './GroupChatUI';

type NativeRecording = { uri: string; fileSize: number; durationMs: number };
type NativeRecorder = {
  start(id: string): Promise<void>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  finish(id: string): Promise<NativeRecording>;
  discard(id: string): Promise<void>;
};

export type VoiceAttachment = GroupUpload & { recordingId: string };

const maxDuration = 5 * 60_000;
const voiceRecorder = () =>
  NativeModules.KnockVoiceNotes as NativeRecorder | undefined;

export function discardVoiceNote(id: string | undefined) {
  if (id)
    void voiceRecorder()
      ?.discard(id)
      .catch(() => undefined);
}

function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Could not record a voice message.';
}

function waitForActive(signal: AbortSignal) {
  if (
    AppState.currentState !== 'background' &&
    AppState.currentState !== 'inactive'
  )
    return Promise.resolve(!signal.aborted);
  return new Promise<boolean>(resolve => {
    const finish = (active: boolean) => {
      subscription.remove();
      signal.removeEventListener('abort', abort);
      resolve(active);
    };
    const abort = () => finish(false);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') finish(true);
    });
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

export function VoiceNoteControls({
  onCancel,
  onAttach,
}: {
  onCancel: () => void;
  onAttach: (file: VoiceAttachment) => void;
}) {
  const theme = useTheme();
  const [id] = useState(createGroupChatId);
  const [recording, setRecording] = useState<
    'starting' | 'recording' | 'paused' | 'ready' | 'failed'
  >('starting');
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<NativeRecording>();
  const [error, setError] = useState('');
  const recorder = voiceRecorder();
  const startedAt = useRef(0);
  const completedTime = useRef(0);
  const running = useRef(false);
  const preserveFile = useRef(false);
  const mounted = useRef(false);
  const onExit = useRef(onCancel);
  onExit.current = onCancel;

  useEffect(() => {
    const operation = new AbortController();
    let capturing = false;
    mounted.current = true;
    pauseChatPlayback();
    const start = async () => {
      if (!recorder) throw new Error('Update Knock to record voice messages.');
      if (Platform.OS === 'android') {
        const permission = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        );
        if (permission !== PermissionsAndroid.RESULTS.GRANTED)
          throw new Error(
            'Allow microphone access in Settings to record a voice message.',
          );
        if (!(await waitForActive(operation.signal))) return;
      }
      if (operation.signal.aborted) return;
      await recorder.start(id);
      if (operation.signal.aborted) {
        discardVoiceNote(id);
        return;
      }
      capturing = true;
      startedAt.current = Date.now();
      setRecording('recording');
    };
    void start().catch(cause => {
      if (!operation.signal.aborted) {
        setError(errorText(cause));
        setRecording('failed');
      }
    });
    const app = AppState.addEventListener('change', state => {
      if (state === 'background' && capturing) onExit.current();
    });
    return () => {
      mounted.current = false;
      operation.abort();
      app.remove();
      if (!preserveFile.current) discardVoiceNote(id);
    };
  }, [id, recorder]);

  const update = useCallback(
    async (action: 'pause' | 'resume' | 'finish') => {
      if (running.current || !recorder) return;
      running.current = true;
      setBusy(true);
      try {
        if (action === 'finish') {
          const file = await recorder.finish(id);
          if (!mounted.current) return;
          setResult(file);
          setRecording('ready');
        } else if (action === 'pause') {
          await recorder.pause(id);
          if (!mounted.current) return;
          completedTime.current += Date.now() - startedAt.current;
          setElapsed(completedTime.current);
          setRecording('paused');
        } else {
          await recorder.resume(id);
          if (!mounted.current) return;
          startedAt.current = Date.now();
          setRecording('recording');
        }
      } catch (cause) {
        if (!mounted.current) return;
        setError(errorText(cause));
        setRecording('failed');
      } finally {
        running.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [id, recorder],
  );

  useEffect(() => {
    if (recording !== 'recording') return;
    const timer = setInterval(() => {
      const time = completedTime.current + Date.now() - startedAt.current;
      setElapsed(time);
      if (time >= maxDuration) void update('finish');
    }, 250);
    return () => clearInterval(timer);
  }, [recording, update]);

  const shouldRecord = recording === 'paused' || recording === 'recording';
  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.surfaceMuted,
          borderRadius: theme.radius.lg,
        },
      ]}
    >
      {result ? (
        <>
          <ChatAudio
            item={{
              id,
              kind: 'voice_note',
              name: 'Voice message',
              source: { uri: result.uri },
              durationMs: result.durationMs,
            }}
          />
          <View style={styles.actions}>
            <GroupButton title="Discard" onPress={onCancel} />
            <GroupButton
              title="Use voice note"
              variant="primary"
              onPress={() => {
                preserveFile.current = true;
                pauseChatPlayback();
                onAttach({
                  ...result,
                  name: 'Voice message.m4a',
                  type: 'audio/mp4',
                  mediaKind: 'voice_note',
                  recordingId: id,
                });
              }}
            />
          </View>
        </>
      ) : (
        <>
          {error ? (
            <GroupError message={error} />
          ) : (
            <Text
              accessibilityRole="header"
              style={[
                theme.typography.label,
                { color: theme.colors.textPrimary },
              ]}
            >
              {recording === 'starting'
                ? 'Preparing voice recording…'
                : `${
                    recording === 'paused'
                      ? 'Recording paused'
                      : 'Recording voice note'
                  } · ${chatDuration(elapsed)}`}
            </Text>
          )}
          <View style={styles.actions}>
            <IconButton name="x" accessibilityLabel="Cancel recording" onPress={onCancel} />
            {shouldRecord ? (
              <>
                <IconButton
                  accessibilityLabel={recording === 'paused' ? 'Resume recording' : 'Pause recording'}
                  name={recording === 'paused' ? 'play' : 'pause'}
                  disabled={busy}
                  busy={busy}
                  onPress={() =>
                    void update(recording === 'paused' ? 'resume' : 'pause')
                  }
                />
                <GroupButton
                  title="Preview"
                  variant="primary"
                  disabled={busy || elapsed < 300}
                  onPress={() => void update('finish')}
                />
              </>
            ) : null}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8, padding: 10 },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
});
