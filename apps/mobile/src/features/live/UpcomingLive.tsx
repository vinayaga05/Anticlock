import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import type { GroupProfileRef } from '@anticlock/contracts';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';
import { MainTabHorizontalScrollView } from '@/shared/navigation/MainTabGestures';
import type { RootStackParamList } from '@/shared/navigation/types';
import { useLiveSchedules } from './liveApi';
import { scheduleTime } from './liveScheduleTime';

export function UpcomingLive({ viewer }: { viewer?: GroupProfileRef | null }) {
  const upcoming = useLiveSchedules(viewer);
  const theme = useTheme();
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const sessions = upcoming.isError ? [] : upcoming.data?.sessions ?? [];
  if (!sessions.length) return null;
  return (
    <View style={styles.section}>
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: theme.colors.textPrimary }]}
      >
        Upcoming Live
      </Text>
      <MainTabHorizontalScrollView
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
      >
        {sessions.map(schedule => (
          <PressableScale
            key={schedule.id}
            accessibilityLabel={`${schedule.title}. ${scheduleTime(
              schedule.startsAt,
              schedule.timezone,
            )}. ${
              schedule.isHost ? 'Manage scheduled Live' : 'Open upcoming Live'
            }`}
            style={[
              styles.card,
              {
                backgroundColor: theme.colors.surfaceSecondary,
                borderColor: theme.colors.borderSoft,
              },
            ]}
            onPress={() =>
              navigation.navigate('LiveSchedule', {
                scheduleId: schedule.id,
                viewer: viewer ?? undefined,
              })
            }
          >
            <View style={styles.row}>
              <AppIcon
                name={schedule.reminded ? 'bell' : 'calendar'}
                size={17}
                color={theme.colors.primary}
              />
              <Text
                numberOfLines={2}
                style={[styles.name, { color: theme.colors.textPrimary }]}
              >
                {schedule.title}
              </Text>
            </View>
            {schedule.host?.displayName ? (
              <Text
                style={{ color: theme.colors.textSecondary }}
                numberOfLines={1}
              >
                {schedule.host.displayName}
              </Text>
            ) : null}
            <Text style={{ color: theme.colors.textSecondary }}>
              {scheduleTime(schedule.startsAt, schedule.timezone)}
            </Text>
          </PressableScale>
        ))}
      </MainTabHorizontalScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { paddingVertical: 8, gap: 8 },
  title: { paddingHorizontal: 14, fontSize: 16, fontWeight: '800' },
  list: { paddingHorizontal: 14, gap: 8 },
  card: {
    minWidth: 190,
    maxWidth: 260,
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 15,
    gap: 4,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1, fontSize: 16, fontWeight: '700' },
});
