import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import type { PublisherProfileType } from '@/shared/publishing/publisherSelection';
import { settingsColors } from './settingsColors';

export type ActiveProfileCardData = {
  id: string;
  name: string;
  avatarUrl: string | null;
  type: PublisherProfileType;
  verified: boolean;
  handle?: string | null;
};

export function ActiveProfileCard({
  profile,
  onSwitch,
  onView,
  onEdit,
}: {
  profile: ActiveProfileCardData;
  onSwitch: () => void;
  onView: () => void;
  onEdit?: () => void;
}) {
  const theme = useTheme();
  const colors = settingsColors(theme.mode === 'dark');
  const business = profile.type === 'business';
  const profileTypeLabel = business ? 'Business' : 'Personal';

  const action = (testID: string, label: string, icon: IconName, onPress: () => void) => (
    <PressableScale
      testID={testID}
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.action, { borderColor: colors.accent }]}>
      <AppIcon name={icon} size={22} color={colors.accent} strokeWidth={2} />
      <Text style={[styles.actionText, { color: colors.accent }]}>{label}</Text>
    </PressableScale>
  );

  return (
    <View testID="active-profile-card" style={[styles.card, { backgroundColor: colors.profile }]}>
      <View style={styles.topRow}>
        <View style={[styles.typePill, { backgroundColor: colors.pill }]}>
          <AppIcon name={business ? 'briefcase' : 'user'} size={13} color={colors.accent} strokeWidth={2.25} />
          <Text style={[styles.typeLabel, { color: colors.accent }]}>{profileTypeLabel}</Text>
        </View>
        <PressableScale
          testID="switch-active-profile"
          accessibilityLabel="Switch profile"
          onPress={onSwitch}
          hitSlop={5}
          style={[styles.switchPill, { borderColor: colors.accent }]}>
          <AppIcon name="switch" size={17} color={colors.accent} strokeWidth={2.3} />
          <Text style={[styles.switchLabel, { color: colors.accent }]}>Switch</Text>
        </PressableScale>
      </View>

      <View style={styles.identity}>
        <ProfileAvatar
          name={profile.name}
          uri={profile.avatarUrl}
          size={70}
          business={business}
          active
          showCheck
          ringColor="#FFFFFF"
          fallbackColor={colors.avatar}
          checkColor={colors.action}
          badgeBorderColor="#FFFFFF"
        />
        <View style={styles.copy}>
          <View style={styles.nameLine}>
            <Text testID="active-profile-name" numberOfLines={2} style={[styles.name, { color: theme.colors.textPrimary }]}>
              {profile.name}
            </Text>
            {profile.verified ? (
              <AppIcon name="verified" size={18} color={colors.accent} strokeWidth={2} />
            ) : null}
          </View>
          {profile.handle ? (
            <Text numberOfLines={1} style={[styles.handle, { color: theme.colors.textSecondary }]}>
              {`@${profile.handle}`}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.actions}>
        {action('row-view-profile', 'View profile', 'user', onView)}
        {onEdit ? action('row-edit-profile', 'Edit profile', 'edit', onEdit) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 19, padding: 13, gap: 10 },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  typePill: {
    flexDirection: 'row', alignItems: 'center', borderRadius: 999, gap: 5,
    paddingHorizontal: 10, paddingVertical: 5, flexShrink: 1,
  },
  typeLabel: { fontSize: 12, fontWeight: '700', flexShrink: 1 },
  switchPill: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 5, minHeight: 34, borderWidth: 1, borderRadius: 999,
    flexShrink: 1,
  },
  switchLabel: { fontSize: 14, fontWeight: '700', flexShrink: 1 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { fontSize: 24, fontWeight: '800', letterSpacing: -0.5, flexShrink: 1 },
  handle: { fontSize: 15, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 6 },
  action: {
    flexGrow: 1, flexBasis: 124, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', minHeight: 44, borderWidth: 1, borderRadius: 11,
    paddingHorizontal: 8, paddingVertical: 6, gap: 8,
  },
  actionText: { fontSize: 15, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
});
