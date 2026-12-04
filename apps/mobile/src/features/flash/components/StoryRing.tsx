import React, { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { PressableScale } from '@/shared/components/PressableScale';
import { getStoryAuthorName } from '@/shared/data/flash/storyStore';
import type { StoryTrayEntry } from '@/shared/data/flash/storyTypes';
import { palette } from '@/shared/theme/colors';

import type { StoryTrayAnchor } from '@/shared/navigation/types';
import { measureStoryRing, registerStoryRing } from './storyTrayAnchors';

const RING = 64;
const RING_STROKE = 2;
const AVATAR = 58;
const ADD_BADGE = 20;

type Props = {
  entry: StoryTrayEntry;
  onPress: (anchor?: StoryTrayAnchor) => void;
  onAddPress?: () => void;
};

export function StoryRing({ entry, onPress, onAddPress }: Props) {
  const theme = useTheme();
  const ringRef = useRef<View>(null);
  useEffect(() => {
    const ring = ringRef.current;
    if (ring && entry.hasActiveStory)
      return registerStoryRing(entry.authorId, ring);
  }, [entry.authorId, entry.hasActiveStory]);
  const gradientId = `storyRing-${entry.authorId}`;
  const label = entry.isOwn ? 'Your story' : getStoryAuthorName(entry.author);
  const showGradient = entry.hasActiveStory && entry.hasUnread;
  const avatarUrl = entry.author.avatarUrl?.trim();
  const avatarIdentity = `${entry.author.profileType ?? 'personal'}:${
    entry.authorId
  }:${avatarUrl ?? ''}`;
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null);
  useEffect(() => setFailedAvatar(null), [avatarIdentity]);
  const showAvatar = Boolean(avatarUrl) && failedAvatar !== avatarIdentity;
  const initial = getStoryAuthorName(entry.author)
    .trim()
    .slice(0, 1)
    .toUpperCase();

  return (
    <View style={styles.item}>
      <PressableScale
        onPress={() =>
          measureStoryRing(
            entry.hasActiveStory ? ringRef.current : null,
            onPress,
          )
        }
        accessibilityLabel={entry.isOwn ? label : `${label} story`}
        style={styles.storyButton}
      >
        <View ref={ringRef} collapsable={false} style={styles.ringOuter}>
          {showGradient ? (
            <Svg
              width={RING}
              height={RING}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            >
              <Defs>
                <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
                  <Stop
                    offset="0"
                    stopColor={
                      theme.mode === 'dark' ? palette.indigo : palette.cobalt
                    }
                  />
                  <Stop offset="1" stopColor={palette.lavenderDeep} />
                </LinearGradient>
              </Defs>
              <Circle
                cx={RING / 2}
                cy={RING / 2}
                r={(RING - RING_STROKE) / 2}
                fill="none"
                stroke={`url(#${gradientId})`}
                strokeWidth={RING_STROKE}
              />
            </Svg>
          ) : entry.hasActiveStory ? (
            <View
              pointerEvents="none"
              style={[
                styles.mutedRing,
                { borderColor: theme.colors.borderStrong },
              ]}
            />
          ) : null}
          <View
            style={[
              styles.avatarWrap,
              !entry.hasActiveStory && styles.unframedAvatar,
              { backgroundColor: theme.colors.primarySoft },
            ]}
          >
            {showAvatar ? (
              <Image
                source={{ uri: avatarUrl }}
                style={styles.avatar}
                onError={() => setFailedAvatar(avatarIdentity)}
              />
            ) : (
              <View
                style={styles.avatarFallback}
                testID="story-avatar-fallback"
              >
                {initial ? (
                  <Text
                    style={[
                      styles.avatarInitial,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {initial}
                  </Text>
                ) : (
                  <AppIcon
                    name="user"
                    size={24}
                    color={theme.colors.textPrimary}
                  />
                )}
              </View>
            )}
          </View>
        </View>
        <Text
          style={[styles.label, { color: theme.colors.textPrimary }]}
          numberOfLines={2}
        >
          {label}
        </Text>
      </PressableScale>
      {entry.isOwn ? (
        <PressableScale
          onPress={onAddPress ?? (() => onPress())}
          accessibilityLabel="Add story"
          hitSlop={entry.hasActiveStory ? 6 : 14}
          style={[styles.addBadge, { backgroundColor: theme.colors.surface }]}
        >
          <View
            style={[styles.addFill, { backgroundColor: theme.colors.primary }]}
          >
            <GlassBackdrop variant="selected" radius={ADD_BADGE / 2} />
            <AppIcon
              name="plus"
              size={14}
              color={palette.white}
              strokeWidth={2.5}
            />
          </View>
        </PressableScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { width: RING + 2 },
  storyButton: {
    alignItems: 'center',
    gap: 4,
  },
  ringOuter: {
    width: RING,
    height: RING,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutedRing: {
    ...StyleSheet.absoluteFill,
    borderRadius: RING / 2,
    borderWidth: RING_STROKE,
  },
  avatarWrap: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    overflow: 'hidden',
  },
  unframedAvatar: {
    width: RING - RING_STROKE,
    height: RING - RING_STROKE,
    borderRadius: (RING - RING_STROKE) / 2,
  },
  avatarFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: { fontWeight: '700', fontSize: 24 },
  avatar: {
    width: '100%',
    height: '100%',
  },
  addBadge: {
    position: 'absolute',
    right: 2,
    top: RING - ADD_BADGE - 4,
    padding: 1.5,
    borderRadius: (ADD_BADGE + 3) / 2,
  },
  addFill: {
    width: ADD_BADGE,
    height: ADD_BADGE,
    borderRadius: ADD_BADGE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
});
