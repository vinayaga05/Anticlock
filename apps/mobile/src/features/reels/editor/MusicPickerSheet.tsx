import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Keyboard, KeyboardAvoidingView, Modal, PanResponder,
  Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from 'react-native';
import Animated, { FadeInDown, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { storage } from '@/shared/services/storage';
import { useMusicLibraryQuery } from '../music/musicTracks';
import { audioKey, audioPages, clipSound, isCatalogAudio, type AudioChoice } from '../music/audioPicker';
import { importAudio, type AudioImportKind } from '../music/importAudio';
import { AudioArtwork, ImportIcon } from './AudioArtwork';
import { AudioBrowser } from './AudioBrowser';
import { ClipPreview } from './ClipPreview';
import { withClipAudio, type ClipEditState, type MusicTrackOption } from './clipEditModel';

type Props = {
  edit: ClipEditState;
  thumbnail?: string;
  profileId?: string;
  paused: boolean;
  onApply(edit: ClipEditState): void;
  onClose(): void;
};

function readKeys(key: string | undefined): string[] {
  if (!key) return [];
  try {
    const data: unknown = JSON.parse(storage.getString(key) ?? '[]');
    return Array.isArray(data) ? data.filter(item => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function MusicPickerSheet({ edit, profileId, thumbnail, paused, onApply, onClose }: Props) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const library = useMusicLibraryQuery(true);
  const savedKey = profileId && `clip.audio.saved.${profileId}`;
  const recentKey = profileId && `clip.audio.recent.${profileId}`;
  const [saved, setSaved] = useState(() => readKeys(savedKey));
  const [recent, setRecent] = useState(() => readKeys(recentKey));
  const [imports, setImports] = useState<MusicTrackOption[]>(() =>
    edit.music?.track.source === 'import' ? [edit.music.track] : []);
  const [current, setCurrent] = useState<AudioChoice | null>(edit.music?.track ?? null);
  const [playing, setPlaying] = useState(true);
  const [ready, setReady] = useState(false);
  const [importing, setImporting] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const searchRef = useRef<TextInput>(null);
  const original = useMemo(() => clipSound(edit, thumbnail), [edit, thumbnail]);
  const pages = useMemo(() => audioPages(library.data?.tracks ?? [], original, imports, saved, recent),
    [library.data, original, imports, saved, recent]);
  const selected = current?.source === 'original' ? null : current;
  const preview = useMemo(() => withClipAudio(edit, selected), [edit, selected]);
  const currentKey = current && audioKey(current);
  const latestKey = useRef(currentKey);
  latestKey.current = currentKey;

  const compact = height < 480;
  const full = searching || expanded || compact;
  const top = Math.max(insets.top, 12);
  const previewHeight = Math.max(0, height * 0.352 - top - 16);
  const source = edit.sources[0];
  const aspect = source?.width && source?.height ? source.width / source.height : 9 / 16;
  const stageStyle = useAnimatedStyle(() => ({
    height: withTiming(full ? 0 : previewHeight + 16, { duration: 240 }),
    opacity: withTiming(full ? 0 : 1, { duration: 180 }),
  }));

  const cancelSearch = () => {
    searchRef.current?.blur();
    Keyboard.dismiss();
    setQuery('');
    setSearching(false);
  };
  const dismiss = () => {
    if (searching) cancelSearch();
    else if (expanded) setExpanded(false);
    else onClose();
  };
  const drag = PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 6,
    onPanResponderRelease: (_, g) => {
      if (g.dy > 32) dismiss();
      if (g.dy < -32) setExpanded(true);
    },
  });

  const toggleSave = (item: AudioChoice) => {
    if (!savedKey || !isCatalogAudio(item)) return;
    const key = audioKey(item);
    const next = saved.includes(key) ? saved.filter(id => id !== key) : [key, ...saved];
    storage.set(savedKey, JSON.stringify(next));
    setSaved(next);
  };
  const audition = (item: AudioChoice) => {
    const key = audioKey(item);
    if (searching) cancelSearch();
    if (key === currentKey) {
      setPlaying(value => !value);
      return;
    }
    setCurrent(item);
    setReady(item.source === 'original');
    setPlaying(true);
    if (recentKey && isCatalogAudio(item)) {
      const history = [key, ...recent.filter(id => id !== key)].slice(0, 8);
      storage.set(recentKey, JSON.stringify(history));
      setRecent(history);
    }
  };

  const loadImport = async (kind: AudioImportKind) => {
    setImporting(true);
    try {
      const track = await importAudio(kind);
      if (track) {
        setImports(items => [track, ...items]);
        audition(track);
      }
    } catch (error) {
      Alert.alert('Import audio', error instanceof Error ? error.message : 'Try a different file.');
    } finally {
      setImporting(false);
    }
  };
  const chooseImport = () => Alert.alert('Import audio', 'Choose audio you have permission to use.', [
    { text: 'From a video', onPress: () => void loadImport('video') },
    { text: 'From Files', onPress: () => void loadImport('file') },
    { text: 'Cancel', style: 'cancel' },
  ]);

  const failed = () => {
    if (!currentKey || latestKey.current !== currentKey) return;
    latestKey.current = null;
    setReady(false);
    setCurrent(null);
    if (selected?.source === 'import') setImports(items => items.filter(item => item.id !== selected.id));
    Alert.alert('Audio unavailable', 'Try another track or import a playable file.');
  };
  const loaded = (durationMs: number) => {
    if (!selected || currentKey !== latestKey.current) return;
    if (!Number.isFinite(durationMs) || durationMs <= 0) return failed();
    if (selected.source === 'import' && selected.durationMs !== durationMs) {
      const measured = { ...selected, durationMs };
      setCurrent(measured);
      setImports(items => items.map(item => item.id === selected.id ? measured : item));
    }
    setReady(true);
  };

  const bottom = searching ? 8 : Math.max(insets.bottom, 10);
  const stopped = !playing || paused || importing;
  return (
    <Modal visible animationType="slide" onRequestClose={dismiss} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.root, { paddingTop: top }]} onAccessibilityEscape={dismiss}>
        <Animated.View style={[styles.stage, stageStyle]} accessibilityElementsHidden={full}
          importantForAccessibility={full ? 'no-hide-descendants' : 'auto'}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close music" />
          <View style={[styles.preview, { height: previewHeight, width: Math.min(width - 32, previewHeight * aspect) }]}>
            <ClipPreview
              sources={edit.sources} trimStartMs={edit.trimStartMs} trimEndMs={edit.trimEndMs}
              annotation={edit.annotation} originalVolume={current ? preview.originalVolume : 0}
              music={preview.music} paused={stopped} onTogglePlayback={() => setPlaying(!playing)}
              onMusicLoad={loaded} onMusicError={failed}
            />
          </View>
        </Animated.View>
        <View style={styles.sheet}>
          <View {...drag.panHandlers}>
            <Pressable style={styles.handle} accessibilityRole="button"
              accessibilityLabel={full ? 'Collapse audio picker' : 'Expand audio picker'}
              onPress={() => full ? dismiss() : setExpanded(true)}>
              <View style={styles.grabber} />
            </Pressable>
          </View>
          <View style={styles.searchRow}>
            {full && !searching ? (
              <PressableScale onPress={onClose} accessibilityLabel="Close music" hitSlop={10}>
                <AppIcon name="close" size={22} color="#fff" />
              </PressableScale>
            ) : null}
            <View style={styles.search}>
              <AppIcon name="search" size={17} color="#aab4bf" strokeWidth={2.2} />
              <TextInput ref={searchRef} value={query} onChangeText={setQuery} onFocus={() => setSearching(true)}
                placeholder="Search..." placeholderTextColor="#aab4bf" style={styles.input} keyboardAppearance="dark"
                returnKeyType="search" autoCorrect={false} autoCapitalize="none" accessibilityLabel="Search music"
                selectionColor="#fff" />
              {query ? (
                <PressableScale onPress={() => setQuery('')} accessibilityLabel="Clear search" style={styles.clear}>
                  <AppIcon name="close" size={16} color="#fff" />
                </PressableScale>
              ) : null}
            </View>
            {searching ? (
              <PressableScale accessibilityLabel="Cancel search" onPress={cancelSearch} hitSlop={8}>
                <Text style={styles.cancel}>Cancel</Text>
              </PressableScale>
            ) : (
              <PressableScale onPress={chooseImport} disabled={importing} accessibilityLabel="Import audio"
                style={styles.importButton} hitSlop={5}>
                {importing ? <ActivityIndicator color="#fff" size="small" /> : <ImportIcon />}
                <Text style={styles.importText}>Import audio</Text>
              </PressableScale>
            )}
          </View>
          <AudioBrowser
            pages={pages} searching={searching} query={query}
            failed={!!library.data?.remoteFailed || library.isError} loading={library.isLoading}
            retry={() => void library.refetch()} saved={saved} canSave={!!savedKey}
            current={current} playing={!stopped && ready} onSave={toggleSave} onPreview={audition}
          />
          {current ? (
            <Animated.View entering={FadeInDown.duration(210)} style={[styles.player, { marginBottom: bottom }]}>
              <AudioArtwork track={current} size={32} />
              <View style={styles.copy}>
                <Text numberOfLines={1} style={styles.title}>{current.title}</Text>
                {current.artist ? <Text numberOfLines={1} style={styles.artist}>{current.artist}</Text> : null}
              </View>
              <PressableScale style={styles.control} onPress={() => setPlaying(!playing)}
                accessibilityLabel={playing ? 'Pause audio' : 'Play audio'}>
                <AppIcon name={playing ? 'pause' : 'play'} size={24} color="#fff" fill="#fff" />
              </PressableScale>
              <PressableScale style={styles.control} onPress={() => onApply(preview)}
                disabled={!ready || importing} accessibilityState={{ disabled: !ready || importing }}
                accessibilityLabel={`Use ${current.title}`}>
                <View style={styles.forward}>
                  {ready ? <AppIcon name="arrow-right" color="#101215" size={20} strokeWidth={2.6} />
                    : <ActivityIndicator size="small" color="#101215" />}
                </View>
              </PressableScale>
            </Animated.View>
          ) : <View style={{ height: bottom }} />}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b1014' },
  stage: { alignItems: 'center', overflow: 'hidden' },
  preview: { borderRadius: 16, overflow: 'hidden', backgroundColor: '#07090a' },
  sheet: { flex: 1, backgroundColor: '#191d20', borderTopLeftRadius: 30, borderTopRightRadius: 30, overflow: 'hidden' },
  handle: { height: 34, alignItems: 'center', justifyContent: 'center' },
  grabber: { width: 32, height: 2.5, borderRadius: 3, backgroundColor: '#a1acb5' },
  searchRow: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingHorizontal: 16 },
  search: { flex: 1, minHeight: 44, flexDirection: 'row', gap: 7, alignItems: 'center',
    paddingLeft: 14, borderRadius: 24, backgroundColor: '#292f35' },
  input: { flex: 1, color: '#fff', fontSize: 17, paddingVertical: 8 },
  clear: { width: 36, height: 42, justifyContent: 'center', alignItems: 'center' },
  cancel: { fontSize: 16, color: '#fff' },
  importButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 32,
    borderRadius: 8, backgroundColor: '#292f35', paddingHorizontal: 14, gap: 5 },
  importText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  player: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 8, minHeight: 56,
    borderRadius: 16, paddingLeft: 16, paddingRight: 8, backgroundColor: '#3d3c3b' },
  copy: { flex: 1, gap: 2, paddingLeft: 12, paddingRight: 4, paddingVertical: 8 },
  title: { fontWeight: '600', color: 'white', fontSize: 14 },
  artist: { color: '#edecec', fontSize: 14 },
  control: { alignItems: 'center', justifyContent: 'center', width: 44, height: 48 },
  forward: { width: 29, height: 29, borderRadius: 15, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
});
