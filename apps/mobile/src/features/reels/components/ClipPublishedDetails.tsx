import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useContentProfileQuery } from '@/shared/api/storyHooks';
import type { PublisherProfileType } from '@/shared/publishing/publisherSelection';
import { useTheme } from '@/shared/hooks/useTheme';
import type { ReelItem } from '@/shared/types';
import { ClipComposerPanel } from './ClipComposerPanel';

type Viewer = { type: PublisherProfileType; id: string } | null | undefined;
type Details = NonNullable<ReelItem['contentMetadata']>;

function hashtags(details: Details) {
  return [...new Set((details.hashtags ?? []).map(tag => tag.trim().replace(/^#+/, '')).filter(Boolean))];
}

export function ClipMetadataPreview({ details, viewer, active, onOpen }: {
  details: Details;
  viewer: Viewer;
  active: boolean;
  onOpen(): void;
}) {
  const tags = hashtags(details);
  const ids = details.taggedUserIds ?? [];
  const place = details.location?.name.trim();
  const person = useContentProfileQuery('personal', active ? ids[0] : undefined, viewer, { refetchInterval: false }).data?.publisher;
  const personLabel = person?.handle ? `@${person.handle}` : person?.displayName;
  const items: { icon: IconName; text: string; description: string }[] = [];
  if (tags.length) items.push({
    icon: 'hash',
    text: tags.length > 1 ? `${tags[0]} +${tags.length - 1}` : tags[0],
    description: `${tags.length === 1 ? 'Hashtag' : 'Hashtags'} ${tags.map(tag => `#${tag}`).join(', ')}`,
  });
  if (ids.length) items.push({
    icon: 'users',
    text: personLabel ? `${personLabel}${ids.length > 1 ? ` +${ids.length - 1}` : ''}` : `${ids.length} tagged`,
    description: personLabel ? `Tagged ${personLabel}${ids.length > 1 ? ` and ${ids.length - 1} more` : ''}` : `${ids.length} tagged`,
  });
  if (place) items.push({ icon: 'map-pin', text: place, description: `Location ${place}` });
  if (!items.length) return null;
  return (
    <PressableScale
      onPress={onOpen}
      accessibilityLabel={`Clip details. ${items.map(item => item.description).join('. ')}`}
      style={styles.preview}>
      {items.map(item => (
        <View key={item.icon} style={styles.chip}>
          <AppIcon name={item.icon} size={13} color="#e2f2eb" />
          <Text style={styles.chipLabel} numberOfLines={1}>{item.text}</Text>
        </View>
      ))}
    </PressableScale>
  );
}

export function ClipPublishedDetails({ details, viewer, onClose, onProfile }: {
  details: Details;
  viewer: Viewer;
  onClose(): void;
  onProfile(id: string): void;
}) {
  const { colors } = useTheme();
  const tags = hashtags(details);
  const ids = [...new Set(details.taggedUserIds ?? [])];
  const place = details.location?.name.trim();
  return (
    <ClipComposerPanel title="Clip details" variant="extras" onClose={onClose}>
      {tags.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.heading, { color: colors.textSecondary }]}>Hashtags</Text>
          <View style={styles.tagList}>
            {tags.map(tag => <Text key={tag} style={[styles.tag, { color: colors.textPrimary, backgroundColor: colors.surfaceMuted }]}>#{tag}</Text>)}
          </View>
        </View>
      ) : null}
      {ids.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.heading, { color: colors.textSecondary }]}>Tagged people</Text>
          {ids.map(id => <TaggedProfile key={id} id={id} viewer={viewer} onProfile={onProfile} />)}
        </View>
      ) : null}
      {place ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.heading, { color: colors.textSecondary }]}>Location</Text>
          <View style={[styles.profile, { backgroundColor: colors.surfaceMuted }]}>
            <AppIcon name="map-pin" size={20} color={colors.textPrimary} />
            <Text style={[styles.detail, { color: colors.textPrimary }]}>{place}</Text>
          </View>
        </View>
      ) : null}
    </ClipComposerPanel>
  );
}

function TaggedProfile({ id, viewer, onProfile }: { id: string; viewer: Viewer; onProfile(id: string): void }) {
  const { colors } = useTheme();
  const query = useContentProfileQuery('personal', id, viewer, { refetchInterval: false });
  const profile = query.data?.publisher;
  if (query.isLoading) return <ActivityIndicator accessibilityLabel="Loading tagged profile" color={colors.textSecondary} />;
  if (!profile) return <Text style={{ color: colors.textSecondary }}>Profile unavailable</Text>;
  return (
    <PressableScale accessibilityLabel={`Open ${profile.displayName} profile`}
      onPress={() => onProfile(id)} style={[styles.profile, { backgroundColor: colors.surfaceMuted }]}>
      <ProfileAvatar plain size={34} name={profile.displayName} uri={profile.avatarUrl} />
      <View style={styles.detail}>
        <Text style={[styles.name, { color: colors.textPrimary }]}>{profile.displayName}</Text>
        {profile.handle ? <Text style={{ color: colors.textSecondary }}>@{profile.handle}</Text> : null}
      </View>
      <AppIcon name="chevron-right" size={16} color={colors.textSecondary} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  preview: { alignSelf: 'stretch', flexDirection: 'row', flexWrap: 'wrap', alignContent: 'center', alignItems: 'center', gap: 5, paddingVertical: 4, minHeight: 44 },
  chip: { minHeight: 28, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, borderRadius: 10, backgroundColor: '#101816c9' },
  chipLabel: { flexShrink: 1, color: '#fff', fontSize: 12, fontWeight: '600' },
  section: { gap: 7, paddingBottom: 7 },
  heading: { fontSize: 13, fontWeight: '700' },
  tagList: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  tag: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, fontWeight: '600' },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 9, padding: 10, minHeight: 48, borderRadius: 13 },
  detail: { flex: 1, minWidth: 0, fontSize: 15 },
  name: { fontSize: 15, fontWeight: '700' },
});
