import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Video from 'react-native-video';
import type { ExploreMedia } from '@anticlock/contracts';
import { useTheme } from '@/shared/hooks/useTheme';

export function EventDetailMedia({ media, paused = false }: {
  media?: ExploreMedia;
  paused?: boolean;
}) {
  const theme = useTheme();
  if (!media?.url) return null;

  const source = { uri: media.url };
  return (
    <View style={[styles.frame, { backgroundColor: theme.colors.surfaceMuted }]}>
      {media.kind === 'video' ? (
        <Video source={source} style={styles.media} controls repeat paused={paused} resizeMode="contain" />
      ) : (
        <Image source={source} style={styles.media} resizeMode="contain" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    aspectRatio: 4 / 3,
    maxHeight: 360,
    borderRadius: 16,
    overflow: 'hidden',
  },
  media: { width: '100%', height: '100%' },
});
