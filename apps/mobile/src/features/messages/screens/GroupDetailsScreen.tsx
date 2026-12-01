import React, { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type {
  GroupManagementRequest,
  GroupProfile,
} from '@anticlock/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { KeyboardAwareScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';
import { useAuth } from '@/shared/context/AuthProvider';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import type { RootStackParamList } from '@/shared/navigation/types';
import {
  pickProfilePhoto,
  type PickedProfilePhoto,
} from '@/features/profile/utils/profilePhoto';
import {
  GroupActions,
  GroupAvatar,
  GroupButton,
  GroupError,
  GroupPage,
  GroupStatus,
  groupDisplayName,
} from '../components/GroupChatUI';
import { GroupPeoplePicker } from '../components/GroupPeoplePicker';
import {
  groupChatClient,
  groupErrorMessage,
  groupMediaSource,
  profileKey,
  useGroupViewer,
  type GroupViewer,
} from '../groupChatClient';
import { groupChatKeys, useGroupInbox } from '../groupInbox';
import { useGroupConversation } from '../useGroupConversation';

type Props = NativeStackScreenProps<RootStackParamList, 'GroupDetails'>;
type Management = Parameters<typeof groupChatClient.manage>[2];
type ReportReason = Extract<
  GroupManagementRequest,
  { action: 'report' }
>['reason'];
const reportReasons: { title: string; reason: ReportReason }[] = [
  { title: 'Spam', reason: 'spam' },
  { title: 'Harassment', reason: 'harassment' },
  { title: 'Impersonation', reason: 'impersonation' },
  { title: 'Unsafe content', reason: 'unsafe' },
  { title: 'Other', reason: 'other' },
];

export function GroupDetailsScreen(props: Props) {
  const { user } = useAuth();
  const { viewer, isLoading } = useGroupViewer(
    props.route.params.viewerProfile,
  );
  if (!viewer)
    return (
      <GroupPage title="Group details" onBack={props.navigation.goBack}>
        <GroupStatus
          loading={isLoading}
          message={
            isLoading ? undefined : 'Choose a profile to open group details.'
          }
        />
      </GroupPage>
    );
  return (
    <GroupDetails
      key={`${user?.id}:${profileKey(viewer)}:${
        props.route.params.conversationId
      }`}
      {...props}
      viewer={viewer}
    />
  );
}

function GroupDetails({
  navigation,
  route,
  viewer,
}: Props & { viewer: GroupViewer }) {
  const theme = useTheme();
  const focused = useIsFocused();
  const query = useQueryClient();
  const id = route.params.conversationId;
  const chat = useGroupConversation(id, viewer, false);
  const { snapshot, unavailable, handleWriteError, refresh } = chat;
  const inbox = useGroupInbox(viewer);
  const [mode, setMode] = useState<'details' | 'invite' | 'edit'>('details');
  const [selection, setSelection] = useState<GroupProfile[]>([]);
  const [name, setName] = useState('');
  const [photo, setPhoto] = useState<PickedProfilePhoto | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showReport, setShowReport] = useState(false);
  const write = useRef<AbortController | null>(null);
  const leaving = useRef(false);

  useEffect(() => () => write.current?.abort(), []);
  useEffect(() => {
    if (!unavailable || !focused || leaving.current) return;
    leaving.current = true;
    navigation.popTo('Main', {
      screen: 'Knock',
    });
    Alert.alert('This group is no longer available');
  }, [focused, navigation, unavailable]);

  const act = async (action: Management | (() => Promise<Management>)) => {
    if (write.current) return;
    const request = new AbortController();
    write.current = request;
    setBusy(true);
    setError('');
    try {
      const payload = typeof action === 'function' ? await action() : action;
      if (request.signal.aborted) return;
      await groupChatClient.manage(id, viewer, payload);
      void query.invalidateQueries({ queryKey: groupChatKeys.profile(viewer) });
      if (request.signal.aborted) return;
      if (payload.action === 'leave') {
        leaving.current = true;
        navigation.popTo('Main', {
          screen: 'Knock',
        });
        return;
      }
      if (payload.action === 'report')
        Alert.alert(
          'Report sent',
          'Our safety team can now review this conversation.',
        );
      if (payload.action === 'invite') setSelection([]);
      setMode('details');
      await refresh();
    } catch (cause) {
      if (request.signal.aborted) return;
      setError(groupErrorMessage(cause));
      if (typeof action !== 'function' && action.action === 'leave')
        handleWriteError(cause);
      void refresh();
      void query.invalidateQueries({ queryKey: groupChatKeys.profile(viewer) });
    } finally {
      if (write.current === request) {
        write.current = null;
        setBusy(false);
      }
    }
  };

  const goBack = () => {
    if (busy) return;
    if (mode !== 'details') {
      setMode('details');
      setError('');
    } else navigation.goBack();
  };

  if (!snapshot)
    return (
      <GroupPage title="Group details" onBack={goBack}>
        <GroupStatus
          title={unavailable ? 'This group is no longer available' : undefined}
          loading={!unavailable && chat.connected && !chat.error}
          message={
            !chat.connected
              ? 'Reconnect to verify access.'
              : chat.error
              ? groupErrorMessage(chat.error)
              : undefined
          }
          action={
            chat.error ? (
              <GroupButton title="Try again" onPress={() => void refresh()} />
            ) : undefined
          }
        />
      </GroupPage>
    );

  const group = snapshot.group;
  const members = group.members.map(member => member.profile);
  const peers = members.filter(
    member => profileKey(member) !== profileKey(viewer),
  );
  const display = peers.length > 0 ? peers : members;
  const title = groupDisplayName(group.name, display);
  const editable = group.role === 'admin';
  const capacity = inbox.data?.memberLimit;
  const free =
    capacity === undefined
      ? 0
      : Math.max(0, capacity - members.length - group.pendingInvites.length);
  const groupPhoto = group.photo
    ? groupMediaSource(viewer, id, group.photo.id)
    : undefined;
  const choosePhoto = async () => {
    try {
      const next = await pickProfilePhoto('library');
      if (next) setPhoto(next);
    } catch (cause) {
      setError(groupErrorMessage(cause));
    }
  };
  if (editable && mode === 'invite' && capacity !== undefined)
    return (
      <GroupPage title="Add people" onBack={goBack}>
        <GroupPeoplePicker
          viewer={viewer}
          selected={selection}
          onChange={setSelection}
          excluded={[
            ...members,
            ...group.pendingInvites.map(invite => invite.profile),
          ]}
          limit={free}
          capacity={capacity}
        />
        <View style={styles.footer}>
          {error ? <GroupError message={error} /> : null}
          <GroupButton
            title="Add people"
            variant="primary"
            busy={busy}
            disabled={selection.length === 0 || selection.length > free}
            onPress={() =>
              void act({
                action: 'invite',
                participants: selection.map(({ id: profileId, type }) => ({
                  id: profileId,
                  type,
                })),
              })
            }
          />
        </View>
      </GroupPage>
    );

  if (editable && mode === 'edit')
    return (
      <GroupPage title="Edit group" onBack={goBack}>
        <KeyboardAwareScrollView contentContainerStyle={styles.scroll}>
          <View style={styles.photoEdit}>
            <GroupAvatar
              members={display}
              photoSource={
                photo
                  ? { uri: photo.uri }
                  : photo === null
                  ? undefined
                  : groupPhoto
              }
              size={72}
            />
            <GroupButton
              title={photo || groupPhoto ? 'Change photo' : 'Add photo'}
              icon="camera"
              disabled={busy}
              onPress={() => void choosePhoto()}
            />
            {photo || (photo !== null && groupPhoto) ? (
              <GroupButton
                title="Remove photo"
                disabled={busy}
                onPress={() => setPhoto(null)}
              />
            ) : null}
          </View>
          <Text
            style={[
              theme.typography.label,
              { color: theme.colors.textPrimary },
            ]}
          >
            Group name
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            editable={!busy}
            maxLength={80}
            accessibilityLabel="Group name"
            placeholder="Add group name (optional)"
            placeholderTextColor={theme.colors.textSecondary}
            style={[
              theme.typography.body,
              styles.input,
              {
                color: theme.colors.textPrimary,
                backgroundColor: theme.colors.surfaceMuted,
                borderRadius: theme.radius.md,
              },
            ]}
          />
          {error ? <GroupError message={error} /> : null}
          <GroupButton
            title="Save changes"
            variant="primary"
            busy={busy}
            disabled={name.trim() === (group.name ?? '') && photo === undefined}
            onPress={() =>
              void act(async () => {
                let photoId: string | null | undefined =
                  photo === null ? null : undefined;
                if (photo)
                  photoId = (
                    await groupChatClient.upload(
                      viewer,
                      {
                        uri: photo.uri,
                        name: photo.filename,
                        type: photo.contentType,
                      },
                      write.current?.signal,
                    )
                  ).attachment.id;
                return {
                  action: 'edit',
                  ...(name.trim() !== (group.name ?? '')
                    ? { name: name.trim() || null }
                    : {}),
                  ...(photoId !== undefined ? { photoId } : {}),
                };
              })
            }
          />
        </KeyboardAwareScrollView>
      </GroupPage>
    );

  return (
    <GroupPage title="Group details" onBack={goBack}>
      <KeyboardAwareScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.hero}>
          <GroupAvatar
            name={group.name}
            members={display}
            photoSource={groupPhoto}
            size={76}
          />
          <Text
            accessibilityRole="header"
            style={[
              theme.typography.section,
              styles.center,
              { color: theme.colors.textPrimary },
            ]}
          >
            {title}
          </Text>
          {editable ? (
            <GroupButton
              title="Edit group"
              icon="settings"
              disabled={busy}
              onPress={() => {
                setName(group.name ?? '');
                setPhoto(undefined);
                setMode('edit');
                setError('');
              }}
            />
          ) : null}
        </View>
        {error ? <GroupError message={error} /> : null}
        <View
          style={[
            styles.memberHeader,
            { borderTopColor: theme.colors.borderSoft },
          ]}
        >
          <Text
            accessibilityRole="header"
            style={[
              theme.typography.section,
              styles.fill,
              { color: theme.colors.textPrimary },
            ]}
          >
            {members.length} {members.length === 1 ? 'member' : 'members'}
          </Text>
          {editable && capacity !== undefined ? (
            <GroupButton
              title="Add people"
              icon="user-plus"
              disabled={busy || free === 0}
              onPress={() => {
                setSelection([]);
                setMode('invite');
                setError('');
              }}
            />
          ) : null}
        </View>
        {editable && capacity !== undefined && free === 0 ? (
          <Text
            style={[
              theme.typography.caption,
              { color: theme.colors.textSecondary },
            ]}
          >
            Member limit reached, including pending invitations.
          </Text>
        ) : null}
        {group.members.map(({ profile, role }) => {
          const isViewer = profileKey(profile) === profileKey(viewer);
          return (
            <View key={profileKey(profile)} style={styles.member}>
              <ProfileAvatar
                plain
                name={profile.displayName}
                uri={profile.avatarUrl}
                size={44}
                business={profile.type === 'business'}
              />
              <View style={styles.fill}>
                <Text
                  style={[
                    theme.typography.label,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  {profile.displayName}
                  {isViewer ? ' (you)' : ''}
                </Text>
                {profile.handle ? (
                  <Text
                    style={[
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    @{profile.handle}
                  </Text>
                ) : null}
                {role === 'admin' ? (
                  <Text
                    style={[
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    Admin
                  </Text>
                ) : null}
              </View>
              {editable && !isViewer ? (
                <PressableScale
                  onPress={() =>
                    Alert.alert(profile.displayName, undefined, [
                      ...(role === 'member'
                        ? [
                            {
                              text: 'Make admin',
                              onPress: () =>
                                void act({ action: 'promote', profile }),
                            },
                          ]
                        : []),
                      {
                        text: 'Remove from group',
                        style: 'destructive',
                        onPress: () => void act({ action: 'remove', profile }),
                      },
                      { text: 'Cancel', style: 'cancel' },
                    ])
                  }
                  disabled={busy}
                  style={styles.menu}
                  accessibilityLabel={`Manage ${profile.displayName}`}
                >
                  <AppIcon
                    name="more"
                    size={22}
                    color={theme.colors.textSecondary}
                  />
                </PressableScale>
              ) : null}
            </View>
          );
        })}
        {editable && group.pendingInvites.length > 0 ? (
          <>
            <Text
              accessibilityRole="header"
              style={[
                theme.typography.section,
                { color: theme.colors.textPrimary },
              ]}
            >
              Pending invitations
            </Text>
            {group.pendingInvites.map(invite => (
              <View key={invite.id} style={styles.member}>
                <ProfileAvatar
                  name={invite.profile.displayName}
                  uri={invite.profile.avatarUrl}
                  plain
                  size={40}
                  business={invite.profile.type === 'business'}
                />
                <Text
                  style={[
                    theme.typography.label,
                    styles.fill,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  {invite.profile.displayName}
                </Text>
                <GroupButton
                  title="Cancel invite"
                  disabled={busy}
                  onPress={() =>
                    void act({ action: 'cancel', inviteId: invite.id })
                  }
                />
              </View>
            ))}
          </>
        ) : null}
        <View
          style={[styles.settings, { borderTopColor: theme.colors.borderSoft }]}
        >
          <View style={styles.member}>
            <Text
              style={[
                theme.typography.label,
                styles.fill,
                { color: theme.colors.textPrimary },
              ]}
            >
              Mute notifications
            </Text>
            <Switch
              accessibilityLabel="Mute notifications"
              accessibilityRole="switch"
              value={group.muted}
              disabled={busy}
              onValueChange={muted => void act({ action: 'mute', muted })}
            />
          </View>
          <GroupButton
            title="Media, links and documents"
            icon="image"
            onPress={() => navigation.navigate('ChatSharedMedia', { type: 'group', conversationId: id, viewerProfile: viewer })}
          />
          <GroupButton
            title="Report conversation"
            icon="flag"
            disabled={busy}
            onPress={() => setShowReport(true)}
          />
          <GroupButton
            title="Leave group"
            variant="destructive"
            disabled={busy}
            onPress={() =>
              Alert.alert('Leave group?', title, [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Leave group',
                  style: 'destructive',
                  onPress: () => void act({ action: 'leave' }),
                },
              ])
            }
          />
        </View>
      </KeyboardAwareScrollView>
      <GroupActions
        title="Report conversation"
        visible={showReport}
        onClose={() => setShowReport(false)}
        actions={reportReasons.map(({ title: label, reason }) => ({
          title: label,
          onPress: () => void act({ action: 'report', reason }),
        }))}
      />
    </GroupPage>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 14, paddingBottom: 28 },
  hero: { alignItems: 'center', gap: 10, paddingVertical: 12 },
  center: { textAlign: 'center' },
  photoEdit: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  input: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 12 },
  fill: { flex: 1, minWidth: 0 },
  memberHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  member: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  menu: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  settings: { gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  footer: { padding: 16, gap: 8 },
});
