import React, { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  StyleSheet,
  Text,
  View,
  type ViewToken,
  useWindowDimensions,
} from 'react-native';
import Animated from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useIsFocused } from '@react-navigation/native';
import { Portal } from 'react-native-teleport';
import { AppIcon } from '@/shared/components/AppIcon';
import { MediaScrollGestures } from '@/shared/components/MediaGestureBoundary';
import { PinchZoomMedia } from '@/shared/components/PinchZoomMedia';
import { VideoPlayer } from '@/features/video/components/VideoPlayer';
import { MediaTapArea } from '@/features/video/components/MediaTapArea';
import { feedMediaMemory } from '@/features/video/playback/feedMediaMemory';
import type { PostMedia } from '@/shared/data/flash/types';
import { useTheme } from '@/shared/hooks/useTheme';
import { preloadFlashImages } from '@/shared/publishing/flashImagePreload';
import type { useCommentsMediaPreview } from '@/shared/components/engagement/useCommentsMediaPreview';
import { MainTabHorizontalScrollView, MainTabSwipeContext } from '@/shared/navigation/MainTabGestures';
import { canCaptureFlashVideoFrame, captureFlashVideoFrame } from '../flashVideoFrame';
import {
  beginFlashVideoHandoff,
  flashVideoHostName,
  releaseFlashVideoOwner,
  useFlashVideoHandoff,
} from '../flashVideoHandoff';

const DEFAULT_PHOTO_ASPECT_RATIO = 3 / 2;
const DEFAULT_MEDIA_ASPECT_RATIO = 4 / 5;

function validRatio(ratio: number | undefined): ratio is number {
  return ratio !== undefined && Number.isFinite(ratio) && ratio > 0;
}

function boundedRatio(ratio: number) {
  return Math.max(9 / 16, Math.min(2, ratio));
}

function frameAspectRatio(media: PostMedia[]) {
  const first = media[0];
  const ratio = first.aspectRatio;
  // Limit extreme formats to a usable feed height. Media still fits uncropped.
  if (first.type !== 'audio' && validRatio(ratio)) {
    return boundedRatio(ratio);
  }
  return media.every(item => item.type === 'image')
    ? DEFAULT_PHOTO_ASPECT_RATIO
    : DEFAULT_MEDIA_ASPECT_RATIO;
}
type OpenVideo = (mediaId: string, handoffId?: string) => boolean | void;
type CommentsPreview = { hostName: string; style: ReturnType<typeof useCommentsMediaPreview>['mediaStyle'] };
type Transfer = ReturnType<typeof useFlashVideoHandoff.getState>['transfer'];

type Props = {
  postId: string;
  media: PostMedia[];
  playbackActive?: boolean;
  preparationEnabled?: boolean;
  onMediaDoubleTap?: () => void;
  onPhotoPress?: (id: string) => void;
  onVideoPress?: OpenVideo;
  commentsPreview?: CommentsPreview;
  onActiveMediaChange?: (id: string | null) => void;
};

function ActiveMedia({
  item,
  memoryKey,
  postKey,
  active,
  transfer,
  onMediaDoubleTap,
  onOpenFullscreen,
  onVideoDimensions,
  commentsPreview,
}: {
  item: PostMedia;
  memoryKey: string;
  postKey: string;
  active: boolean;
  transfer: Transfer;
  onMediaDoubleTap?: () => void;
  onOpenFullscreen?: () => void;
  onVideoDimensions?: (width: number, height: number) => void;
  commentsPreview?: CommentsPreview;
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
      showPreparedFrame={isVideo}
      resizeMode="contain"
      onVideoDimensions={onVideoDimensions}
      mediaKind={item.type === 'audio' ? 'audio' : 'video'}
      muted={controls?.muted ?? intent.muted}
      muteControlStyle={fullscreen ? undefined : styles.muteControl}
      transparentControls={isVideo}
      pinchToZoom={isVideo}
      pinchEscapesBounds={!fullscreen}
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
    <Portal hostName={fullscreen ? flashVideoHostName(transfer.id) : commentsPreview?.hostName} style={StyleSheet.absoluteFill}>
      {/* Keep the inline surface attached until the destination host mounts. */}
      {/* Move a native wrapper so the video itself never detaches from its parent. */}
      <Animated.View collapsable={false} pointerEvents={commentsPreview ? 'none' : 'auto'} style={commentsPreview ? commentsPreview.style : StyleSheet.absoluteFill}>
        <MainTabSwipeContext.Provider value={fullscreen ? null : originTabSwipe}>
          <MediaScrollGestures.Provider value={scrollGestures}>{player}</MediaScrollGestures.Provider>
        </MainTabSwipeContext.Provider>
      </Animated.View>
    </Portal>
  );
}

