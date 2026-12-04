import { ProductDetailText as Text } from '@/features/services/components/ProductDetailText';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ImageSourcePropType,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { MediaGestureBoundary } from '@/shared/components/MediaGestureBoundary';
import { PinchZoomMedia } from '@/shared/components/PinchZoomMedia';
import { useIsFocused } from '@react-navigation/native';
import Video, { ViewType } from 'react-native-video';
import type { ProductImage } from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';

type GalleryProps = {
  media: ProductImage[];
  sampleMedia?: readonly { source: ImageSourcePropType; label: string }[];
  productName: string;
  isTestProduct?: boolean;
  saved?: boolean;
  savePending?: boolean;
  onSave?: () => void;
  onShare?: () => void;
};

type GalleryItem =
  | ProductImage
  | {
      id: string;
      kind: 'image';
      source: ImageSourcePropType;
      alt: string;
    };

const controlSize = Platform.OS === 'android' ? 48 : 44;

function GalleryControl({
  icon,
  label,
  onPress,
  busy = false,
  disabled = false,
  selected,
  navigation = false,
}: {
  icon: IconName;
  label: string;
  onPress?: () => void;
  busy?: boolean;
  disabled?: boolean;
  selected?: boolean;
  navigation?: boolean;
}) {
  const { colors, mode } = useTheme();
  const accent = mode === 'dark' ? colors.sports : colors.primary;
  return (
    <IconButton
      name={icon}
      accessibilityLabel={label}
      active={selected}
      filled={selected}
      animateSelection={selected !== undefined}
      busy={busy}
      disabled={disabled || busy}
      onPress={onPress}
      variant={navigation ? 'plain' : 'media'}
      color={navigation ? (disabled ? colors.textMuted : accent) : undefined}
      size={navigation ? 18 : undefined}
    />
  );
}

