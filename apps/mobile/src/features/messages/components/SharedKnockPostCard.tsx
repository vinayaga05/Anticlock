import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import type { GroupProfileRef } from '@anticlock/contracts';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { palette } from '@/shared/theme/colors';
import { knockItemLabel } from '../chatRichModel';
import {
  isSharedPostUnavailable,
  useSharedKnockPost,
} from '../useSharedKnockPost';

export function SharedKnockPostCard({
  kind,
  id,
  viewer,
}: {
  kind: 'clip' | 'flash';
  id: string;
  viewer: GroupProfileRef;
}) {
  const theme = useTheme();
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const query = useSharedKnockPost(kind, id, viewer, 'preview');
  const opening = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const label = knockItemLabel[kind];
  const icon = kind === 'clip' ? 'clapperboard' : 'zap';
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;
  const post = query.isError ? undefined : query.data;
  const isUnavailable = isSharedPostUnavailable(query.error);
  const frame = [
    styles.card,
    {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderStrong,
      borderRadius: theme.radius.lg,
    },
  ];
  useEffect(
    () => () => {
      opening.current = false;
    },
    [],
  );

  if (!post) {
    const status =
      query.isFetching || !query.isError
        ? `Loading ${label.toLowerCase()}…`
        : isUnavailable
        ? 'Content unavailable'
        : 'Could not load preview';
    const content = (
      <View style={styles.details}>
        <View style={styles.authorRow}>
          <View
            style={[
              styles.statusIcon,
              { backgroundColor: theme.colors.primarySoft },
            ]}
          >
            <AppIcon name={icon} size={18} color={accent} />
          </View>
          <Text
            style={[
              theme.typography.bodySmall,
              styles.grow,
              { color: theme.colors.textPrimary },
            ]}
          >
            {status}
          </Text>
        </View>
      </View>
    );
    return query.isError && !query.isFetching && !isUnavailable ? (
      <PressableScale
        accessibilityLabel="Could not load preview. Retry"
        style={frame}
        onPress={() => query.refetch()}
      >
        {content}
      </PressableScale>
    ) : (
      <View style={frame} accessibilityLiveRegion="polite">
        {content}
      </View>
    );
  }

  const author = post.publisher?.displayName || post.author.name;
  const avatar = post.publisher
    ? post.publisher.avatarUrl
    : post.author.avatarUrl;
  const media = post.media?.find(
    item => item.kind === 'image' || item.kind === 'video',
  );
  const thumbnails = [
    post.posterUrl,
    media?.posterUrl,
    media?.kind === 'image' ? media.url : null,
  ];
  const thumbnail = thumbnails.find((uri): uri is string =>
    Boolean(uri && !failedImages.includes(uri)),
  );
  const isVideo =
    kind === 'clip' || post.mediaType === 'video' || media?.kind === 'video';
  const hasCover = isVideo || thumbnails.some(Boolean);
  const caption = post.caption?.trim();
  const duration = isVideo ? videoDuration(media?.durationMs) : null;
  const action = isVideo ? `Watch ${label}` : `View ${label}`;
  const open = async () => {
    if (opening.current) return;
    opening.current = true;
    setBusy(true);
    try {
      // Always verify the original again, regardless of how recently the card loaded.
      const latest = await query.refetch({ cancelRefetch: false });
      if (!opening.current || !latest.isSuccess || !navigation.isFocused())
        return;
      if (kind === 'clip')
        navigation.navigate('SharedClip', { clipId: id, viewer });
      else navigation.navigate('SharedFlashPost', { postId: id, viewer });
    } finally {
      if (opening.current) {
        opening.current = false;
        setBusy(false);
      }
    }
  };

  return (
    <PressableScale
      accessibilityLabel={`${action}${author ? ` by ${author}` : ''}${
        caption ? `. ${caption.slice(0, 140)}` : ''
      }`}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={open}
      style={frame}
    >
      {hasCover ? (
        <View
          style={[
            styles.cover,
            { aspectRatio: kind === 'clip' ? 7 / 8 : 4 / 3 },
          ]}
        >
          {thumbnail ? (
            <Image
              key={thumbnail}
              source={{ uri: thumbnail }}
              resizeMode="cover"
              accessible={false}
              accessibilityIgnoresInvertColors
              onError={() =>
                setFailedImages(current => [...current, thumbnail])
              }
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
              <Defs>
                <LinearGradient id="cover" x1="0" y1="0" x2="100%" y2="100%">
                  <Stop offset="0" stopColor={palette.navy} />
                  <Stop offset="1" stopColor={palette.cobalt} />
                </LinearGradient>
              </Defs>
              <Rect width="100%" height="100%" fill="url(#cover)" />
            </Svg>
          )}
          {isVideo || !thumbnail ? (
            <View style={styles.play}>
              {busy && isVideo ? (
                <ActivityIndicator size="small" color={palette.white} />
              ) : (
                <AppIcon
                  name={isVideo ? 'play' : 'image'}
                  size={23}
                  color={palette.white}
                  fill={isVideo ? palette.white : undefined}
                />
              )}
            </View>
          ) : null}
          {duration ? (
            <View style={styles.coverBadge}>
              <Text style={[theme.typography.caption, styles.coverLabel]}>
                {duration}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={styles.details}>
        <View style={styles.authorRow}>
          <ProfileAvatar
            name={author}
            uri={avatar}
            size={30}
            plain
            business={
              post.publisher
                ? post.publisher.type === 'business'
                : post.author.type === 'provider'
            }
          />
          <View style={styles.grow}>
            <Text
              numberOfLines={1}
              style={[
                theme.typography.bodyBold,
                { color: theme.colors.textPrimary },
              ]}
            >
              {author}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              {label}
            </Text>
          </View>
        </View>
        {caption ? (
          <Text
            numberOfLines={2}
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            {caption}
          </Text>
        ) : null}
      </View>
      <View
        style={[styles.action, { borderTopColor: theme.colors.borderSoft }]}
      >
        <Text
          style={[
            theme.typography.bodyBold,
            styles.actionLabel,
            { color: accent },
          ]}
          numberOfLines={1}
        >
          {action}
        </Text>
        {busy && !isVideo ? (
          <ActivityIndicator size="small" color={accent} />
        ) : (
          <AppIcon name="chevron-right" size={17} color={accent} />
        )}
      </View>
    </PressableScale>
  );
}

function videoDuration(durationMs?: number | null) {
  if (!durationMs || !Number.isFinite(durationMs) || durationMs <= 0)
    return null;
  const seconds = Math.max(1, Math.floor(durationMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  card: {
    width: 256,
    maxWidth: '100%',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  details: { padding: 11, gap: 6 },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  grow: { flex: 1, minWidth: 0 },
  cover: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.navy,
  },
  coverBadge: {
    position: 'absolute',
    bottom: 9,
    end: 9,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
    backgroundColor: 'rgba(11, 11, 15, 0.78)',
  },
  coverLabel: {
    color: palette.white,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  play: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.46)',
    backgroundColor: 'rgba(11, 11, 15, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusIcon: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 38,
    gap: 5,
    paddingHorizontal: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  actionLabel: { flexShrink: 1 },
});
