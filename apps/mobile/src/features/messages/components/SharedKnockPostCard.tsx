import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import type { GroupProfileRef } from '@anticlock/contracts';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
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
  const [failedImage, setFailedImage] = useState<string>();
  const label = knockItemLabel[kind];
  const icon = kind === 'clip' ? 'clapperboard' : 'zap';
  const post = query.isError ? undefined : query.data;
  const isUnavailable = isSharedPostUnavailable(query.error);
  const frame = [
    styles.card,
    {
      backgroundColor: theme.colors.backgroundElevated,
      borderColor: theme.colors.borderSoft,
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
      <View style={styles.line}>
        <AppIcon name={icon} size={20} color={theme.colors.primary} />
        <Text
          style={[
            theme.typography.label,
            styles.grow,
            { color: theme.colors.textPrimary },
          ]}
        >
          {status}
        </Text>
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
  const avatar = post.publisher?.avatarUrl ?? post.author.avatarUrl;
  const media = post.media?.find(
    item => item.kind === 'image' || item.kind === 'video',
  );
  const thumbnail =
    post.posterUrl ||
    media?.posterUrl ||
    (media?.kind === 'image' ? media.url : null);
  const hasThumbnail = thumbnail && thumbnail !== failedImage;
  const caption = post.caption?.trim();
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
      accessibilityLabel={`Open ${label}${author ? ` by ${author}` : ''}${
        caption ? `. ${caption.slice(0, 140)}` : ''
      }`}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={open}
      style={frame}
    >
      <View style={styles.line}>
        <ProfileAvatar
          name={author}
          uri={avatar}
          size={28}
          plain
          business={
            post.publisher?.type === 'business' ||
            post.author.type === 'provider'
          }
        />
        <View style={styles.grow}>
          <Text
            numberOfLines={1}
            style={[
              theme.typography.label,
              { color: theme.colors.textPrimary },
            ]}
          >
            {author}
          </Text>
          <Text
            style={[
              theme.typography.caption,
              { color: theme.colors.textSecondary },
            ]}
          >
            {label}
          </Text>
        </View>
        <AppIcon name={icon} size={18} color={theme.colors.primary} />
      </View>
      {hasThumbnail || kind === 'clip' || media?.kind === 'video' ? (
        <View
          style={[
            styles.thumbnail,
            {
              aspectRatio: kind === 'clip' ? 4 / 5 : 4 / 3,
              backgroundColor: theme.colors.surfaceMuted,
            },
          ]}
        >
          {hasThumbnail ? (
            <Image
              source={{ uri: thumbnail }}
              resizeMode="cover"
              accessible={false}
              accessibilityIgnoresInvertColors
              onError={() => setFailedImage(thumbnail)}
              style={styles.image}
            />
          ) : null}
          {kind === 'clip' || media?.kind === 'video' ? (
            <View
              style={[
                styles.play,
                { backgroundColor: theme.colors.backgroundElevated },
              ]}
            >
              <AppIcon
                name="play"
                size={22}
                color={theme.colors.textPrimary}
                fill={theme.colors.textPrimary}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={styles.line}>
        <Text
          numberOfLines={3}
          style={[
            theme.typography.body,
            styles.grow,
            {
              color: caption
                ? theme.colors.textPrimary
                : theme.colors.textSecondary,
            },
          ]}
        >
          {caption || 'Open original'}
        </Text>
        {busy ? (
          <ActivityIndicator size="small" color={theme.colors.primary} />
        ) : (
          <AppIcon
            name="chevron-right"
            size={18}
            color={theme.colors.textSecondary}
          />
        )}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: {
    width: 212,
    maxWidth: '100%',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  line: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  grow: { flex: 1, minWidth: 0 },
  thumbnail: { width: '100%', alignItems: 'center', justifyContent: 'center' },
  image: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  play: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
