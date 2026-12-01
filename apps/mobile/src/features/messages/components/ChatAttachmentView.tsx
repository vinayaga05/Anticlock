import React, { useEffect, useState } from 'react';
import {
  AppState,
  Image,
  Modal,
  StyleSheet,
  Text,
  View,
  type ImageURISource,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Video from 'react-native-video';
import { create } from 'zustand';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';
import { GroupButton } from './GroupChatUI';

export type ChatAttachmentItem = {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio' | 'file' | 'voice_note';
  source?: ImageURISource;
  thumbnail?: ImageURISource;
  mimeType?: string;
  size?: number;
  caption?: string | null;
  durationMs?: number | null;
};

const usePlayback = create<{ active: string | null }>(() => ({ active: null }));

export function pauseChatPlayback() {
  usePlayback.setState({ active: null });
}

function stopPlayer(id: string) {
  if (usePlayback.getState().active === id) pauseChatPlayback();
}

function useChatPlayer(id: string) {
  const playing = usePlayback(state => state.active === id);
  useEffect(() => {
    if (!playing) return;
    const appState = AppState.addEventListener('change', state => {
      if (state !== 'active') stopPlayer(id);
    });
    return () => appState.remove();
  }, [id, playing]);
  useEffect(() => () => stopPlayer(id), [id]);
  return {
    playing,
    play: () => usePlayback.setState({ active: id }),
    pause: () => stopPlayer(id),
  };
}

export function chatDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function documentDetails(item: ChatAttachmentItem) {
  const extension = item.name.match(/\.([a-z0-9]{1,8})$/i)?.[1];
  const type =
    extension?.toUpperCase() ||
    (item.mimeType === 'application/pdf' ? 'PDF' : 'Document');
  const size = item.size;
  if (!size) return type;
  if (size >= 1024 * 1024)
    return `${type} · ${(size / (1024 * 1024)).toFixed(1)} MB`;
  if (size >= 1024) return `${type} · ${Math.round(size / 1024)} KB`;
  return `${type} · ${size} B`;
}

export function ChatAudio({ item }: { item: ChatAttachmentItem }) {
  const theme = useTheme();
  const player = useChatPlayer(`audio:${item.id}`);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(item.durationMs ?? 0);
  const title = item.kind === 'voice_note' ? 'Voice message' : item.name;
  const playbackPercent = duration
    ? Math.min(100, (elapsed * 100) / duration)
    : 0;

  const toggle = () => {
    if (player.playing) player.pause();
    else {
      setFailed(false);
      setLoaded(true);
      player.play();
    }
  };

  return (
    <View style={styles.audio}>
      <IconButton
        name={player.playing ? 'pause' : 'play'}
        accessibilityLabel={`${player.playing ? 'Pause' : 'Play'} ${title}`}
        disabled={!item.source?.uri}
        onPress={toggle}
        color={theme.colors.primary}
        style={{ backgroundColor: theme.colors.primarySoft }}
      />
      <View style={styles.audioDetails}>
        <Text
          style={[theme.typography.label, { color: theme.colors.textPrimary }]}
        >
          {title}
        </Text>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Playback progress"
          accessibilityValue={{
            min: 0,
            max: 100,
            now: Math.round(playbackPercent),
          }}
          style={[
            styles.progressTrack,
            { backgroundColor: theme.colors.border },
          ]}
        >
          <View
            style={{
              width: `${playbackPercent}%`,
              height: '100%',
              backgroundColor: theme.colors.primary,
            }}
          />
        </View>
        <Text
          style={[
            theme.typography.caption,
            { color: theme.colors.textSecondary },
          ]}
        >
          {failed
            ? 'Could not play audio. Try again.'
            : `${chatDuration(elapsed)}${
                duration ? ` / ${chatDuration(duration)}` : ''
              }`}
        </Text>
      </View>
      {loaded && item.source?.uri ? (
        <Video
          source={{ uri: item.source.uri, headers: item.source.headers }}
          paused={!player.playing}
          style={styles.hiddenPlayer}
          playInBackground={false}
          playWhenInactive={false}
          onLoad={({ duration: seconds }) => {
            if (Number.isFinite(seconds) && seconds > 0)
              setDuration(seconds * 1000);
          }}
          onProgress={({ currentTime }) => setElapsed(currentTime * 1000)}
          onEnd={() => {
            setLoaded(false);
            setElapsed(0);
            player.pause();
          }}
          onError={() => {
            setFailed(true);
            setLoaded(false);
            player.pause();
          }}
        />
      ) : null}
    </View>
  );
}

export function ChatVideoPreview({
  item,
  autoPlay = false,
}: {
  item: ChatAttachmentItem;
  autoPlay?: boolean;
}) {
  const theme = useTheme();
  const id = `video:${item.id}`;
  const player = useChatPlayer(id);
  const [begun, setBegun] = useState(autoPlay);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (autoPlay) usePlayback.setState({ active: id });
  }, [autoPlay, id]);
  if (!item.source?.uri || failed) {
    return (
      <Text
        style={[theme.typography.body, { color: theme.colors.textSecondary }]}
      >
        Video unavailable
      </Text>
    );
  }
  return (
    <View style={styles.videoBox}>
      {begun ? (
        <Video
          source={{ uri: item.source.uri, headers: item.source.headers }}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          paused={!player.playing}
          playInBackground={false}
          playWhenInactive={false}
          onEnd={() => {
            setBegun(false);
            player.pause();
          }}
          onError={() => {
            setFailed(true);
            player.pause();
          }}
        />
      ) : item.thumbnail ? (
        <Image
          source={[item.thumbnail]}
          resizeMode="contain"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View style={styles.videoToggle}>
        <IconButton
          accessibilityLabel={player.playing ? 'Pause video' : 'Play video'}
          name={player.playing ? 'pause' : 'play'}
          variant="media"
          onPress={() => {
            if (player.playing) player.pause();
            else {
              setBegun(true);
              player.play();
            }
          }}
        />
      </View>
    </View>
  );
}

function MediaTile({
  item,
  single,
  onOpen,
}: {
  item: ChatAttachmentItem;
  single: boolean;
  onOpen: () => void;
}) {
  const theme = useTheme();
  const [imageFailed, setImageFailed] = useState(false);
  const thumbnail =
    item.thumbnail ?? (item.kind === 'image' ? item.source : undefined);
  return (
    <PressableScale
      accessibilityLabel={`Open ${item.name}`}
      disabled={!item.source?.uri}
      onPress={onOpen}
      style={[
        styles.tile,
        single ? styles.singleTile : styles.albumTile,
        {
          backgroundColor: theme.colors.surfaceSecondary,
          borderRadius: theme.radius.md,
        },
      ]}
    >
      {thumbnail && !imageFailed ? (
        <Image
          source={[thumbnail]}
          resizeMode="cover"
          style={styles.tileImage}
          onError={() => setImageFailed(true)}
        />
      ) : null}
      {item.kind === 'video' || !thumbnail || imageFailed ? (
        <View
          style={[styles.circle, { backgroundColor: theme.colors.surface }]}
        >
          <AppIcon
            name={item.kind === 'video' ? 'play' : 'image'}
            size={20}
            color={theme.colors.primary}
          />
        </View>
      ) : null}
    </PressableScale>
  );
}

function AttachmentViewer({
  items,
  index,
  onClose,
  onSelect,
}: {
  items: readonly ChatAttachmentItem[];
  index: number | null;
  onClose: () => void;
  onSelect: (index: number) => void;
}) {
  const theme = useTheme();
  const item = index === null ? undefined : items[index];
  return (
    <Modal
      visible={Boolean(item)}
      animationType="fade"
      onRequestClose={onClose}
    >
      {item && index !== null ? (
        <SafeAreaProvider>
          <SafeAreaView
            accessibilityViewIsModal
            style={[
              styles.viewer,
              { backgroundColor: theme.colors.background },
            ]}
          >
            <View style={styles.viewerHeader}>
              <Text
                numberOfLines={2}
                style={[
                  theme.typography.label,
                  styles.flex,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {items.length > 1 ? `${index + 1} of ${items.length} · ` : ''}
                {item.name}
              </Text>
              <IconButton name="x" accessibilityLabel="Close media viewer" onPress={onClose} />
            </View>
            <View style={styles.viewerMedia}>
              {item.kind === 'video' ? (
                <ChatVideoPreview
                  key={item.id}
                  item={{ ...item, id: `full:${item.id}` }}
                  autoPlay
                />
              ) : (
                <Image
                  accessibilityLabel={item.name}
                  source={item.source ? [item.source] : undefined}
                  style={StyleSheet.absoluteFill}
                  resizeMode="contain"
                />
              )}
            </View>
            {item.caption ? (
              <Text
                style={[
                  theme.typography.body,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {item.caption}
              </Text>
            ) : null}
            {items.length > 1 ? (
              <View style={styles.viewerHeader}>
                <GroupButton
                  title="Previous"
                  disabled={index === 0}
                  onPress={() => onSelect(index - 1)}
                />
                <GroupButton
                  title="Next"
                  disabled={index === items.length - 1}
                  onPress={() => onSelect(index + 1)}
                />
              </View>
            ) : null}
          </SafeAreaView>
        </SafeAreaProvider>
      ) : null}
    </Modal>
  );
}

export function ChatAttachmentView({
  items,
  onOpenDocument,
  savingAttachmentId,
}: {
  items: readonly ChatAttachmentItem[];
  onOpenDocument?: (item: ChatAttachmentItem) => void;
  savingAttachmentId?: string;
}) {
  const theme = useTheme();
  const [index, setIndex] = useState<number | null>(null);
  const media = items.filter(
    item => item.kind === 'image' || item.kind === 'video',
  );
  return (
    <View style={styles.attachments}>
      {media.length ? (
        <View style={styles.album}>
          {media.map((item, position) => (
            <MediaTile
              key={item.id}
              item={item}
              single={media.length === 1}
              onOpen={() => {
                pauseChatPlayback();
                setIndex(position);
              }}
            />
          ))}
        </View>
      ) : null}
      {media.length === 1 && media[0].caption ? (
        <Text
          style={[
            theme.typography.caption,
            { color: theme.colors.textSecondary },
          ]}
        >
          {media[0].caption}
        </Text>
      ) : null}
      {items
        .filter(item => item.kind === 'audio' || item.kind === 'voice_note')
        .map(item => (
          <ChatAudio key={item.id} item={item} />
        ))}
      {items
        .filter(item => item.kind === 'file')
        .map(item => (
          <View key={item.id} style={styles.file}>
            <View style={styles.flex}>
              <Text
                style={[
                  theme.typography.label,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {item.name}
              </Text>
              <Text
                style={[
                  theme.typography.caption,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {documentDetails(item)}
              </Text>
            </View>
            <GroupButton
              title="Download"
              icon="clipboard"
              disabled={!item.source?.uri || !onOpenDocument}
              busy={savingAttachmentId === item.id}
              onPress={() => onOpenDocument?.(item)}
            />
          </View>
        ))}
      {index !== null ? (
        <AttachmentViewer
          items={media}
          index={index}
          onClose={() => setIndex(null)}
          onSelect={setIndex}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  attachments: { gap: 8 },
  album: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    width: 240,
    maxWidth: '100%',
  },
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  singleTile: { width: '100%', height: 180 },
  albumTile: { width: '48%', height: 115 },
  tileImage: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  circle: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
  },
  videoBox: { flex: 1, minHeight: 150, backgroundColor: '#000000' },
  videoToggle: { position: 'absolute', right: 12, bottom: 12 },
  viewer: { flex: 1, paddingHorizontal: 12, paddingVertical: 8, gap: 12 },
  viewerMedia: { flex: 1 },
  viewerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  audio: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 164 },
  audioDetails: { flex: 1, minWidth: 0, gap: 4 },
  progressTrack: { height: 4, borderRadius: 2, overflow: 'hidden' },
  hiddenPlayer: { width: 1, height: 1, opacity: 0, position: 'absolute' },
  file: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  flex: { flex: 1, minWidth: 0 },
});
