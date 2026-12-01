import React from 'react';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { KnockNotificationsList } from '@/features/messages/components/KnockNotificationsList';

export function NotificationsScreen() {
  return (
    <ScreenContainer scrollable tabAware={false} edges={['left', 'right', 'bottom']}>
      <KnockNotificationsList />
    </ScreenContainer>
  );
}
