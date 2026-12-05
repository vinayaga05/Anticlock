import React from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import { KnockNotificationsList } from '@/features/messages/components/KnockNotificationsList';

export function NotificationsScreen() {
  const { colors } = useTheme();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['left', 'right', 'bottom']}>
      <KnockNotificationsList />
    </SafeAreaView>
  );
}
