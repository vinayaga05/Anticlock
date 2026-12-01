import React from 'react';
import { StyleSheet } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { AppHeader } from '@/shared/components/AppHeader';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import type { MainTabParamList, RootStackParamList } from '@/shared/navigation/types';
import { KnockChatList } from '@/features/messages/components/KnockChatList';

export function InboxScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<RouteProp<{
    Inbox: RootStackParamList['Inbox'];
    Knock: MainTabParamList['Knock'];
  }>>();
  const params = route.name === 'Inbox' ? route.params : undefined;
  const isStackScreen = route.name === 'Inbox';

  return (
    <ScreenContainer contentStyle={styles.content} tabAware={!isStackScreen} edges={isStackScreen ? ['top', 'left', 'right', 'bottom'] : undefined}>
      <AppHeader
        title="Messages"
        onBack={isStackScreen && navigation.canGoBack() ? () => navigation.goBack() : undefined}
      />
      <KnockChatList
        share={params?.sharePayload ? { sharePayload: params.sharePayload, shareCaption: params.shareCaption } : undefined}
        onShareHandled={() => navigation.setParams({ sharePayload: undefined, shareCaption: undefined })}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({ content: { flex: 1 } });
