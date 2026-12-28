import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import type { MainTabParamList, RootStackParamList } from '@/shared/navigation/types';
import { KnockChatList } from '@/features/messages/components/KnockChatList';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { useSocialInboxSummary } from '../socialInbox';

export function InboxScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<RouteProp<{
    Inbox: RootStackParamList['Inbox'];
    Knock: MainTabParamList['Knock'];
  }>>();
  const params = route.name === 'Inbox' ? route.params : undefined;
  const isStackScreen = route.name === 'Inbox';
  const theme = useTheme();
  const { active } = useActiveProfile();
  const { data: social } = useSocialInboxSummary();
  const business = active && identityProfileType(active) === 'business'
    ? social?.businesses.find(item => item.id === active.id)
    : undefined;
  const unread = business?.unreadCount ?? 0;
  const socialInboxEntry = !params?.sharePayload && business ? (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={unread ? 'Social Inbox, ' + unread + ' unread' : 'Social Inbox'}
      style={[styles.socialEntry, { borderColor: theme.colors.border, backgroundColor: theme.colors.surface }]}
      onPress={() => navigation.navigate('SocialInbox', { businessId: business.id })}
    >
      <AppIcon name="messages" size={20} color={theme.colors.primary} />
      <View style={styles.socialText}>
        <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>Social Inbox</Text>
        {unread > 0 ? (
          <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
            {unread} unread
          </Text>
        ) : null}
      </View>
      <AppIcon name="chevron-right" size={18} color={theme.colors.textSecondary} />
    </PressableScale>
  ) : null;

  return (
    <ScreenContainer contentStyle={styles.content} tabAware={!isStackScreen} edges={isStackScreen ? ['top', 'left', 'right', 'bottom'] : undefined}>
      <KnockChatList
        onBack={isStackScreen && navigation.canGoBack() ? () => navigation.goBack() : undefined}
        socialInboxEntry={socialInboxEntry}
        share={params?.sharePayload ? { sharePayload: params.sharePayload, shareCaption: params.shareCaption } : undefined}
        onShareHandled={() => navigation.setParams({ sharePayload: undefined, shareCaption: undefined })}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { flex: 1 },
  socialEntry: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderWidth: 1, borderRadius: 14 },
  socialText: { flex: 1 },
});
