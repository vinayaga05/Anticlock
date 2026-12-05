import React, { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  StyleSheet,
  Text,
  View,
  type ViewToken,
  useWindowDimensions,
} from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Portal } from 'react-native-teleport';
import { AppIcon } from '@/shared/components/AppIcon';
import { MediaScrollGestures } from '@/shared/components/MediaGestureBoundary';
import { PinchZoomMedia } from '@/shared/components/PinchZoomMedia';
import { VideoPlayer } from '@/features/video/components/VideoPlayer';
import { MediaTapArea } from '@/features/video/components/MediaTapArea';
import { feedMediaMemory } from '@/features/video/playback/feedMediaMemory';
import type { PostMedia } from '@/shared/data/flash/types';
import { useTheme } from '@/shared/hooks/useTheme';
import { MainTabHorizontalScrollView, MainTabSwipeContext } from '@/shared/navigation/MainTabGestures';
import {
  beginFlashVideoHandoff,
  flashVideoHostName,
  releaseFlashVideoOwner,
  useFlashVideoHandoff,
} from '../flashVideoHandoff';

const DEFAULT_PHOTO_ASPECT_RATIO = 3 / 2;
const DEFAULT_MEDIA_ASPECT_RATIO = 4 / 5;

function frameAspectRatio(media: PostMedia[]) {
  const first = media[0];
  const ratio = first.aspectRatio;
  // Limit extreme formats to a usable feed height. Media still fits uncropped.
  if (first.type !== 'audio' && ratio && Number.isFinite(ratio) && ratio > 0) {
    return Math.max(9 / 16, Math.min(2, ratio));
  }
  return media.every(item => item.type === 'image')
    ? DEFAULT_PHOTO_ASPECT_RATIO
    : DEFAULT_MEDIA_ASPECT_RATIO;
}
type OpenVideo = (mediaId: string, handoffId?: string) => boolean | void;
type Transfer = ReturnType<typeof useFlashVideoHandoff.getState>['transfer'];

type Props = {
  postId: string;
  media: PostMedia[];
  playbackActive?: boolean;
  preparationEnabled?: boolean;
  onMediaDoubleTap?: () => void;
  onPhotoPress?: (id: string) => void;
  onVideoPress?: OpenVideo;
};

