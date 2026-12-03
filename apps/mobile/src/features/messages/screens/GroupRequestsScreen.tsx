import { FlatList } from '@/shared/components/ScrollToTop';
import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { GroupInvitation } from '@anticlock/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/shared/hooks/useTheme';
import { useAuth } from '@/shared/context/AuthProvider';
import type { RootStackParamList } from '@/shared/navigation/types';
import {
  GroupAvatar,
  GroupButton,
  GroupError,
  GroupPage,
  GroupStatus,
  groupDisplayName,
} from '../components/GroupChatUI';
import {
  groupChatClient,
  groupErrorMessage,
  profileKey,
  useGroupViewer,
  type GroupViewer,
} from '../groupChatClient';
import { groupChatKeys, useGroupInbox } from '../groupInbox';

type Props = NativeStackScreenProps<RootStackParamList, 'GroupRequests'>;

export function GroupRequestsScreen(props: Props) {
  const { user } = useAuth();
  const { viewer, isLoading } = useGroupViewer(
    props.route.params?.viewerProfile,
  );
  const goBack = () =>
    props.navigation.canGoBack()
      ? props.navigation.goBack()
      : props.navigation.navigate('Main', {
          screen: 'Knock',
        });
  if (!viewer)
    return (
      <GroupPage title="Requests" onBack={goBack}>
        <GroupStatus
          loading={isLoading}
          message={
            isLoading
              ? undefined
              : 'Choose a profile to see its group requests.'
          }
        />
      </GroupPage>
    );
  return (
    <GroupRequests
      key={`${user?.id}:${profileKey(viewer)}`}
      {...props}
      viewer={viewer}
      onBack={goBack}
    />
  );
}

function GroupRequests({
  navigation,
  viewer,
  onBack,
}: Props & { viewer: GroupViewer; onBack: () => void }) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const inbox = useGroupInbox(viewer);
  const submitting = useRef<string | null>(null);
  const [pending, setPending] = useState<{
    id: string;
    action: 'accept' | 'decline';
  }>();
  const [error, setError] = useState<{ id: string; text: string }>();
  const respond = async (
    request: GroupInvitation,
    action: 'accept' | 'decline',
  ) => {
    if (submitting.current) return;
    submitting.current = request.id;
    setPending({ id: request.id, action });
    setError(undefined);
    try {
      const { group } = await groupChatClient.respond(
        request.id,
        viewer,
        action,
      );
      void queryClient.invalidateQueries({
        queryKey: groupChatKeys.profile(viewer),
      });
      if (action === 'accept' && group && navigation.isFocused())
        navigation.replace('GroupThread', {
          conversationId: group.id,
          viewerProfile: viewer,
        });
    } catch (cause) {
      setError({ id: request.id, text: groupErrorMessage(cause) });
      void inbox.refetch();
    } finally {
      submitting.current = null;
      setPending(undefined);
    }
  };

  return (
    <GroupPage title="Requests" onBack={onBack}>
      {error && !inbox.data?.requests.some(item => item.id === error.id) ? (
        <View style={styles.list}>
          <GroupError message={error.text} />
        </View>
      ) : null}
      {inbox.isLoading ? (
        <GroupStatus loading message="Loading group invitations…" />
      ) : null}
      {inbox.isError && !inbox.data ? (
        <GroupStatus
          message="Could not load group invitations."
          action={
            <GroupButton
              title="Try again"
              onPress={() => void inbox.refetch()}
            />
          }
        />
      ) : null}
      {inbox.data && !inbox.data.requests.length ? (
        <GroupStatus
          title="No group requests"
          message="Your group invitations will appear here."
        />
      ) : null}
      {inbox.data?.requests.length ? (
        <FlatList
          data={inbox.data.requests}
          keyExtractor={item => item.id}
          onRefresh={() => void inbox.refetch()}
          refreshing={inbox.isRefetching}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <View
              style={[
                styles.row,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.borderSoft,
                  borderRadius: theme.radius.lg,
                },
              ]}
            >
              <View style={styles.heading}>
                <GroupAvatar name={item.name} members={item.members} />
                <View style={styles.identity}>
                  <Text
                    style={[
                      theme.typography.label,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {groupDisplayName(item.name, item.members)}
                  </Text>
                  <Text
                    style={[
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    Invited by {item.inviter.displayName}
                  </Text>
                </View>
              </View>
              {error?.id === item.id ? (
                <GroupError message={error.text} />
              ) : null}
              <View style={styles.actions}>
                <GroupButton
                  title="Decline"
                  disabled={Boolean(pending)}
                  busy={pending?.id === item.id && pending.action === 'decline'}
                  onPress={() => void respond(item, 'decline')}
                />
                <GroupButton
                  title="Accept"
                  variant="primary"
                  disabled={Boolean(pending)}
                  busy={pending?.id === item.id && pending.action === 'accept'}
                  onPress={() => void respond(item, 'accept')}
                />
              </View>
            </View>
          )}
        />
      ) : null}
    </GroupPage>
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, gap: 12 },
  row: { padding: 14, gap: 12, borderWidth: StyleSheet.hairlineWidth },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  identity: { flex: 1, minWidth: 0, gap: 3 },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 8,
  },
});
