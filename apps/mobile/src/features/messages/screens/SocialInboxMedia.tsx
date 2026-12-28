import React, { useState } from 'react';
import { Alert, Image, Linking, StyleSheet, View } from 'react-native';
import Video from 'react-native-video';
import type { SocialInboxPost, SocialInboxProvider } from '@anticlock/contracts/social-inbox';
import { getApiToken } from '@/shared/api/client';
import { getApiBaseUrl } from '@/shared/api/config';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { socialPlatformName, socialPostLink } from '../socialInbox';

const mediaPath = /^\/v1\/social-inbox\/businesses\/[\da-f-]{36}\/posts\/[\da-f-]{36}\/media$/i;

function protectedSource(path?: string | null) {
  const token = getApiToken();
  if (!path || !token || !mediaPath.test(path)) return undefined;
  return {
    uri: getApiBaseUrl() + path,
    headers: { Authorization: `Bearer ${token}` },
  };
}

export function SocialPostMedia({
  media,
  platform,
  postUrl,
  active = false,
  onOpen,
}: {
  media?: SocialInboxPost['media'];
  platform: SocialInboxProvider;
  postUrl: string | null;
  active?: boolean;
  onOpen?: () => void;
}) {
  const theme = useTheme();
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const url = socialPostLink(platform, postUrl);
  const isVideo = media?.kind === 'video' || (!media && platform === 'youtube');
  const playable = isVideo && !onOpen && protectedSource(media?.playbackUrl);
  const preview = protectedSource(media?.thumbnailUrl ?? (media?.kind === 'image' ? media.playbackUrl : null));
  const open = onOpen ?? (playable && !failed ? () => setPlaying(true) : isVideo && url ? () => {
    void Linking.openURL(url).catch(() => Alert.alert('Could not open this video'));
  } : undefined);

  if (!media && !isVideo) return null;

  return (
    <View style={[styles.frame, { backgroundColor: theme.colors.surfaceSecondary }]}>
      {playing && playable && !failed ? (
        <Video
          source={playable}
          style={styles.fill}
          resizeMode="contain"
          controls
          paused={!active}
          onError={() => setFailed(true)}
        />
      ) : (
        <>
          {preview && <Image source={preview} style={styles.fill} resizeMode={onOpen ? 'cover' : 'contain'} />}
          {open && (isVideo || !preview) ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={onOpen ? (isVideo ? 'Open video and platform activity' : 'Open post and platform activity') : playable && !failed ? 'Play video' : 'Watch on ' + socialPlatformName[platform]}
              onPress={open}
              style={styles.overlay}
            >
              <View style={[styles.symbol, { backgroundColor: theme.colors.surface }]}>
                <AppIcon name={isVideo ? 'play' : 'image'} size={24} color={theme.colors.primary} />
              </View>
            </PressableScale>
          ) : !preview ? <AppIcon name={isVideo ? 'play' : 'image'} size={24} color={theme.colors.textSecondary} /> : null}
        </>
      )}
    </View>
  );
}

export function SocialPostLink({ provider, url }: { provider: SocialInboxProvider; url: string | null }) {
  const link = socialPostLink(provider, url);
  if (!link) return null;
  return (
    <Button
      title={'Open on ' + socialPlatformName[provider]}
      icon="globe"
      variant="ghost"
      style={styles.original}
      onPress={() => void Linking.openURL(link).catch(() => Alert.alert('Could not open this post'))}
    />
  );
}

const styles = StyleSheet.create({
  frame: { aspectRatio: 16 / 9, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  fill: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
  overlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' },
  symbol: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  original: { alignSelf: 'flex-start', paddingHorizontal: 8, minHeight: 44 },
});
