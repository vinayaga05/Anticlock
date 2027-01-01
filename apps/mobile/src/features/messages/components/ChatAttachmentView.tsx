import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  I18nManager,
  Image,
  Modal,
  StyleSheet,
  Text,
  View,
  type ImageURISource,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Video from 'react-native-video';
import { create } from 'zustand';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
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
  waveform?: readonly number[] | null;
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

const waveformHeight = 28;

export function ChatAudio({ item }: { item: ChatAttachmentItem }) {
  const theme = useTheme();
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;
  const player = useChatPlayer(`audio:${item.id}`);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(item.durationMs ?? 0);
  const voiceNote = item.kind === 'voice_note';
  const waveform = useMemo(() => {
    const samples = voiceNote ? item.waveform : undefined;
    return Array.isArray(samples) && samples.length > 1 && samples.length <= 40
      && samples.every(sample => Number.isInteger(sample) && sample >= 0 && sample <= 100)
      ? samples
      : undefined;
  }, [item.waveform, voiceNote]);
  const title = voiceNote ? 'Voice message' : item.name;
  const playbackPercent = duration
    ? Math.max(0, Math.min(100, (elapsed * 100) / duration))
    : 0;
  const clock = elapsed > 0 && duration
    ? `${chatDuration(elapsed)} / ${chatDuration(duration)}`
    : duration || loaded ? chatDuration(duration || elapsed) : undefined;

  const toggle = () => {
    if (player.playing) player.pause();
    else {
      setFailed(false);
      setLoaded(true);
      player.play();
    }
  };

  return (
    <View
      style={[
        styles.audio,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
        },
      ]}
    >
      <IconButton
        name={player.playing ? 'pause' : 'play'}
        accessibilityLabel={`${player.playing ? 'Pause' : 'Play'} ${title}`}
        disabled={!item.source?.uri}
        onPress={toggle}
        color={accent}
        style={{ backgroundColor: theme.colors.primarySoft }}
      />
      <View style={styles.audioDetails}>
        <View style={styles.audioHeading}>
          {voiceNote ? <AppIcon name="mic" size={14} color={accent} /> : null}
          <Text
            numberOfLines={2}
            style={[theme.typography.bodyBold, styles.flex, { color: theme.colors.textPrimary }]}
          >
            {title}
          </Text>
        </View>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={waveform ? 'Voice waveform playback progress' : 'Playback progress'}
          accessibilityValue={duration ? {
            min: 0,
            max: 100,
            now: Math.round(playbackPercent),
          } : undefined}
          style={[styles.progressRail, waveform && styles.waveformRail]}
        >
          {waveform ? (
            <View style={styles.waveformBars} pointerEvents="none">
              {waveform.map((sample, index) => (
                <View
                  key={index}
                  style={[
                    styles.waveformBar,
                    {
                      height: Math.max(2, sample * waveformHeight / 100),
                      backgroundColor: (index + 0.5) * 100 / waveform.length <= playbackPercent
                        ? accent
                        : theme.colors.textTertiary,
                    },
                  ]}
                />
              ))}
            </View>
          ) : (
            <View style={[styles.progressTrack, { backgroundColor: theme.colors.borderStrong }]}>
              <View style={[styles.progressFill, { width: `${playbackPercent}%`, backgroundColor: accent }]} />
            </View>
          )}
          {duration > 0 ? (
            <View
              pointerEvents="none"
              style={[
                styles.progressDot,
                waveform && styles.waveformDot,
                { start: `${playbackPercent}%`, backgroundColor: accent },
              ]}
            />
          ) : null}
        </View>
        {failed || clock ? (
          <Text
            accessibilityLiveRegion={failed ? 'polite' : 'none'}
            style={[theme.typography.caption, styles.clock, { color: theme.colors.textSecondary }]}
          >
            {failed ? 'Could not play audio. Try again.' : clock}
          </Text>
        ) : null}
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
          onProgress={({ currentTime }) => {
            if (Number.isFinite(currentTime)) setElapsed(Math.max(0, currentTime) * 1000);
          }}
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
  wide,
  hiddenCount,
  onOpen,
}: {
  item: ChatAttachmentItem;
  single: boolean;
  wide: boolean;
  hiddenCount: number;
  onOpen: () => void;
}) {
  const theme = useTheme();
  const [failedUri, setFailedUri] = useState<string>();
  const thumbnail =
    item.thumbnail ?? (item.kind === 'image' ? item.source : undefined);
  const hasThumbnail = Boolean(thumbnail?.uri && thumbnail.uri !== failedUri);
  const disabled = !item.source?.uri && !hiddenCount;
  return (
    <PressableScale
      accessibilityLabel={
        hiddenCount ? `Open album, ${hiddenCount} more` : `Open ${item.name}`
      }
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onOpen}
      style={[
        styles.tile,
        single ? styles.singleTile : styles.albumTile,
        wide && styles.wideTile,
        {
          backgroundColor: theme.colors.surfaceSecondary,
        },
      ]}
    >
      {thumbnail && hasThumbnail ? (
        <Image
          source={[thumbnail]}
          resizeMode="cover"
          style={styles.tileImage}
          accessibilityIgnoresInvertColors
          onError={() => setFailedUri(thumbnail.uri)}
        />
      ) : null}
      {!hiddenCount && (item.kind === 'video' || !hasThumbnail) ? (
        <View
          style={[
            styles.circle,
            {
              backgroundColor: hasThumbnail
                ? 'rgba(0,0,0,0.55)'
                : theme.colors.surface,
            },
          ]}
        >
          <AppIcon
            name={item.kind === 'video' ? 'play' : 'image'}
            size={20}
            color={hasThumbnail ? palette.white : theme.colors.textSecondary}
          />
        </View>
      ) : null}
      {!hiddenCount && item.kind === 'video' && item.durationMs ? (
        <View style={styles.mediaDuration}>
          <AppIcon name="video" size={12} color={palette.white} />
          <Text style={[theme.typography.caption, styles.onMedia]}>{chatDuration(item.durationMs)}</Text>
        </View>
      ) : null}
      {hiddenCount ? (
        <View style={styles.albumCount}>
          <Text style={[theme.typography.title, styles.onMedia]}>
            +{hiddenCount}
          </Text>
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
  const swipe = useMemo(
    () => Gesture.Pan()
      .enabled(items.length > 1)
      .activeOffsetX([-15, 15])
      .failOffsetY([-12, 12])
      .maxPointers(1)
      .runOnJS(true)
      .onEnd(({ translationX }) => {
        if (index === null || Math.abs(translationX) < 48) return;
        const forward = I18nManager.isRTL ? translationX > 0 : translationX < 0;
        const next = index + (forward ? 1 : -1);
        if (next >= 0 && next < items.length) onSelect(next);
      }),
    [index, items.length, onSelect],
  );
  return (
    <Modal
      visible={Boolean(item)}
      animationType="fade"
      onRequestClose={onClose}
    >
      {item && index !== null ? (
        <GestureHandlerRootView style={styles.flex}>
        <SafeAreaProvider>
          <SafeAreaView
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
            style={[styles.viewer, { backgroundColor: palette.black }]}
          >
            <View style={styles.viewerHeader}>
              <Text
                numberOfLines={2}
                style={[theme.typography.label, styles.flex, styles.onMedia]}
              >
                {items.length > 1 ? `${index + 1} of ${items.length} · ` : ''}
                {item.name}
              </Text>
              <IconButton
                name="x"
                accessibilityLabel="Close media viewer"
                variant="media"
                onPress={onClose}
              />
            </View>
            <GestureDetector gesture={swipe}>
            <View collapsable={false} style={styles.viewerMedia}>
              {item.kind === 'video' ? (
                <ChatVideoPreview
                  key={item.id}
                  item={{ ...item, id: `full:${item.id}` }}
                  autoPlay
                />
              ) : item.source?.uri ? (
                <Image
                  accessibilityLabel={item.name}
                  source={[item.source]}
                  style={StyleSheet.absoluteFill}
                  resizeMode="contain"
                  accessibilityIgnoresInvertColors
                />
              ) : (
                <Text style={[theme.typography.body, styles.unavailableMedia, styles.onMedia]}>Photo unavailable</Text>
              )}
            </View>
            </GestureDetector>
            {item.caption ? (
              <Text style={[theme.typography.body, styles.onMedia]}>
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
        </GestureHandlerRootView>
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
  const [activeMediaId, setActiveMediaId] = useState<string | null>(null);
  const media = items.filter(
    item => item.kind === 'image' || item.kind === 'video',
  );
  const activeIndex = media.findIndex(item => item.id === activeMediaId);
  useEffect(() => {
    if (activeMediaId !== null && activeIndex < 0) setActiveMediaId(null);
  }, [activeIndex, activeMediaId]);
  return (
    <View style={styles.attachments}>
      {media.length ? (
        <View style={styles.album}>
          {media.slice(0, 4).map((item, position) => (
            <MediaTile
              key={item.id}
              item={item}
              single={media.length === 1}
              wide={media.length === 3 && position === 0}
              hiddenCount={position === 3 ? media.length - 4 : 0}
              onOpen={() => {
                pauseChatPlayback();
                setActiveMediaId(item.id);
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
        .map(item => {
          const busy = savingAttachmentId === item.id;
          const available = Boolean(item.source?.uri && onOpenDocument);
          const disabled = !available || busy;
          const details = documentDetails(item);
          const accent =
            theme.mode === 'dark' ? palette.sky : theme.colors.primary;
          return (
            <PressableScale
              key={item.id}
              accessibilityLabel={
                busy
                  ? `Downloading ${item.name}`
                  : `${available ? 'Download ' : ''}${item.name}, ${details}`
              }
              accessibilityState={{ disabled, busy }}
              disabled={disabled}
              onPress={() => onOpenDocument?.(item)}
              style={[
                styles.file,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <View
                style={[
                  styles.fileIcon,
                  { backgroundColor: theme.colors.primarySoft },
                ]}
              >
                <AppIcon name="file-text" size={22} color={accent} />
              </View>
              <View style={styles.flex}>
                <Text
                  numberOfLines={2}
                  style={[
                    theme.typography.bodyBold,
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
                  {busy ? 'Downloading…' : details}
                </Text>
              </View>
              {busy ? (
                <ActivityIndicator color={accent} />
              ) : available ? (
                <View style={[styles.downloadIcon, { backgroundColor: theme.colors.primarySoft }]}>
                  <View style={styles.downloadArrow}>
                    <AppIcon name="arrow-up" size={16} color={accent} />
                  </View>
                  <View style={[styles.downloadBase, { backgroundColor: accent }]} />
                </View>
              ) : null}
            </PressableScale>
          );
        })}
      {activeIndex >= 0 ? (
        <AttachmentViewer
          items={media}
          index={activeIndex}
          onClose={() => setActiveMediaId(null)}
          onSelect={next => setActiveMediaId(media[next]?.id ?? null)}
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
    gap: 3,
    width: 254,
    maxWidth: '100%',
    borderRadius: 16,
    overflow: 'hidden',
  },
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  singleTile: { width: '100%', aspectRatio: 4 / 3 },
  albumTile: { flexBasis: '48%', flexGrow: 1, height: 108 },
  wideTile: { flexBasis: '100%' },
  tileImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  circle: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
  },
  mediaDuration: {
    position: 'absolute',
    bottom: 8,
    end: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 2,
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  albumCount: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  onMedia: { color: palette.white },
  videoBox: { flex: 1, minHeight: 150, backgroundColor: '#000000' },
  videoToggle: { position: 'absolute', right: 12, bottom: 12 },
  viewer: { flex: 1, paddingHorizontal: 12, paddingVertical: 8, gap: 12 },
  viewerMedia: { flex: 1 },
  unavailableMedia: { marginVertical: 'auto', textAlign: 'center' },
  viewerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  audio: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: 254,
    maxWidth: '100%',
    padding: 8,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  audioDetails: { flex: 1, minWidth: 0, gap: 4 },
  audioHeading: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  progressRail: { marginHorizontal: 4, height: 14, justifyContent: 'center' },
  progressTrack: { height: 4, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 2 },
  progressDot: { position: 'absolute', top: 3, width: 8, height: 8, borderRadius: 4, marginStart: -4 },
  waveformRail: { height: waveformHeight },
  waveformBars: { height: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 1 },
  waveformBar: { flex: 1, maxWidth: 4, borderRadius: 2 },
  waveformDot: { top: (waveformHeight - 8) / 2 },
  clock: { fontVariant: ['tabular-nums'] },
  hiddenPlayer: { width: 1, height: 1, opacity: 0, position: 'absolute' },
  file: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: 254,
    maxWidth: '100%',
    borderRadius: 16,
    padding: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  fileIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  downloadIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  downloadArrow: { transform: [{ rotate: '180deg' }] },
  downloadBase: { width: 12, height: 1.5, borderRadius: 1 },
  flex: { flex: 1, minWidth: 0 },
});