function ProductMedia({
  item,
  productName,
  playing,
  onPlay,
}: {
  item?: GalleryItem;
  productName: string;
  playing?: boolean;
  onPlay?: () => void;
}) {
  const { colors } = useTheme();
  const [imageFailed, setImageFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const isVideo = item?.kind === 'video';
  const sample = item && 'source' in item ? item : undefined;
  const imageUrl =
    item && 'url' in item
      ? isVideo
        ? item.thumbnailUrl
        : item.url
      : undefined;
  const imageSource =
    sample?.source ?? (imageUrl ? { uri: imageUrl } : undefined);

  if (item && isVideo && playing && !videoFailed) {
    return (
      <Video
        source={{ uri: item.url }}
        style={styles.media}
        controls
        resizeMode="contain"
        playInBackground={false}
        playWhenInactive={false}
        viewType={Platform.OS === 'android' ? ViewType.TEXTURE : undefined}
        onError={() => setVideoFailed(true)}
      />
    );
  }

  return (
    <View style={styles.media}>
      {imageSource && !imageFailed ? (
        <PinchZoomMedia mediaKey={item?.id ?? productName}>
        <Image
          source={imageSource}
          resizeMode={sample ? 'cover' : 'contain'}
          resizeMethod="resize"
          style={styles.media}
          accessible={!isVideo}
          accessibilityLabel={isVideo ? undefined : item?.alt || productName}
          onError={() => setImageFailed(true)}
        />
        </PinchZoomMedia>
      ) : !isVideo ? (
        <View style={styles.empty}>
          <AppIcon
            name="image"
            size={30}
            color={colors.textSecondary}
            aria-hidden
          />
          <Text style={[styles.emptyLabel, { color: colors.textSecondary }]}>
            Image unavailable
          </Text>
        </View>
      ) : null}
      {isVideo ? (
        <View pointerEvents="box-none" style={styles.empty}>
          {videoFailed ? (
            <Text
              style={[
                styles.videoError,
                { backgroundColor: colors.surface, color: colors.textPrimary },
              ]}
            >
              Video unavailable
            </Text>
          ) : (
            <GalleryControl
              icon="play"
              label={`Play video of ${productName}`}
              onPress={onPlay}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

export function ProductDetailGallery(props: GalleryProps) {
  const { media, sampleMedia, ...controls } = props;
  const slides: GalleryItem[] = sampleMedia?.length
    ? sampleMedia.map(({ source, label }, index) => ({
        id: `sample-${index}`,
        kind: 'image',
        source,
        alt: label,
      }))
    : media;
  const mediaKey = JSON.stringify(
    slides.map(item =>
      'source' in item
        ? [item.id, item.source]
        : [item.id, item.url, item.kind, item.thumbnailUrl],
    ),
  );
  return <ProductGallery key={mediaKey} media={slides} {...controls} />;
}

function ProductGallery({
  media,
  productName,
  isTestProduct,
  saved,
  savePending,
  onSave,
  onShare,
}: Omit<GalleryProps, 'media' | 'sampleMedia'> & { media: GalleryItem[] }) {
  const theme = useTheme();
  const { colors } = theme;
  const focused = useIsFocused();
  const galleryScroll = useMemo(() => Gesture.Native().shouldCancelWhenOutside(false), []);
  const [width, setWidth] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const activeIndexRef = useRef(0);
  const [playingIndex, setPlayingIndex] = useState<number>();
  const list = useRef<FlatList<GalleryItem>>(null);
  const accent = theme.mode === 'dark' ? colors.sports : colors.primary;
  const multiple = media.length > 1;
  const dotColor = (index: number) =>
    activeIndex === index ? accent : colors.textMuted;

  useLayoutEffect(() => {
    list.current?.scrollToOffset({
      offset: width * activeIndexRef.current,
      animated: false,
    });
  }, [width]);

  useLayoutEffect(() => {
    if (!focused) setPlayingIndex(undefined);
  }, [focused]);

  function select(index: number) {
    if (activeIndexRef.current === index) return;
    activeIndexRef.current = index;
    setActiveIndex(index);
    setPlayingIndex(undefined);
  }

  function goTo(index: number) {
    select(index);
    list.current?.scrollToOffset({ offset: width * index, animated: false });
  }

  return (
    <View
      style={[
        styles.gallery,
        {
          backgroundColor:
            theme.mode === 'dark' ? colors.surfaceMuted : colors.primarySoft,
        },
      ]}
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
    >
      <View style={styles.stage}>
        {multiple && width > 0 ? (
          <MediaGestureBoundary gesture={galleryScroll}>
          <GestureDetector gesture={galleryScroll}>
          <FlatList
            ref={list}
            data={media}
            horizontal
            pagingEnabled
            nestedScrollEnabled
            bounces={false}
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            initialNumToRender={1}
            windowSize={3}
            keyExtractor={item => item.id}
            getItemLayout={(_, index) => ({
              length: width,
              offset: width * index,
              index,
            })}
            onScrollBeginDrag={() => setPlayingIndex(undefined)}
            onScroll={event => {
              const index = Math.round(
                event.nativeEvent.contentOffset.x / width,
              );
              select(Math.max(0, Math.min(media.length - 1, index)));
            }}
            renderItem={({ item, index }) => (
              <View
                style={{ width }}
                accessibilityElementsHidden={index !== activeIndex}
                importantForAccessibility={
                  index === activeIndex ? 'auto' : 'no-hide-descendants'
                }
              >
                <ProductMedia
                  item={item}
                  productName={productName}
                  playing={
                    focused && index === activeIndex && playingIndex === index
                  }
                  onPlay={() => setPlayingIndex(index)}
                />
              </View>
            )}
          />
          </GestureDetector>
          </MediaGestureBoundary>
        ) : (
          <ProductMedia
            item={media[0]}
            productName={productName}
            playing={focused && playingIndex === 0}
            onPlay={() => setPlayingIndex(0)}
          />
        )}
        {isTestProduct ? (
          <View
            pointerEvents="none"
            style={[
              styles.badge,
              { backgroundColor: colors.surface, borderColor: accent },
            ]}
          >
            <Text style={[styles.badgeLabel, { color: accent }]}>
              TEST PRODUCT
            </Text>
          </View>
        ) : null}
        {onSave || onShare ? (
          <View style={styles.actions}>
            {onSave ? (
              <GalleryControl
                icon="bookmark"
                label={saved ? 'Remove product from saved' : 'Save product'}
                selected={saved}
                busy={savePending}
                onPress={onSave}
              />
            ) : null}
            {onShare ? (
              <GalleryControl
                icon="share"
                label="Share product"
                onPress={onShare}
              />
            ) : null}
          </View>
        ) : null}
      </View>
      {multiple ? (
        <View style={styles.pagination}>
          {width >= media.length * controlSize ? (
            media.map((item, index) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={`Show product ${item.kind} ${
                  index + 1
                } of ${media.length}`}
                accessibilityState={{ selected: activeIndex === index }}
                onPress={() => goTo(index)}
                style={({ pressed }) => [
                  styles.control,
                  { opacity: pressed ? 0.62 : 1 },
                ]}
              >
                <View
                  style={[styles.dot, { backgroundColor: dotColor(index) }]}
                />
              </Pressable>
            ))
          ) : (
            <>
              <GalleryControl
                icon="chevron-left"
                label="Previous product media"
                disabled={activeIndex === 0}
                onPress={() => goTo(activeIndex - 1)}
                navigation
              />
              <View
                style={styles.dots}
                accessible
                accessibilityLabel={`Product media ${activeIndex + 1} of ${
                  media.length
                }`}
              >
                {media.map((item, index) => (
                  <View
                    key={item.id}
                    style={[styles.dot, { backgroundColor: dotColor(index) }]}
                  />
                ))}
              </View>
              <GalleryControl
                icon="chevron-right"
                label="Next product media"
                disabled={activeIndex === media.length - 1}
                onPress={() => goTo(activeIndex + 1)}
                navigation
              />
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gallery: { width: '100%', borderRadius: 22, overflow: 'hidden' },
  stage: { width: '100%', aspectRatio: 16 / 9 },
  media: { width: '100%', height: '100%' },
  empty: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 16,
  },
  emptyLabel: { textAlign: 'center', fontSize: 14 },
  videoError: { textAlign: 'center', borderRadius: 8, padding: 8 },
  badge: {
    position: 'absolute',
    top: 14,
    left: 14,
    maxWidth: '65%',
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  badgeLabel: { fontSize: 12, fontWeight: '800' },
  actions: { position: 'absolute', top: 10, right: 10, gap: 8 },
  control: {
    width: controlSize,
    height: controlSize,
    borderRadius: controlSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pagination: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
});