function ActiveMedia({
  item,
  memoryKey,
  postKey,
  active,
  transfer,
  onMediaDoubleTap,
  onOpenFullscreen,
}: {
  item: PostMedia;
  memoryKey: string;
  postKey: string;
  active: boolean;
  transfer: Transfer;
  onMediaDoubleTap?: () => void;
  onOpenFullscreen?: () => void;
}) {
  const [intent, setIntent] = useState(() => ({
    ...feedMediaMemory.get(memoryKey),
    muted: feedMediaMemory.get(postKey).muted,
  }));
  // VideoPlayer restores only once per source load, including URL refreshes.
  const initialPosition = feedMediaMemory.get(memoryKey).position;
  const isVideo = item.type === 'video';
  const opening = transfer?.phase === 'opening';
  const fullscreen = transfer?.phase === 'fullscreen';
  const controls = fullscreen ? transfer.fullscreen : null;
  const controlsEnabled = fullscreen ? controls?.controlsEnabled === true : active;
  const originGestures = useContext(MediaScrollGestures);
  const originTabSwipe = useContext(MainTabSwipeContext);
  const pagerGesture = controls?.pagerGesture;
  const scrollGestures = useMemo(
    () => fullscreen ? pagerGesture ? [pagerGesture] : [] : originGestures,
    [fullscreen, originGestures, pagerGesture],
  );
  const player = (
    <VideoPlayer
      {...controls}
      key={item.url}
      uri={item.url}
      preloading={fullscreen ? !controlsEnabled : !(active || (opening && transfer.wasActive))}
      playbackFocusOverride={opening ? transfer.wasActive : fullscreen ? controlsEnabled : undefined}
      playbackReadyScope={fullscreen ? transfer.id : undefined}
      controlsEnabled={controlsEnabled}
      poster={item.posterUrl}
      resizeMode={controls?.resizeMode ?? 'contain'}
      mediaKind={item.type === 'audio' ? 'audio' : 'video'}
      muted={controls?.muted ?? intent.muted}
      muteControlStyle={fullscreen ? undefined : styles.muteControl}
      transparentControls={isVideo && !fullscreen}
      pinchToZoom={isVideo}
      controlsBackdrop={
        isVideo && active && !fullscreen ? (
          <View
            style={styles.controlFade}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Svg width="100%" height="100%">
              <Defs>
                <LinearGradient
                  id="flashControls"
                  x1="0%"
                  y1="0%"
                  x2="0%"
                  y2="100%"
                >
                  <Stop offset="0" stopColor="#000" stopOpacity={0} />
                  <Stop offset="0.48" stopColor="#000" stopOpacity={0.5} />
                  <Stop offset="1" stopColor="#000" stopOpacity={0.74} />
                </LinearGradient>
              </Defs>
              <Rect width="100%" height="100%" fill="url(#flashControls)" />
            </Svg>
          </View>
        ) : undefined
      }
      paused={controls?.paused ?? intent.paused}
      initialPositionSeconds={initialPosition}
      onMediaDoubleTap={fullscreen ? controls?.onMediaDoubleTap : onMediaDoubleTap}
      onOpenFullscreen={opening || fullscreen ? undefined : onOpenFullscreen}
      onMutedChange={muted => {
        feedMediaMemory.update(memoryKey, { muted });
        feedMediaMemory.update(postKey, { muted });
        setIntent(previous => ({ ...previous, muted }));
        controls?.onMutedChange?.(muted);
      }}
      onPausedChange={paused => {
        feedMediaMemory.update(memoryKey, { paused });
        setIntent(previous => ({ ...previous, paused }));
        controls?.onPausedChange?.(paused);
      }}
      onPlaybackProgress={(position, duration) => {
        feedMediaMemory.update(memoryKey, { position });
        controls?.onPlaybackProgress?.(position, duration);
      }}
      onPlaybackComplete={duration => {
        feedMediaMemory.update(memoryKey, { position: 0 });
        controls?.onPlaybackComplete?.(duration);
      }}
    />
  );

  if (!isVideo) return player;
  return (
    <Portal hostName={opening || fullscreen ? flashVideoHostName(transfer.id) : undefined} style={StyleSheet.absoluteFill}>
      {/* Move a native wrapper so the video itself never detaches from its parent. */}
      <View collapsable={false} style={StyleSheet.absoluteFill}>
        <MainTabSwipeContext.Provider value={fullscreen ? null : originTabSwipe}>
          <MediaScrollGestures.Provider value={scrollGestures}>{player}</MediaScrollGestures.Provider>
        </MainTabSwipeContext.Provider>
      </View>
    </Portal>
  );
}

