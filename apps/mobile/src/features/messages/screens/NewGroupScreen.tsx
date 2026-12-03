import React, { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import type { GroupInbox, GroupProfile } from '@anticlock/contracts';
import { KeyboardAwareScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';
import { useAuth } from '@/shared/context/AuthProvider';
import type { RootStackParamList } from '@/shared/navigation/types';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import {
  pickProfilePhoto,
  type PickedProfilePhoto,
} from '@/features/profile/utils/profilePhoto';
import {
  GroupAvatar,
  GroupButton,
  GroupError,
  GroupPage,
  GroupStatus,
} from '../components/GroupChatUI';
import { GroupPeoplePicker } from '../components/GroupPeoplePicker';
import {
  createGroupChatId,
  groupChatClient,
  groupErrorMessage,
  profileKey,
  useGroupViewer,
  type GroupViewer,
} from '../groupChatClient';
import { groupChatKeys, useGroupInbox } from '../groupInbox';
import { ApiError } from '@/shared/api/client';

type Props = NativeStackScreenProps<RootStackParamList, 'NewGroup'>;

export function NewGroupScreen(props: Props) {
  const { user } = useAuth();
  const { viewer, isLoading } = useGroupViewer(props.route.params?.viewerProfile);
  if (!viewer)
    return (
      <GroupPage title="New group" onBack={props.navigation.goBack}>
        <GroupStatus
          loading={isLoading}
          message={
            isLoading ? undefined : 'Choose a profile to create a group.'
          }
        />
      </GroupPage>
    );
  return (
    <NewGroupDraft
      key={`${user?.id}:${profileKey(viewer)}:${props.route.params?.selectedProfile?.id ?? ''}`}
      {...props}
      viewer={viewer}
    />
  );
}

function NewGroupDraft({
  navigation,
  route,
  viewer,
}: Props & { viewer: GroupViewer }) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const inbox = useGroupInbox(viewer);
  const [step, setStep] = useState<'people' | 'details'>('people');
  const [people, setPeople] = useState<GroupProfile[]>(() => {
    const selected = route.params?.selectedProfile;
    return selected && profileKey(selected) !== profileKey(viewer) ? [selected] : [];
  });
  const [name, setName] = useState('');
  const [photo, setPhoto] = useState<PickedProfilePhoto | null>(null);
  const [photoId, setPhotoId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  const [requestId] = useState(createGroupChatId);
  const capacity = inbox.data?.memberLimit;
  const validPeople = Boolean(capacity && people.length >= 2 && people.length < capacity);
  const groupName = name.trim();
  useEffect(() => () => operation.current?.abort(), []);

  const changePhoto = async () => {
    try {
      const file = await pickProfilePhoto('library');
      if (file) {
        setPhoto(file);
        setPhotoId(undefined);
      }
    } catch (cause) {
      setError(groupErrorMessage(cause));
    }
  };

  const create = async () => {
    if (operation.current || !inbox.data?.canCreate || !validPeople || !groupName) return;
    Keyboard.dismiss();
    setBusy(true);
    setError('');
    const controller = new AbortController();
    operation.current = controller;
    let submitted = false;
    try {
      let uploadedPhotoId = photoId;
      if (photo && !uploadedPhotoId) {
        const result = await groupChatClient.upload(
          viewer,
          { uri: photo.uri, name: photo.filename, type: photo.contentType },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        uploadedPhotoId = result.attachment.id;
        setPhotoId(uploadedPhotoId);
      }
      if (controller.signal.aborted) return;
      submitted = true;
      const { group } = await groupChatClient.create(
        viewer,
        {
          requestId,
          participants: people.map(person => ({
            id: person.id,
            type: person.type,
          })),
          name: groupName,
          photoId: uploadedPhotoId,
        },
        controller.signal,
      );
      const inboxKey = groupChatKeys.inbox(viewer);
      await queryClient.cancelQueries({ queryKey: inboxKey });
      queryClient.setQueryData<GroupInbox>(inboxKey, current => current && ({
        ...current,
        groups: [group, ...current.groups.filter(item => item.id !== group.id)],
      }));
      void queryClient.invalidateQueries({ queryKey: groupChatKeys.profile(viewer) });
      if (!controller.signal.aborted) {
        const { sharePayload, shareCaption } = route.params ?? {};
        navigation.replace('GroupThread', {
          conversationId: group.id,
          viewerProfile: viewer,
          ...(sharePayload ? { sharePayload, shareCaption } : {}),
        });
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      // A timeout can follow a committed create. Keep the original payload and
      // IDs until the API confirms which group was created.
      const uncertain =
        submitted &&
        (!(cause instanceof ApiError) ||
          cause.status === 0 ||
          cause.status === 408 ||
          cause.status >= 500);
      setLocked(uncertain);
      setError(
        uncertain
          ? 'Group creation is unconfirmed. Tap Create to retry.'
          : groupErrorMessage(cause),
      );
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const goBack = () => {
    if (busy) return;
    Keyboard.dismiss();
    if (step === 'details' && !locked) {
      setStep('people');
      setError('');
    } else navigation.goBack();
  };

  if (!capacity || !inbox.data?.canCreate) {
    const unavailable = inbox.data && !inbox.data.canCreate;
    return (
      <GroupPage title="New group" onBack={goBack}>
        <GroupStatus
          loading={inbox.isLoading}
          message={
            unavailable
              ? 'Group creation is unavailable for this profile.'
              : inbox.isError
              ? 'Could not load group settings.'
              : undefined
          }
          action={
            inbox.isError ? (
              <GroupButton
                title="Try again"
                onPress={() => void inbox.refetch()}
              />
            ) : undefined
          }
        />
      </GroupPage>
    );
  }

  return (
    <GroupPage
      title={step === 'people' ? 'New group' : 'Group details'}
      onBack={goBack}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {step === 'people' ? (
          <>
            <GroupPeoplePicker
              viewer={viewer}
              selected={people}
              onChange={setPeople}
              recent={route.params?.recentProfiles}
              limit={capacity - 1}
              capacity={capacity}
              forCreation
            />
            <View style={styles.footer}>
              {people.length < 2 ? (
                <Text
                  style={[
                    theme.typography.caption,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  Select at least two people.
                </Text>
              ) : null}
              <GroupButton
                title="Next"
                variant="primary"
                disabled={!validPeople}
                onPress={() => {
                  Keyboard.dismiss();
                  setStep('details');
                }}
              />
            </View>
          </>
        ) : (
          <>
            <KeyboardAwareScrollView
              style={styles.flex}
              contentContainerStyle={styles.setup}
            >
              <View style={styles.photoRow}>
                <GroupAvatar
                  name={name}
                  members={people}
                  photoSource={photo ? { uri: photo.uri } : undefined}
                  size={64}
                />
                <View style={styles.photoActions}>
                  <GroupButton
                    title={photo ? 'Change photo' : 'Add photo'}
                    icon="camera"
                    disabled={busy || locked}
                    onPress={() => void changePhoto()}
                  />
                  {photo ? (
                    <GroupButton
                      title="Remove photo"
                      disabled={busy || locked}
                      onPress={() => {
                        setPhoto(null);
                        setPhotoId(undefined);
                      }}
                    />
                  ) : null}
                </View>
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
                accessibilityLabel="Group name"
                placeholder="Enter group name"
                placeholderTextColor={theme.colors.textSecondary}
                value={name}
                onChangeText={setName}
                editable={!busy && !locked}
                maxLength={80}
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
              <Text
                accessibilityRole="header"
                style={[theme.typography.label, { color: theme.colors.textPrimary }]}
              >
                Members ({people.length})
              </Text>
              {people.map(person => (
                <View key={profileKey(person)} style={styles.member}>
                  <ProfileAvatar
                    name={person.displayName}
                    uri={person.avatarUrl}
                    size={36}
                    plain
                    business={person.type === 'business'}
                  />
                  <Text
                    numberOfLines={1}
                    style={[theme.typography.body, styles.memberName, { color: theme.colors.textPrimary }]}
                  >
                    {person.displayName}
                  </Text>
                  <IconButton
                    name="close"
                    variant="plain"
                    accessibilityLabel={`Remove ${person.displayName}`}
                    disabled={busy || locked}
                    onPress={() => setPeople(current => current.filter(item => profileKey(item) !== profileKey(person)))}
                  />
                </View>
              ))}
            </KeyboardAwareScrollView>
            <View style={styles.footer}>
              {!validPeople ? (
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  Go back to select at least two people.
                </Text>
              ) : null}
              <GroupButton
                title="Create"
                variant="primary"
                busy={busy}
                disabled={!validPeople || !groupName}
                onPress={() => void create()}
              />
            </View>
          </>
        )}
      </KeyboardAvoidingView>
    </GroupPage>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footer: { padding: 16, gap: 8 },
  setup: { padding: 20, gap: 12 },
  photoRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  photoActions: {
    flexShrink: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  input: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 12 },
  member: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 },
  memberName: { flex: 1 },
});
