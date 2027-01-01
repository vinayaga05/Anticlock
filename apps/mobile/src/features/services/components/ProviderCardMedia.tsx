import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { ShopGoogleDetails } from '@anticlock/contracts';
import { useIsFocused } from '@react-navigation/native';
import Video, { ViewType } from 'react-native-video';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';
import { useProviderImageResolver } from './useProviderImageResolver';
import { photoAttributionLink, type ProviderPhotoCredit } from './ProviderPhotoAttribution';

/** Silent list preview; the parent card owns the media tap action. */
export function ProviderCardMedia({
  directoryPhoto,
  onDirectoryPhotoError,
  detail = false,
  renderWithPhotoCredit,
  visible = true,
  placeholder,
  onImagePress,
  providerId,
  imageUrl,
  fallbackImageUrl,
  videoUrl: requestedVideo,
  active,
  name,
  onPreviewReady,
  onPreviewFailed,
}: {
  directoryPhoto?: ShopGoogleDetails['photo'];
  onDirectoryPhotoError?: () => void;
  detail?: boolean;
  renderWithPhotoCredit?: (media: React.ReactNode, photo?: ProviderPhotoCredit) => React.ReactNode;
  visible?: boolean;
  placeholder?: React.ReactNode;
  onImagePress?: (url: string) => void;
  providerId?: string;
  imageUrl: string;
  fallbackImageUrl?: string;
  videoUrl?: string;
  active: boolean;
  name: string;
  onPreviewReady?: () => void;
  onPreviewFailed?: (url: string) => void;
}) {
  const theme = useTheme();
  const focused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');

  const [readySession, setReadySession] = useState<number | null>(null);
  const {
    video: videoUrl,
    resolvedUrl,
    place: providerPlace,
    onVideoError,
    onImageError,
  } = useProviderImageResolver(
    providerId,
    imageUrl,
    fallbackImageUrl,
    requestedVideo,
    visible && focused && appActive,
  );
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const live = !resolvedUrl && directoryPhoto?.src.startsWith('https://') &&
    directoryPhoto.src !== failedPhoto ? directoryPhoto : null;
  const poster = resolvedUrl ?? live?.src;
  const place = providerPlace ?? live;
  const playing = Boolean(videoUrl && visible && active && focused && appActive);
  useEffect(() => {
    if (requestedVideo && !videoUrl) onPreviewFailed?.(requestedVideo);
  }, [requestedVideo, videoUrl, onPreviewFailed]);
  const sessionRef = useRef({ playing, videoUrl, version: 0 });
  if (
    sessionRef.current.playing !== playing ||
    sessionRef.current.videoUrl !== videoUrl
  ) {
    sessionRef.current = {
      playing,
      videoUrl,
      version: sessionRef.current.version + 1,
    };
  }
  const session = sessionRef.current.version;
  const ready = readySession === session;
  const isCurrentSession = useCallback(
    () => sessionRef.current.playing && sessionRef.current.version === session,
    [session],
  );
  const failPreview = useCallback(() => {
    if (!videoUrl || !isCurrentSession()) return;
    onVideoError();
  }, [videoUrl, isCurrentSession, onVideoError]);
  const source = useMemo(
    () => ({
      uri: videoUrl ?? '',
      bufferConfig: {
        minBufferMs: 500,
        maxBufferMs: 8000,
        bufferForPlaybackMs: 300,
        bufferForPlaybackAfterRebufferMs: 500,
        backBufferDurationMs: 0,
      },
    }),
    [videoUrl],
  );
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state =>
      setAppActive(state === 'active'),
    );
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!playing || ready) return;
    const timeout = setTimeout(failPreview, 10_000);
    return () => clearTimeout(timeout);
  }, [playing, ready, failPreview]);
  const showPoster = Boolean(poster && !(playing && ready));
  const attribution = !renderWithPhotoCredit && place && poster ? (
    <View style={detail ? styles.detailCredit : styles.cardCredit}>
      <Text
        style={[
          styles.creditText,
          !detail && { color: theme.colors.textSecondary },
        ]}
      >
        {photoAttributionLink('Google Maps', place.googleMapsUri)}
        {place.authorAttributions?.map((author, index) => (
          <Text key={index}>
            {' · '}
            {photoAttributionLink(author.displayName || 'Contributor', author.uri)}
          </Text>
        ))}
      </Text>
    </View>
  ) : null;
  const media = (
    <View
      pointerEvents="box-none"
      style={
        detail
          ? StyleSheet.absoluteFill
          : [providerThumbnailStyle, { backgroundColor: theme.colors.primarySoft }]
      }
    >
      {placeholder ?? (
        <View pointerEvents="none" style={styles.fallback}>
          <Text
            style={{
              color: theme.colors.primary,
              fontSize: 24,
              fontWeight: '700',
            }}
          >
            {name.charAt(0).toUpperCase()}
          </Text>
        </View>
      )}
      {playing ? (
        <Video
          key={videoUrl}
          pointerEvents="none"
          source={source}
          style={StyleSheet.absoluteFill}
          muted
          paused={false}
          repeat
          controls={false}
          disableFocus
          mixWithOthers="mix"
          hideShutterView
          shutterColor="transparent"
          playInBackground={false}
          playWhenInactive={false}
          resizeMode="cover"
          viewType={Platform.OS === 'android' ? ViewType.TEXTURE : undefined}
          onReadyForDisplay={() => {
            if (!isCurrentSession()) return;
            setReadySession(session);
            onPreviewReady?.();
          }}
          onError={failPreview}
        />
      ) : null}
      {showPoster ? (
        <Image
          key={poster}
          testID={detail ? 'provider-hero-image' : 'provider-card-image'}
          source={place ? { uri: poster, cache: 'reload' } : { uri: poster }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onError={live ? () => {
            setFailedPhoto(live.src);
            onDirectoryPhotoError?.();
          } : onImageError}
        />
      ) : null}
      {poster && !place && !playing && onImagePress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            poster === imageUrl ? 'Open business cover' : 'Open business logo'
          }
          style={StyleSheet.absoluteFill}
          onPress={() => onImagePress(poster)}
        />
      ) : null}
      {detail ? attribution : null}
      {videoUrl && !detail ? (
        <View style={styles.badge}>
          <AppIcon name="video" size={12} color="#fff" />
        </View>
      ) : null}
    </View>
  );
  if (renderWithPhotoCredit) {
    return <>{renderWithPhotoCredit(media, showPoster ? place ?? undefined : undefined)}</>;
  }
  return !detail && attribution ? (
    <View>
      {media}
      {attribution}
    </View>
  ) : (
    media
  );
}

const styles = StyleSheet.create({
  cardCredit: { width: 88, marginTop: 5 },
  detailCredit: {
    position: 'absolute',
    padding: 4,
    backgroundColor: '#111D',
    left: 12,
    right: 12,
    bottom: '40%',
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  creditText: { color: '#fff', fontSize: 11 },
  media: { width: 88, height: 112, borderRadius: 18, overflow: 'hidden' },
  fallback: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    bottom: 5,
    left: 5,
    padding: 4,
    borderRadius: 8,
    backgroundColor: '#0008',
  },
});

export const providerThumbnailStyle = styles.media;
