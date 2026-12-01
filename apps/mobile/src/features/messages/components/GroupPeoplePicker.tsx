import React, { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { GroupProfile } from '@anticlock/contracts';
import { useProfileSearch } from '@/shared/api/profileSearch';
import { useProfileConnections } from '@/shared/api/profileFollows';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { SearchBar } from '@/shared/components/SearchBar';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { profileKey, type GroupViewer } from '../groupChatClient';
import { GroupButton } from './GroupChatUI';

export function GroupPeoplePicker({
  viewer,
  selected,
  onChange,
  excluded,
  recent = [],
  limit,
  capacity,
  forCreation = false,
}: {
  viewer: GroupViewer;
  selected: GroupProfile[];
  onChange: (people: GroupProfile[]) => void;
  excluded?: readonly GroupViewer[];
  recent?: readonly GroupProfile[];
  limit: number;
  capacity: number;
  forCreation?: boolean;
}) {
  const theme = useTheme();
  const { identities } = useActiveProfile();
  const [search, setSearch] = useState('');
  const searching = Boolean(search.trim().replace(/^@+/, ''));
  const people = useProfileSearch(search, viewer, forCreation ? { purpose: 'group' } : true);
  const followers = useProfileConnections(viewer, forCreation ? null : viewer, 'followers');
  const eligibleRecent = useProfileSearch('', viewer, {
    purpose: 'group',
    profiles: [...recent],
    enabled: forCreation && !searching && recent.length > 0,
  });
  const unavailable = new Set([
    profileKey(viewer),
    ...identities.map(identity =>
      profileKey({ id: identity.id, type: identityProfileType(identity) }),
    ),
    ...(excluded ?? []).map(profileKey),
  ]);
  const suggestions = [
    ...recent,
    ...(followers.data?.pages.flatMap(page =>
      page.items.map(item => item.profile),
    ) ?? []),
  ];
  const seen = new Set(unavailable);
  const useDirectory = searching || forCreation;
  const directory = [
    ...(!searching ? eligibleRecent.data?.items ?? [] : []),
    ...(people.data?.items ?? []),
  ];
  const rows = (useDirectory ? directory : suggestions).filter(
    person => {
      const key = profileKey(person);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  );
  const selectedKeys = new Set(selected.map(profileKey));
  const atLimit = selected.length >= limit;
  const toggle = (profile: GroupProfile) => {
    if (selectedKeys.has(profileKey(profile)))
      onChange(
        selected.filter(member => profileKey(member) !== profileKey(profile)),
      );
    else if (!atLimit) onChange([...selected, profile]);
  };
  const loading = useDirectory ? people.isLoading || eligibleRecent.isLoading : followers.isLoading;
  const problem = useDirectory ? people.isError : followers.isError;
  return (
    <View style={styles.root}>
      <View style={styles.controls}>
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="Search name or @username"
          showVoiceControls={false}
        />
        <Text
          accessibilityLiveRegion="polite"
          style={[
            theme.typography.caption,
            { color: theme.colors.textSecondary },
          ]}
        >
          {selected.length} selected · {capacity} member limit
        </Text>
      </View>
      <FlatList
        data={rows}
        keyExtractor={profileKey}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
        onEndReached={() => {
          if (
            !useDirectory &&
            followers.hasNextPage &&
            !followers.isFetchingNextPage
          )
            void followers.fetchNextPage();
        }}
        ListHeaderComponent={
          <View style={styles.listHeader}>
            {selected.length > 0 ? (
              <View style={styles.chips}>
                {selected.map(person => (
                  <PressableScale
                    key={profileKey(person)}
                    onPress={() => toggle(person)}
                    accessibilityLabel={`Remove ${person.displayName}`}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: theme.colors.primarySoft,
                        borderRadius: theme.radius.pill,
                      },
                    ]}
                  >
                    <ProfileAvatar
                      name={person.displayName}
                      uri={person.avatarUrl}
                      size={24}
                      plain
                      business={person.type === 'business'}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        theme.typography.label,
                        styles.chipName,
                        { color: theme.colors.textPrimary },
                      ]}
                    >
                      {person.displayName}
                    </Text>
                    <AppIcon
                      name="x"
                      size={15}
                      color={theme.colors.textSecondary}
                    />
                  </PressableScale>
                ))}
              </View>
            ) : null}
            {!searching && rows.length > 0 ? (
              <Text
                accessibilityRole="header"
                style={[
                  theme.typography.label,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {forCreation ? 'People on Knock' : 'Followers and recent contacts'}
              </Text>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : (
            <View style={styles.empty}>
              <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
                {problem
                  ? 'Could not load people.'
                  : searching
                    ? 'No people found.'
                    : forCreation
                      ? 'No eligible people are available.'
                      : 'Search by name or @username to find people.'}
              </Text>
              {problem ? (
                <GroupButton title="Retry" onPress={() => void (useDirectory ? people.refetch() : followers.refetch())} />
              ) : null}
            </View>
          )
        }
        renderItem={({ item }) => {
          const checked = selectedKeys.has(profileKey(item));
          const disabled = atLimit && !checked;
          return (
            <PressableScale
              onPress={() => toggle(item)}
              disabled={disabled}
              accessibilityLabel={item.displayName}
              accessibilityState={{ selected: checked, disabled }}
              style={styles.person}
            >
              <ProfileAvatar
                name={item.displayName}
                uri={item.avatarUrl}
                size={42}
                plain
                business={item.type === 'business'}
              />
              <View style={styles.names}>
                <Text
                  numberOfLines={1}
                  style={[
                    theme.typography.label,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  {item.displayName}
                </Text>
                {item.handle ? (
                  <Text
                    numberOfLines={1}
                    style={[
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    @{item.handle}
                  </Text>
                ) : null}
              </View>
              <View
                style={[
                  styles.check,
                  {
                    borderColor: checked
                      ? theme.colors.primary
                      : theme.colors.border,
                    backgroundColor: checked
                      ? theme.colors.primary
                      : 'transparent',
                  },
                ]}
              >
                {checked ? (
                  <AppIcon name="check" size={16} color={palette.white} />
                ) : null}
              </View>
            </PressableScale>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  controls: { paddingHorizontal: 16, paddingTop: 16, gap: 8 },
  content: { paddingHorizontal: 16, paddingBottom: 16 },
  listHeader: { gap: 12, paddingVertical: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 48,
    maxWidth: '100%',
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  chipName: { flexShrink: 1 },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 10,
    minHeight: 54,
    gap: 12,
  },
  names: { flex: 1, minWidth: 0, gap: 2 },
  check: {
    width: 23,
    height: 23,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: { gap: 12, alignItems: 'flex-start', marginTop: 10 },
});
