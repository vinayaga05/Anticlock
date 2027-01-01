import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AppIcon } from '@/shared/components/AppIcon';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';
import { PressableScale } from '@/shared/components/PressableScale';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { useJobActivity } from '../jobsActivity';

export function JobApplicationsScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { logout } = useAuth();
  const { enabled, entries, update } = useJobActivity();
  const { colors, typography } = useTheme();

  return (
    <ScreenContainer
      scrollable
      tabAware={false}
      edges={['left', 'right', 'bottom']}
    >
      {!enabled ? (
        <DirectoryFeedback
          kind="empty"
          title="Sign in to track applications"
          description="Save roles and keep a private application history on this device."
          actionLabel="Sign in"
          onAction={logout}
        />
      ) : entries.length === 0 ? (
        <DirectoryFeedback
          kind="empty"
          title="No job activity yet"
          description="Roles you save or open to apply will appear here."
          actionLabel="Search jobs"
          onAction={() =>
            navigation.popTo(
              'ServiceCategory',
              {
                treeId: 'home_services',
                categoryId: 'home.jobs',
                showRecruitmentDirectory: false,
              },
              { merge: true },
            )
          }
        />
      ) : (
        <View style={styles.list}>
          <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
            Job activity is stored on this device.
          </Text>
          {entries.map(({ job, openedAt, appliedAt }) => (
            <View
              key={job.url}
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={`${job.title}, ${job.company}`}
                style={styles.row}
                onPress={() => navigation.navigate('JobDetails', { job })}
              >
                <View style={styles.copy}>
                  <Text
                    style={[typography.bodyBold, { color: colors.textPrimary }]}
                  >
                    {job.title}
                  </Text>
                  <Text
                    style={[
                      typography.bodySmall,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {job.company}
                  </Text>
                </View>
                <AppIcon
                  name="chevron-right"
                  size={18}
                  color={colors.textSecondary}
                />
              </PressableScale>
              <View style={styles.statusRow}>
                <Text
                  style={[
                    typography.caption,
                    styles.status,
                    {
                      backgroundColor: colors.surfaceSecondary,
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  {appliedAt
                    ? 'Marked as applied'
                    : openedAt
                    ? 'Opened on Shine'
                    : 'Saved'}
                </Text>
                {!!openedAt && !appliedAt && (
                  <PressableScale
                    accessibilityRole="button"
                    style={styles.markButton}
                    onPress={() => update(job, 'markApplied')}
                  >
                    <Text
                      style={[
                        typography.bodySmall,
                        styles.markLabel,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Mark as applied
                    </Text>
                  </PressableScale>
                )}
              </View>
            </View>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  list: { gap: 12 },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 14,
    gap: 8,
  },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  copy: { flex: 1, gap: 2 },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  status: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8 },
  markButton: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  markLabel: { fontWeight: '600', textDecorationLine: 'underline' },
});
