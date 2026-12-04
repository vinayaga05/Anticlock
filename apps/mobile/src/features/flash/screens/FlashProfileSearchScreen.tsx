import React, { useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { FilterPills } from '@/shared/components/FilterPills';
import { PressableScale } from '@/shared/components/PressableScale';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import type { RootStackParamList } from '@/shared/navigation/types';
import { useProfileSearch } from '@/shared/api/profileSearch';
import { FollowSuggestionsSection } from '@/features/profile/components/FollowSuggestionsSection';

const searchFilters = [
  { id: 'all', label: 'All' },
  { id: 'personal', label: 'Users' },
  { id: 'business', label: 'Service providers' },
] as const;

export function FlashProfileSearchScreen() {
  const theme = useTheme();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { active } = useActiveProfile();
  const [query, setQuery] = useState('');
  const [filter, setFilter] =
    useState<(typeof searchFilters)[number]['id']>('all');
  const [showFilters, setShowFilters] = useState(true);
  const results = useProfileSearch(
    query,
    active ? { id: active.id, type: identityProfileType(active) } : null,
    filter === 'all' ? true : { profileType: filter },
  );
  const searching =
    Boolean(query.trim().replace(/^@+/, '')) || filter !== 'all';
  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: theme.colors.background }]}
    >
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.searchBar}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Back to Flash"
            style={[
              styles.back,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.borderSoft,
              },
            ]}
            onPress={() => {
              Keyboard.dismiss();
              navigation.goBack();
            }}
          >
            <AppIcon name="back" size={23} color={theme.colors.textPrimary} />
          </PressableScale>
          <View
            style={[
              styles.field,
              {
                backgroundColor: theme.colors.surfaceMuted,
              },
            ]}
          >
            <AppIcon
              name="search"
              size={20}
              color={theme.colors.textSecondary}
            />
            <TextInput
              accessibilityLabel="Search users or service providers"
              placeholder="Search users or providers"
              value={query}
              onChangeText={setQuery}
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
                accessibilityRole="button"
                style={styles.clear}
                onPress={() => setQuery('')}
              >
                <AppIcon
                  name="close"
                  size={18}
                  color={theme.colors.textSecondary}
                />
              </PressableScale>
            ) : null}
          </View>

          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Search filters"
            accessibilityState={{ expanded: showFilters }}
            style={[
              styles.filtersButton,
              {
                backgroundColor:
                  showFilters || filter !== 'all'
                    ? theme.colors.primarySoft
                    : theme.colors.surface,
              },
            ]}
            onPress={() => setShowFilters(previous => !previous)}
          >
            <AppIcon name="filter" size={22} color={theme.colors.primary} />
          </PressableScale>
        </View>
        {showFilters ? (
          <View style={styles.filters}>
            <FilterPills
              pills={[...searchFilters]}
              activeId={filter}
              onChange={id => {
                const selected = searchFilters.find(item => item.id === id);
                if (selected) setFilter(selected.id);
              }}
            />
          </View>
        ) : null}
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.list}
        >
          {searching ? (
            <View accessibilityLiveRegion="polite" style={styles.results}>
              {results.isLoading ? (
                <View style={styles.status}>
                  <ActivityIndicator color={theme.colors.primary} />
                  <Text style={{ color: theme.colors.textSecondary }}>
                    Searching profiles…
                  </Text>
                </View>
              ) : results.error ? (
                <View style={styles.status}>
                  <Text style={{ color: theme.colors.textSecondary }}>
                    Couldn’t search profiles.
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
                      profile.handle
                        ? `, @${profile.handle.replace(/^@/, '')}`
                        : ''
                    }`}
                    onPress={() => {
                      Keyboard.dismiss();
                      navigateToProfile(navigation, profile);
                    }}
                    accessibilityRole="button"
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
                      <View style={styles.titleLine}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.name,
                            { color: theme.colors.textPrimary },
                          ]}
                        >
                          {profile.displayName}
                        </Text>
                        {profile.verified ? (
                          <AppIcon
                            name="badge-check"
                            size={16}
                            color={theme.colors.primary}
                          />
                        ) : null}
                      </View>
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
                      {profile.type === 'business' && filter === 'all' ? (
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.handle,
                            { color: theme.colors.textSecondary },
                          ]}
                        >
                          Service provider
                        </Text>
                      ) : null}
                    </View>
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
                  {filter === 'business'
                    ? 'No service providers found.'
                    : filter === 'personal'
                    ? 'No users found.'
                    : 'No profiles found.'}
                </Text>
              )}
            </View>
          ) : (
            <FollowSuggestionsSection
              surface="search"
              onOpenProfile={Keyboard.dismiss}
            />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
  },
  filters: { paddingHorizontal: 14, paddingTop: 2, paddingBottom: 10 },
  list: { paddingHorizontal: 14, paddingTop: 6, paddingBottom: 18 },
  field: {
    flex: 1,
    minHeight: 48,
    borderRadius: 28,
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
  back: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filtersButton: {
    width: 44,
    height: 44,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  results: { paddingBottom: 8 },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    paddingHorizontal: 4,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  names: { flex: 1, minWidth: 0, gap: 3 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  name: { flexShrink: 1, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  handle: { fontSize: 12, lineHeight: 18 },
  status: { padding: 16, gap: 10, flexDirection: 'row', alignItems: 'center' },
});