function MediaSlide({
  item,
  postId,
  width,
  aspectRatio,
  active,
  prepare = false,
  onMediaDoubleTap,
  onPhotoPress,
  onVideoPress,
}: {
  item: PostMedia;
  postId: string;
  width: number | '100%';
  aspectRatio: number;
  active: boolean;
  prepare?: boolean;
  onMediaDoubleTap?: () => void;
  onPhotoPress?: (id: string) => void;
  onVideoPress?: OpenVideo;
}) {
  const theme = useTheme();
  const ownerId = useId();
  const memoryKey = `flash:${postId}:${item.id}`;
  const transfer = useFlashVideoHandoff(state =>
    state.transfer?.ownerId === ownerId && state.transfer.uri === item.url &&
    state.transfer.mediaKey === memoryKey ? state.transfer : null,
  );
  const transferredAway = transfer?.phase === 'fullscreen';
  useLayoutEffect(() => () => releaseFlashVideoOwner(ownerId), [item.url, memoryKey, ownerId]);
  useLayoutEffect(() => {
    if (active && transfer?.phase === 'returning') releaseFlashVideoOwner(ownerId);
  }, [active, ownerId, transfer?.phase]);

  const playable = item.type === 'video' || item.type === 'audio';
  const hasPlayer = playable && (active || prepare || Boolean(transfer));
  const openVideo = () => {
    if (!onVideoPress || transfer) return;
    if (!hasPlayer) {
      onVideoPress(item.id);
      return;
    }
    const id = beginFlashVideoHandoff({ ownerId, mediaKey: memoryKey, uri: item.url, wasActive: active });
    if (id && onVideoPress(item.id, id) === false) releaseFlashVideoOwner(ownerId);
  };
  const openMedia = item.type === 'video' && onVideoPress ? openVideo
    : item.type === 'image' && onPhotoPress ? () => onPhotoPress(item.id) : undefined;
  const tapArea = !transfer && (!hasPlayer || !active) && (onMediaDoubleTap || openMedia) ? (
    <MediaTapArea
      onDoubleTap={onMediaDoubleTap}
      onSingleTap={openMedia}
      testID={openMedia ? `flash-${item.type}-open` : undefined}
      accessibilityLabel={openMedia ? `Open ${item.type === 'image' ? 'photo' : 'video'} full screen` : undefined}
    />
  ) : null;
  const photoVisible = !hasPlayer && (item.type === 'image' || Boolean(item.posterUrl));
  return (
    <View
      style={[
        styles.slide,
        {
          width,
          aspectRatio,
          backgroundColor: theme.colors.surfaceMuted,
        },
      ]}
    >
      {transferredAway && item.posterUrl ? (
        <Image source={{ uri: item.posterUrl }} style={styles.mediaImage} resizeMode="contain" />
      ) : null}
      {hasPlayer ? (
        <ActiveMedia
          key={`${postId}:${item.id}`}
          item={item}
          active={active}
          transfer={transfer}
          memoryKey={memoryKey}
          postKey={`flash:${postId}:sound`}
          onMediaDoubleTap={onMediaDoubleTap}
          onOpenFullscreen={openMedia}
        />
      ) : item.type === 'image' || item.posterUrl ? (
        <PinchZoomMedia mediaKey={`${postId}:${item.id}:${item.url}`} overlay={tapArea}>
        <Image
          source={
            item.type === 'image'
              ? typeof item.url === 'number'
                ? item.url
                : { uri: item.url }
              : { uri: item.posterUrl }
          }
          style={styles.mediaImage}
          resizeMode="contain"
        />
        </PinchZoomMedia>
      ) : (
        <View style={styles.placeholder}>
          <AppIcon
            name={item.type === 'audio' ? 'music' : 'play'}
            size={32}
            color={theme.colors.textSecondary}
          />
          <Text style={{ color: theme.colors.textSecondary }}>
            {item.type === 'audio' ? 'Audio post' : 'Video'}
          </Text>
        </View>
      )}
      {playable && !hasPlayer ? (
        <View style={styles.playBadge} pointerEvents="none">
          <AppIcon name="play" size={20} color="#fff" fill="#fff" />
        </View>
      ) : null}
      {!photoVisible ? tapArea : null}
    </View>
  );
}

