import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import { useProfileSearch } from '@/shared/api/profileSearch';
import { FollowSuggestionsSection } from '@/features/profile/components/FollowSuggestionsSection';

export function FlashProfileSearch({
  onActiveChange,
}: {
  onActiveChange: (active: boolean) => void;
}) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const { active } = useActiveProfile();
  const input = useRef<TextInput>(null);
  const [query, setQuery] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const results = useProfileSearch(
    query,
    active ? { id: active.id, type: identityProfileType(active) } : null,
  );
  const searching = Boolean(query.trim());
  const activeSearch = browsing || searching;
  useEffect(() => {
    onActiveChange(activeSearch);
  }, [activeSearch, onActiveChange]);
  useEffect(() => () => onActiveChange(false), [onActiveChange]);
  useEffect(() => {
    const hide = Keyboard.addListener('keyboardDidHide', () =>
      setBrowsing(false),
    );
    const show = Keyboard.addListener('keyboardDidShow', () => {
      if (input.current?.isFocused()) setBrowsing(true);
    });
    return () => {
      hide.remove();
      show.remove();
    };
  }, []);
  const closeSearch = () => {
    Keyboard.dismiss();
    setQuery('');
    setBrowsing(false);
  };
  return (
    <View style={styles.container}>
      <View style={styles.searchBar}>
        <View
          style={[
            styles.field,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.borderSoft,
            },
          ]}
        >
          <AppIcon name="search" size={20} color={theme.colors.textSecondary} />
          <TextInput
            ref={input}
            accessibilityLabel="Search people"
            placeholder="Search people"
            value={query}
            onChangeText={setQuery}
            onFocus={() => setBrowsing(true)}
            onBlur={() => setBrowsing(false)}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={80}
            returnKeyType="search"
            placeholderTextColor={theme.colors.textTertiary}
            style={[styles.input, { color: theme.colors.textPrimary }]}
          />
          {query ? (
            <PressableScale
              accessibilityLabel="Clear people search"
              style={styles.clear}
              onPress={() => {
                setQuery('');
                setBrowsing(true);
              }}
            >
              <AppIcon
                name="close"
                size={18}
                color={theme.colors.textSecondary}
              />
            </PressableScale>
          ) : null}
        </View>
        {activeSearch ? (
          <PressableScale
            accessibilityLabel="Cancel people search"
            style={styles.cancel}
            onPress={closeSearch}
          >
            <Text
              style={[theme.typography.label, { color: theme.colors.primary }]}
            >
              Cancel
            </Text>
          </PressableScale>
        ) : null}
      </View>
      {searching ? (
        <View
          accessibilityLiveRegion="polite"
          style={[
            styles.results,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.borderSoft,
            },
          ]}
        >
          {results.isLoading ? (
            <View style={styles.status}>
              <ActivityIndicator color={theme.colors.primary} />
              <Text style={{ color: theme.colors.textSecondary }}>
                Searching people…
              </Text>
            </View>
          ) : results.error ? (
            <View style={styles.status}>
              <Text style={{ color: theme.colors.textSecondary }}>
                Couldn’t search people.
              </Text>
              <PressableScale
                accessibilityLabel="Retry people search"
                onPress={() => void results.refetch()}
              >
                <Text style={{ color: theme.colors.primary }}>Retry</Text>
              </PressableScale>
            </View>
          ) : results.data?.items.length ? (
            results.data.items.map(profile => (
              <PressableScale
                key={`${profile.type}:${profile.id}`}
                accessibilityLabel={`Open ${profile.displayName}${
                  profile.handle ? `, @${profile.handle.replace(/^@/, '')}` : ''
                }`}
                onPress={() => {
                  closeSearch();
                  navigateToProfile(navigation, profile);
                }}
                style={[
                  styles.result,
                  { borderBottomColor: theme.colors.borderSoft },
                ]}
              >
                <ProfileAvatar
                  name={profile.displayName}
                  uri={profile.avatarUrl}
                  size={42}
                  business={profile.type === 'business'}
                />
                <View style={styles.names}>
                  <Text
                    numberOfLines={1}
                    style={[styles.name, { color: theme.colors.textPrimary }]}
                  >
                    {profile.displayName}
                  </Text>
                  {profile.handle ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.handle,
                        { color: theme.colors.textSecondary },
                      ]}
                    >
                      @{profile.handle.replace(/^@/, '')}
                    </Text>
                  ) : null}
                </View>
                {profile.verified ? (
                  <AppIcon
                    name="badge-check"
                    size={18}
                    color={theme.colors.primary}
                  />
                ) : null}
                <AppIcon
                  name="chevron-right"
                  size={16}
                  color={theme.colors.textTertiary}
                />
              </PressableScale>
            ))
          ) : (
            <Text
              style={[styles.status, { color: theme.colors.textSecondary }]}
            >
              No people found.
            </Text>
          )}
        </View>
      ) : browsing ? (
        <FollowSuggestionsSection
          surface="search"
          onOpenProfile={closeSearch}
        />
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  container: { gap: 8 },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  field: {
    flex: 1,
    minHeight: 48,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 10,
  },
  input: { flex: 1, minWidth: 0, fontSize: 15, paddingVertical: 12 },
  clear: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: -12,
  },
  cancel: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  results: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  names: { flex: 1, minWidth: 0, gap: 3 },
  name: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  handle: { fontSize: 12, lineHeight: 18 },
  status: { padding: 16, gap: 10, flexDirection: 'row', alignItems: 'center' },
});
