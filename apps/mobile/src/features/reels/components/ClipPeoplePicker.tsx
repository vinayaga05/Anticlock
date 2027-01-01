import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';
import { useProfileConnections, type ProfileRef } from '@/shared/api/profileFollows';
import { useProfileSearch, type ProfileSearchItem } from '@/shared/api/profileSearch';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';

const EMPTY_VIEWER: ProfileRef = { id: '', type: 'personal' };
const TAG_LIMIT = 20;
const SUGGESTION_LIMIT = 6;

type Props = {
  viewer: ProfileRef | null;
  selectedIds: string[];
  taggedNames: Record<string, string>;
  onTag(person: Pick<ProfileSearchItem, 'id' | 'displayName'>): void;
};

function distinctPeople(profiles: ProfileSearchItem[], viewer: ProfileRef | null) {
  const people = new Map<string, ProfileSearchItem>();
  for (const profile of profiles) {
    if (profile.type === 'personal' && profile.id !== viewer?.id && !people.has(profile.id)) {
      people.set(profile.id, profile);
    }
  }
  return [...people.values()];
}

export function ClipPeoplePicker({ viewer, selectedIds, taggedNames, onTag }: Props) {
  const { colors, mode } = useTheme();
  const accent = mode === 'dark' ? '#ddd0ff' : '#5536a6';
  const accentSurface = mode === 'dark' ? '#34284e' : '#eee7ff';
  const [query, setQuery] = useState('');
  const searching = Boolean(query.trim().replace(/^@+/, ''));
  const search = useProfileSearch(query, viewer, {
    enabled: Boolean(viewer && searching),
    profileType: 'personal',
  });
  const following = useProfileConnections(viewer ?? EMPTY_VIEWER, viewer, 'following');
  const followers = useProfileConnections(viewer ?? EMPTY_VIEWER, viewer, 'followers');
  const incoming = followers.data?.pages.flatMap(page => page.items) ?? [];
  const outgoing = following.data?.pages.flatMap(page => page.items) ?? [];
  // A follower with an accepted outgoing follow is mutual, even if that
  // account isn't on the first page of Following.
  const connections = distinctPeople([
    ...incoming.filter(row => row.relationship.isFollowing).map(row => row.profile),
    ...outgoing.map(row => row.profile),
    ...incoming.map(row => row.profile),
  ], viewer);
  const results = distinctPeople(search.data?.items ?? [], viewer);
  const rows = searching ? results : connections.slice(0, SUGGESTION_LIMIT);
  const known = new Map([...connections, ...results].map(profile => [profile.id, profile]));
  const atLimit = selectedIds.length >= TAG_LIMIT;
  const loading = searching ? search.isLoading : following.isLoading || followers.isLoading;
  const failed = searching ? search.isError : following.isError || followers.isError;
  const retry = () => {
    if (searching) {
      void search.refetch();
    } else {
      if (following.isError) void following.refetch();
      if (followers.isError) void followers.refetch();
    }
  };

  return (
    <View style={styles.body}>
      <View style={[styles.search, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
        <AppIcon name="search" color={colors.textSecondary} size={19} />
        <TextInput
          accessibilityLabel="Search people"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={80}
          placeholder="Search name or @username"
          placeholderTextColor={colors.textSecondary}
          returnKeyType="search"
          submitBehavior="submit"
          value={query}
          onChangeText={setQuery}
          style={[styles.input, { color: colors.textPrimary }, !query && styles.inputTrailingSpace]}
        />
        {query ? (
          <PressableScale
            accessibilityLabel="Clear people search"
            onPress={() => setQuery('')}
            style={styles.clear}
          >
            <AppIcon name="close" size={16} color={colors.textSecondary} />
          </PressableScale>
        ) : null}
      </View>

      {selectedIds.length ? (
        <View style={styles.chips}>
          {selectedIds.map((id, index) => {
            const profile = known.get(id);
            const name = taggedNames[id] || profile?.displayName || `Tag ${index + 1}`;
            return (
              <PressableScale
                key={id}
                accessibilityLabel={`Remove ${name}`}
                onPress={() => onTag({ id, displayName: name })}
                style={[styles.chip, { backgroundColor: accentSurface }]}
              >
                <ProfileAvatar name={name} uri={profile?.avatarUrl} size={23} plain />
                <Text numberOfLines={1} style={[styles.chipText, { color: accent }]}>{name}</Text>
                <AppIcon name="close" size={13} color={accent} />
              </PressableScale>
            );
          })}
        </View>
      ) : null}

      <Text accessibilityRole="header" style={[styles.heading, { color: colors.textSecondary }]}>
        {searching ? 'Search results' : 'People you know'}
      </Text>

      {rows.length ? (
        <View style={searching ? styles.results : styles.cards}>
          {rows.map(profile => {
            const selected = selectedIds.includes(profile.id);
            const disabled = atLimit && !selected;
            return (
              <PressableScale
                key={profile.id}
                accessibilityLabel={profile.displayName}
                accessibilityState={{ selected, disabled }}
                disabled={disabled}
                onPress={() => onTag(profile)}
                style={[
                  searching ? styles.result : styles.card,
                  { borderColor: selected ? accent : colors.border,
                    backgroundColor: selected ? accentSurface : colors.surface },
                  disabled && styles.dimmed,
                ]}
              >
                <ProfileAvatar
                  name={profile.displayName}
                  uri={profile.avatarUrl}
                  size={searching ? 38 : 44}
                  plain
                />
                <View style={searching ? styles.resultName : styles.cardName}>
                  <Text
                    numberOfLines={searching ? 1 : 2}
                    style={[styles.name, { color: colors.textPrimary }, !searching && styles.centered]}
                  >
                    {profile.displayName}
                  </Text>
                  {searching && profile.handle ? (
                    <Text numberOfLines={1} style={[styles.small, { color: colors.textSecondary }]}>
                      @{profile.handle}
                    </Text>
                  ) : null}
                </View>
                <View style={[
                  styles.selection,
                  !searching && styles.cardSelection,
                  { backgroundColor: selected ? accent : accentSurface },
                ]}>
                  <AppIcon
                    name={selected ? 'check' : 'plus'}
                    size={13}
                    color={selected ? (mode === 'dark' ? '#34284e' : '#fff') : accent}
                  />
                </View>
              </PressableScale>
            );
          })}
        </View>
      ) : loading ? (
        <ActivityIndicator accessibilityLabel="Loading people" color={accent} style={styles.loading} />
      ) : failed ? (
        <PressableScale onPress={retry} accessibilityLabel="Retry loading people" style={styles.retry}>
          <AppIcon name="refresh" color={accent} size={15} />
          <Text style={[styles.name, { color: accent }]}>Retry loading people</Text>
        </PressableScale>
      ) : (
        <Text style={[styles.small, { color: colors.textSecondary }]}>
          {searching ? 'No people found.' : 'Search by name to tag someone on Knock.'}
        </Text>
      )}
      {atLimit ? (
        <Text accessibilityLiveRegion="polite" style={[styles.small, { color: colors.textSecondary }]}>
          You’ve tagged {TAG_LIMIT} people.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 12 },
  search: {
    minHeight: 48, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: 13, flexDirection: 'row', alignItems: 'center', gap: 8,
  },
  input: { flex: 1, fontSize: 15, minHeight: 48, paddingVertical: 8 },
  inputTrailingSpace: { paddingRight: 12 },
  clear: { alignItems: 'center', justifyContent: 'center', height: 44, width: 44 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minHeight: 44, maxWidth: '100%', borderRadius: 23, paddingHorizontal: 9,
    flexDirection: 'row', alignItems: 'center', gap: 6,
  },
  chipText: { flexShrink: 1, fontSize: 13, fontWeight: '600' },
  heading: { fontSize: 13, fontWeight: '700' },
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: {
    width: '31%', minHeight: 96, borderWidth: 1, borderRadius: 18,
    paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center', gap: 5,
  },
  cardName: { width: '100%' },
  dimmed: { opacity: 0.55 },
  centered: { textAlign: 'center' },
  results: { gap: 6 },
  result: {
    minHeight: 56, borderWidth: 1, borderRadius: 15, paddingHorizontal: 9,
    paddingVertical: 7, flexDirection: 'row', alignItems: 'center', gap: 9,
  },
  resultName: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 13, fontWeight: '700' },
  small: { fontSize: 13, lineHeight: 18 },
  selection: { width: 23, height: 23, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  cardSelection: { position: 'absolute', top: 7, right: 7 },
  loading: { minHeight: 32 },
  retry: { minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6 },
});
