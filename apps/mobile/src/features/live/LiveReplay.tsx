import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Video from 'react-native-video';
import { useQuery } from '@tanstack/react-query';
import type { GroupProfileRef } from '@anticlock/contracts';
import { GlassActionDialog } from '@/shared/components/GlassActionDialog';
import { LiveAction, liveColors } from './LiveChrome';
import {
  changeLiveRecording,
  getLiveRecording,
  type LiveRecording,
  type LiveSession,
} from './liveApi';

export function useLiveRecording(
  session: LiveSession,
  viewer: GroupProfileRef | undefined,
  accountId: string | undefined,
  foreground: boolean,
) {
  return useQuery({
    queryKey: [
      'knock-live',
      'recording',
      session.id,
      accountId,
      viewer?.type,
      viewer?.id,
    ],
    queryFn: ({ signal }) => getLiveRecording(session.id, viewer, signal),
    enabled:
      foreground &&
      !session.practice &&
      (session.status === 'ended' ||
        session.status === 'live' ||
        session.status === 'ending'),
    refetchInterval: query => {
      if (session.status === 'live') return 12_000;
      const status = query.state.data?.recording.status;
      return status === 'starting' ||
        status === 'recording' ||
        status === 'processing'
        ? 8_000
        : false;
    },
    retry: false,
  });
}

export function LiveReplay({
  session,
  recording,
  playing,
  refresh,
  close,
}: {
  session: LiveSession;
  recording: LiveRecording;
  playing: boolean;
  refresh: () => void;
  close: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const insets = useSafeAreaInsets();
  const playback = recording.playbackUrl;
  const message =
    recording.status === 'failed'
      ? 'The recording could not be processed.'
      : recording.status === 'discarded'
      ? 'The recording was discarded.'
      : recording.status === 'ready'
      ? recording.disposition === 'published'
        ? 'Replay published'
        : recording.disposition === 'private'
        ? 'Saved privately'
        : 'Recording is ready'
      : 'Recording is processing…';
  async function save(action: 'private' | 'published' | 'discarded') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await changeLiveRecording(session.id, action);
      refresh();
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : 'Could not update the recording.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 },
      ]}
    >
      <Text accessibilityRole="header" style={styles.title}>
        {session.title}
      </Text>
      {recording.canManage ? (
        <Text style={styles.text}>{message}</Text>
      ) : (
        <Text style={styles.text}>Replay</Text>
      )}
      {playback ? (
        <Video
          source={{ uri: playback }}
          paused={!playing}
          controls
          resizeMode="contain"
          style={styles.video}
          onError={() => setError('Could not play this recording.')}
        />
      ) : null}
      {session.summary ? (
        <View style={styles.summary}>
          <Text style={styles.text}>
            Duration · {Math.floor(session.summary.durationSeconds / 60)}m{' '}
            {session.summary.durationSeconds % 60}s
          </Text>
          <Text style={styles.text}>
            Unique viewers · {session.summary.uniqueViewers}
          </Text>
          <Text style={styles.text}>
            Peak concurrent viewers · {session.summary.peakConcurrentViewers}
          </Text>
          <Text style={styles.text}>Comments · {session.summary.comments}</Text>
          <Text style={styles.text}>
            Reactions · {session.summary.reactions}
          </Text>
        </View>
      ) : null}
      {error ? (
        <>
          <Text accessibilityRole="alert" style={styles.text}>
            {error}
          </Text>
          {playback ? (
            <LiveAction
              label="Reload replay"
              onPress={() => {
                setError('');
                refresh();
              }}
            />
          ) : null}
        </>
      ) : null}
      {recording.canManage && recording.status === 'ready' ? (
        <>
          {recording.disposition !== 'private' ? (
            <LiveAction
              label="Save privately"
              disabled={busy}
              onPress={() => void save('private')}
            />
          ) : null}
          {recording.disposition !== 'published' ? (
            <LiveAction
              emphasis="primary"
              label="Publish replay"
              disabled={busy}
              onPress={() => void save('published')}
            />
          ) : null}
        </>
      ) : null}
      {recording.canManage &&
      (recording.status === 'ready' || recording.status === 'failed') ? (
        <LiveAction
          label="Discard recording"
          emphasis="danger"
          disabled={busy}
          onPress={() => setDiscard(true)}
        />
      ) : null}
      <LiveAction label="Close" onPress={close} />
      {discard ? (
        <GlassActionDialog
          content={{
            title: 'Discard this recording?',
            buttons: [
              { text: 'Keep recording', style: 'cancel' },
              {
                text: 'Discard',
                style: 'destructive',
                onPress: () => void save('discarded'),
              },
            ],
          }}
          onClose={() => setDiscard(false)}
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: 16,
    gap: 12,
  },
  title: { color: liveColors.text, fontSize: 25, fontWeight: '800' },
  text: { color: liveColors.muted, fontSize: 16 },
  video: {
    width: '100%',
    aspectRatio: 4 / 3,
    backgroundColor: liveColors.background,
  },
  summary: { padding: 12, gap: 8 },
});