export function FlashMediaCarousel({
  postId,
  media,
  playbackActive = false,
  preparationEnabled = false,
  onMediaDoubleTap,
  onPhotoPress,
  onVideoPress,
}: Props) {
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const width = measuredWidth || windowWidth;
  const [activeId, setActiveId] = useState<string | null>(media[0]?.id ?? null);
  const [moving, setMoving] = useState(false);
  useLayoutEffect(() => {
    // A tab/overlay/background transition can interrupt a gesture before its
    // end event arrives. Do not retain that transient lock on return.
    if (!playbackActive) setMoving(false);
  }, [playbackActive]);
  const mediaIds = JSON.stringify(media.map(item => item.id));
  const previousMediaIds = useRef(mediaIds);
  const ownershipChanged = previousMediaIds.current !== mediaIds;
  useLayoutEffect(() => {
    if (previousMediaIds.current === mediaIds) return;
    previousMediaIds.current = mediaIds;
    // A retained id can move to a hidden page after a refresh. Wait for a
    // current viewability callback before giving any new page playback.
    if (media.length > 1) setActiveId(null);
  }, [media.length, mediaIds]);
  const latestMedia = useRef(media);
  latestMedia.current = media;
  const viewability = useRef({ itemVisiblePercentThreshold: 80 }).current;
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<PostMedia>[] }) => {
      const visible = viewableItems.find(
        v =>
          v.isViewable &&
          v.index != null &&
          latestMedia.current[v.index]?.id === v.item.id,
      );
      setActiveId(visible?.item.id ?? null);
    },
    [],
  );
  if (!media.length) return null;
  // Size once from the first attachment so swiping does not move the feed.
  const aspectRatio = frameAspectRatio(media);
  const currentId =
    !ownershipChanged && media.some(m => m.id === activeId) ? activeId : null;
  if (media.length === 1)
    return (
      <MediaSlide
        item={media[0]}
        postId={postId}
        width="100%"
        aspectRatio={aspectRatio}
        prepare={preparationEnabled}
        active={playbackActive}
        onMediaDoubleTap={onMediaDoubleTap}
        onPhotoPress={onPhotoPress}
        onVideoPress={onVideoPress}
      />
    );
  return (
    <View
      style={[styles.wrap, { aspectRatio }]}
      onLayout={event => setMeasuredWidth(event.nativeEvent.layout.width)}
    >
      <FlatList
        data={media}
        horizontal
        renderScrollComponent={props => (
          <MainTabHorizontalScrollView {...props} />
        )}
        pagingEnabled
        nestedScrollEnabled
        bounces={false}
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        style={styles.list}
        keyExtractor={item => item.id}
        extraData={[
          playbackActive,
          preparationEnabled,
          currentId,
          moving,
          onPhotoPress,
          onVideoPress,
        ]}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewability}
        onScrollBeginDrag={() => setMoving(true)}
        onMomentumScrollBegin={() => setMoving(true)}
        onScrollEndDrag={event => {
          if (!event.nativeEvent.velocity?.x) setMoving(false);
        }}
        onMomentumScrollEnd={() => setMoving(false)}
        initialNumToRender={1}
        windowSize={3}
        getItemLayout={(_, index) => ({
          length: width,
          offset: width * index,
          index,
        })}
        renderItem={({ item }) => (
          <MediaSlide
            item={item}
            postId={postId}
            width={width}
            aspectRatio={aspectRatio}
            prepare={preparationEnabled && !moving && item.id === currentId}
            active={playbackActive && !moving && item.id === currentId}
            onMediaDoubleTap={
              !moving && item.id === currentId ? onMediaDoubleTap : undefined
            }
            onPhotoPress={
              !moving && item.id === currentId ? onPhotoPress : undefined
            }
            onVideoPress={
              !moving && item.id === currentId ? onVideoPress : undefined
            }
          />
        )}
      />
      <View style={styles.pageControl} pointerEvents="none">
        {media.map(item => (
          <View
            key={item.id}
            style={[
              styles.dot,
              item.id === currentId ? styles.dotActive : styles.dotInactive,
            ]}
          />
        ))}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  muteControl: { right: 12, bottom: 16 },
  controlFade: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 94,
  },
  wrap: { width: '100%' },
  list: { flex: 1 },
  slide: { overflow: 'hidden' },
  mediaImage: { width: '100%', height: '100%' },
  placeholder: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  playBadge: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,.15)',
  },
  pageControl: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 12,
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
  },
  dot: { borderRadius: 9, backgroundColor: '#fff' },
  dotInactive: { width: 6, height: 6, opacity: 0.45 },
  dotActive: { width: 7, height: 7 },
});
