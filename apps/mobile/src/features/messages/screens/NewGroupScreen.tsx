import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useIsFocused } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { CHAT_ATTACHMENT_LIMIT, type GroupProfile } from '@anticlock/contracts';
import { KeyboardAwareScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { useTheme } from '@/shared/hooks/useTheme';
import { useAuth } from '@/shared/context/AuthProvider';
import type { RootStackParamList } from '@/shared/navigation/types';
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
import {
  GroupComposer,
  type DraftAttachment,
} from '../components/GroupComposer';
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
import { useChatDraftExtras } from '../chatDraftExtras';
import { confirmChatLiveLocationSent } from '../chatLiveLocation';
import { uploadChatFiles } from '../chatSharingClient';

type Props = NativeStackScreenProps<RootStackParamList, 'NewGroup'>;

export function NewGroupScreen(props: Props) {
  const { user } = useAuth();
  const { viewer, isLoading } = useGroupViewer();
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
      key={`${user?.id}:${profileKey(viewer)}`}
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
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const focused = useIsFocused();
  const inbox = useGroupInbox(viewer);
  const [step, setStep] = useState<'people' | 'message'>('people');
  const [people, setPeople] = useState<GroupProfile[]>([]);
  const [name, setName] = useState('');
  const [photo, setPhoto] = useState<PickedProfilePhoto | null>(null);
  const [photoId, setPhotoId] = useState<string>();
  const [text, setText] = useState(route.params?.shareCaption ?? '');
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const operation = useRef<AbortController | null>(null);
  const [requestId] = useState(createGroupChatId);
  const clientMessageId = useRef<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>();
  const chatName = name.trim() || 'New group';
  const extras = useChatDraftExtras(viewer, { type: 'group-draft', requestId }, chatName, route.params?.sharePayload, busy || locked);
  const capacity = inbox.data?.memberLimit;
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

  const send = async () => {
    if (
      sending.current ||
      !(text.trim() || attachments.length || extras.payload) ||
      people.length < 2 ||
      !capacity ||
      people.length >= capacity
    )
      return;
    sending.current = true;
    setBusy(true);
    setError('');
    if (attachments.length) setUploadProgress(0);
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
        uploadedPhotoId = result.attachment.id;
        setPhotoId(uploadedPhotoId);
      }
      const uploaded = await uploadChatFiles(viewer, attachments, controller.signal, setUploadProgress, (localId, attachmentId) =>
        setAttachments(current => current.map(item => item.localId === localId ? { ...item, attachmentId } : item)),
      );
      if (controller.signal.aborted) return;
      setUploadProgress(undefined);
      submitted = true;
      const { group } = await groupChatClient.create(
        viewer,
        {
          requestId,
          participants: people.map(person => ({
            id: person.id,
            type: person.type,
          })),
          name: name.trim() || undefined,
          photoId: uploadedPhotoId,
          message: {
            clientMessageId: clientMessageId.current ??= createGroupChatId(),
            text: text.trim() || undefined,
            ...uploaded,
            payload: extras.payload ?? undefined,
          },
        },
        controller.signal,
      );
      void queryClient.invalidateQueries({
        queryKey: groupChatKeys.profile(viewer),
      });
      if (extras.payload?.kind === 'live_location' && user?.id) {
        void confirmChatLiveLocationSent(extras.payload, { viewerProfile: viewer, userId: user.id, chatName });
      }
      if (!controller.signal.aborted)
        navigation.replace('GroupThread', { conversationId: group.id });
    } catch (cause) {
      if (controller.signal.aborted) return;
      // A timeout can follow a committed create. Keep the original payload and
      // IDs until the API confirms which group was created.
      const uncertain =
        submitted &&
        (!(cause instanceof ApiError) ||
          cause.status === 0 ||
          cause.status >= 500);
      setLocked(uncertain);
      if (!uncertain) clientMessageId.current = null;
      setError(
        uncertain
          ? 'Delivery is unconfirmed. Tap send to retry this message.'
          : groupErrorMessage(cause),
      );
    } finally {
      sending.current = false;
      setUploadProgress(undefined);
      setBusy(false);
    }
  };

  const goBack = () => {
    if (busy) return;
    if (step === 'message' && !locked) {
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
      title={step === 'people' ? 'New group' : 'Group draft'}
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
                disabled={people.length < 2}
                onPress={() => setStep('message')}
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
                placeholder="Add group name (optional)"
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
              <Text
                style={[
                  theme.typography.caption,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {people.map(person => person.displayName).join(', ')}
              </Text>
            </KeyboardAwareScrollView>
            {error ? (
              <View style={styles.error}>
                <GroupError message={error} />
              </View>
            ) : null}
            <GroupComposer
              firstMessage
              text={text}
              onChangeText={setText}
              attachments={attachments}
              onAttach={file =>
                setAttachments(current =>
                  current.length < CHAT_ATTACHMENT_LIMIT
                    ? [...current, { ...file, localId: createGroupChatId() }]
                    : current,
                )
              }
              onAttachmentsChange={setAttachments}
              onRemoveAttachment={id =>
                setAttachments(current =>
                  current.filter(item => item.localId !== id),
                )
              }
              busy={busy}
              locked={locked}
              focused={focused}
              attachmentActions={extras.actions}
              hasExtraContent={Boolean(extras.payload)}
              extraPreview={extras.preview}
              uploadProgress={uploadProgress}
              onCancelUpload={uploadProgress !== undefined ? () => operation.current?.abort() : undefined}
              onSend={() => void send()}
            />
            {focused ? extras.picker : null}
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
  error: { paddingHorizontal: 16, paddingBottom: 8 },
});