function MediaSlide({
  item,
  postId,
  width,
  aspectRatio,
  resolveAspectRatio = false,
  active,
  prepare = false,
  onMediaDoubleTap,
  onPhotoPress,
  onVideoPress,
  commentsPreview,
}: {
  item: PostMedia;
  postId: string;
  width: number | '100%';
  aspectRatio: number;
  resolveAspectRatio?: boolean;
  active: boolean;
  prepare?: boolean;
  onMediaDoubleTap?: () => void;
  onPhotoPress?: (id: string) => void;
  onVideoPress?: OpenVideo;
  commentsPreview?: CommentsPreview;
}) {
  const theme = useTheme();
  const focused = useIsFocused();
  const ownerId = useId();
  const surfaceRef = useRef<View>(null);
  const [decodedRatio, setDecodedRatio] = useState<number>();
  const onDimensions = (width: number, height: number) => {
    if (!resolveAspectRatio || !validRatio(width) || !validRatio(height)) return;
    const ratio = width / height;
    if (validRatio(ratio)) setDecodedRatio(boundedRatio(ratio));
  };
  const [heldFrame, setHeldFrame] = useState<string>();
  const pendingOpen = useRef<{ finish: (frameUri?: string) => void; timer?: ReturnType<typeof setTimeout> } | null>(null);
  useLayoutEffect(() => {
    setHeldFrame(undefined);
    return () => {
      clearTimeout(pendingOpen.current?.timer);
      pendingOpen.current = null;
    };
  }, [item.url, focused]);
  const memoryKey = `flash:${postId}:${item.id}`;
  const transfer = useFlashVideoHandoff(state =>
    state.transfer?.ownerId === ownerId && state.transfer.uri === item.url &&
    state.transfer.mediaKey === memoryKey ? state.transfer : null,
  );
  useLayoutEffect(() => {
    if (transfer?.frameUri) setHeldFrame(transfer.frameUri);
  }, [transfer?.frameUri]);
  useLayoutEffect(() => () => releaseFlashVideoOwner(ownerId), [item.url, memoryKey, ownerId]);
  useLayoutEffect(() => {
    if (active && transfer?.phase === 'returning') releaseFlashVideoOwner(ownerId);
  }, [active, ownerId, transfer?.phase]);

  const playable = item.type === 'video' || item.type === 'audio';
  const hasPlayer = playable && (active || prepare || Boolean(transfer));
  const openVideo = () => {
    if (!onVideoPress || transfer || pendingOpen.current) return;
    if (!hasPlayer) {
      onVideoPress(item.id);
      return;
    }
    const open = (frameUri?: string) => {
      const id = beginFlashVideoHandoff({ ownerId, mediaKey: memoryKey, uri: item.url, wasActive: active, frameUri });
      if (id && onVideoPress(item.id, id) === false) releaseFlashVideoOwner(ownerId);
    };
    if (!canCaptureFlashVideoFrame() || !surfaceRef.current) {
      open();
      return;
    }
    const request = { finish: (frameUri?: string) => {
      if (pendingOpen.current !== request) return;
      clearTimeout(pendingOpen.current.timer);
      pendingOpen.current = null;
      open(frameUri);
    }, timer: undefined as ReturnType<typeof setTimeout> | undefined };
    pendingOpen.current = request;
    // A failed capture or interrupted native measure must never block opening.
    request.timer = setTimeout(() => request.finish(), 500);
    surfaceRef.current.measureInWindow((x, y, width, height) => {
      void captureFlashVideoFrame({ x, y, width, height }).then(frame => {
        if (pendingOpen.current !== request) return;
        if (!frame) request.finish();
        else if (frame === heldFrame) request.finish(frame);
        else setHeldFrame(frame);
      });
    });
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
  const photoVisible = !hasPlayer && item.type === 'image';
  const videoPoster = item.type === 'video' && (transfer?.frameUri ?? heldFrame ?? item.posterUrl);
  return (
    <View
      ref={surfaceRef}
      collapsable={false}
      style={[
        styles.slide,
        {
          width,
          aspectRatio: resolveAspectRatio ? decodedRatio ?? aspectRatio : aspectRatio,
          backgroundColor: theme.colors.surfaceMuted,
        },
      ]}
    >
      {videoPoster ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Image
            testID="flash-video-placeholder"
            source={{ uri: videoPoster }}
            style={StyleSheet.absoluteFill}
            resizeMode="contain"
            onLoad={() => { if (heldFrame === videoPoster) pendingOpen.current?.finish(videoPoster); }}
            onError={() => { if (heldFrame === videoPoster) pendingOpen.current?.finish(); }}
          />
        </View>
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
          onVideoDimensions={onDimensions}
          commentsPreview={commentsPreview}
        />
      ) : item.type === 'image' || (item.type === 'audio' && item.posterUrl) ? (
        <PinchZoomMedia mediaKey={`${postId}:${item.id}:${item.url}`} overlay={tapArea} liftOnPinch>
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
          resizeMethod="resize"
          fadeDuration={0}
          onLoad={item.type === 'image' ? ({ nativeEvent: { source } }) => {
            if (source) onDimensions(source.width, source.height);
          } : undefined}
        />
        </PinchZoomMedia>
      ) : videoPoster ? null : (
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
  commentsPreview,
  onActiveMediaChange,
}: Props) {
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const width = measuredWidth || windowWidth;
  const [activeId, setActiveId] = useState<string | null>(media[0]?.id ?? null);
  const [moving, setMoving] = useState(false);
  const [dragOriginId, setDragOriginId] = useState<string | null>(null);
  useEffect(() => { onActiveMediaChange?.(activeId); }, [activeId, onActiveMediaChange]);
  useLayoutEffect(() => {
    // A tab/overlay/background transition can interrupt a gesture before its
    // end event arrives. Do not retain that transient lock on return.
    if (!playbackActive) {
      setMoving(false);
      setDragOriginId(null);
    }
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
  const nextPhoto = media[media.findIndex(item => item.id === activeId) + 1];
  const nextPhotoUrl = nextPhoto?.type === 'image' && typeof nextPhoto.url === 'string' ? nextPhoto.url : undefined;
  useEffect(() => {
    if (playbackActive && nextPhotoUrl) preloadFlashImages([nextPhotoUrl]);
  }, [nextPhotoUrl, playbackActive]);
  if (!media.length) return null;
  // Size once from the first attachment so swiping does not move the feed.
  const aspectRatio = frameAspectRatio(media);
  const currentId =
    !ownershipChanged && media.some(m => m.id === activeId) ? activeId : null;
  if (media.length === 1)
    return (
      <MediaSlide
        key={JSON.stringify([postId, media[0].id, media[0].url])}
        item={media[0]}
        postId={postId}
        width="100%"
        aspectRatio={aspectRatio}
        resolveAspectRatio={!validRatio(media[0].aspectRatio)}
        prepare={preparationEnabled}
        active={playbackActive}
        onMediaDoubleTap={onMediaDoubleTap}
        onPhotoPress={onPhotoPress}
        onVideoPress={onVideoPress}
        commentsPreview={commentsPreview}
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
          dragOriginId,
          onPhotoPress,
          onVideoPress,
        ]}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewability}
        onScrollBeginDrag={() => {
          setDragOriginId(currentId);
          setMoving(true);
        }}
        onMomentumScrollBegin={() => setMoving(true)}
        onScrollEndDrag={event => {
          if (!event.nativeEvent.velocity?.x) {
            setMoving(false);
            setDragOriginId(null);
          }
        }}
        onMomentumScrollEnd={() => {
          setMoving(false);
          setDragOriginId(null);
        }}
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
            // Pause the existing decoder during a swipe rather than replacing
            // its last frame with the cover and loading the source again.
            prepare={(preparationEnabled || playbackActive) &&
              (item.id === currentId || (moving && item.id === dragOriginId))}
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
            commentsPreview={item.id === currentId ? commentsPreview : undefined}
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
