import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  SectionList,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { useQuery } from '@tanstack/react-query';
import { useReducedMotion } from 'react-native-reanimated';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { glassTokens } from '@/shared/theme/glassTokens';
import { SafeAreaView } from 'react-native-safe-area-context';
import type {
  ChatContentShareRecipient,
  ChatContentShareRequest,
  ChatContentShareResponse,
  GroupProfile,
  GroupProfileRef,
} from '@anticlock/contracts';
import {
  CHAT_CONTENT_SHARE_RECIPIENT_LIMIT as MAX_RECIPIENTS,
  chatContentShareRecipientKey as recipientKey,
  chatContentShareItemSchema,
} from '@anticlock/contracts';
import { ApiError, apiClient } from '@/shared/api/client';
import { useProfileSearch } from '@/shared/api/profileSearch';
import { track } from '@/shared/analytics';
import type { EventParams } from '@/shared/analytics/events';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { IconButton } from '@/shared/components/IconButton';
import { SearchBar } from '@/shared/components/SearchBar';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import { useStreamChat } from '@/shared/providers/StreamChatProvider';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { createGroupChatId, groupMediaSource } from '../groupChatClient';
import { useGroupInbox } from '../groupInbox';
import { GroupAvatar, groupDisplayName } from './GroupChatUI';

type Props = {
  item: ChatContentShareRequest['item'];
  engagementSurface?: EventParams<'content_engagement'>['surface'];
  viewerProfile?: GroupProfileRef;
  onClose: () => void;
  onShared?: () => void;
  /** Public URL authorized for sharing outside Knock. */
  shareLink?: string;
  onShareExternally?: (caption: string) => void | Promise<void>;
  onCopyLink?: () => void;
};

type Recipient = {
  target: ChatContentShareRecipient;
  title: string;
  subtitle?: string;
  avatar?: string | null;
  groupMembers?: GroupProfile[];
  groupPhoto?: ReturnType<typeof groupMediaSource>;
};
type Result = ChatContentShareResponse['results'][number];
type Member = {
  user_id?: string;
  profile_id?: string;
  profile_type?: GroupProfileRef['type'];
};

const profileKey = (profile: GroupProfileRef) =>
  `${profile.type}:${profile.id}`;

function personRecipient(person: GroupProfile): Recipient {
  return {
    target: { kind: 'profile', profile: { id: person.id, type: person.type } },
    title: person.displayName,
    subtitle: person.handle ? `@${person.handle}` : undefined,
    avatar: person.avatarUrl,
  };
}

function useRecentProfiles(viewer: GroupProfileRef | null) {
  const { user } = useAuth();
  const { client, isReady } = useStreamChat();
  const enabled = Boolean(viewer && user?.id && client && isReady);
  return useQuery({
    queryKey: ['knock-share-recents', user?.id, viewer?.type, viewer?.id],
    enabled,
    queryFn: async ({ signal }) => {
      if (!client || !user?.id || !viewer) return [];
      const { channels } = await client.queryChannelsRequestWithResponse(
        { type: 'messaging', members: { $in: [user.id] }, frozen: false },
        [{ last_message_at: -1 }],
        { limit: 30, watch: false, state: false },
        { signal },
      );
      const peers = new Map<string, GroupProfileRef>();
      for (const { channel } of channels) {
        const members = (channel as { profile_members?: Member[] })
          .profile_members;
        if (
          !members?.some(
            member =>
              member.profile_id === viewer.id &&
              member.profile_type === viewer.type,
          )
        )
          continue;
        const peer = members.find(member => member.user_id !== user.id);
        if (!peer?.profile_id || !peer.profile_type) continue;
        const profile = { id: peer.profile_id, type: peer.profile_type };
        peers.set(profileKey(profile), profile);
        if (peers.size === 10) break;
      }
      return [...peers.values()];
    },
  });
}

export function KnockShareSheet({
  item,
  engagementSurface,
  viewerProfile,
  onClose,
  onShared,
  shareLink,
  onShareExternally,
  onCopyLink,
}: Props) {
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const columns =
    fontScale >= 1.8
      ? 1
      : width < 340 || fontScale >= 1.4
      ? 2
      : width >= 600
      ? 4
      : 3;
  const reduceMotion = useReducedMotion();
  const inbox = useGroupInbox(viewerProfile);
  const viewer = inbox.viewer;
  const recents = useRecentProfiles(viewer);
  const [search, setSearch] = useState('');
  const [caption, setCaption] = useState('');
  const [selected, setSelected] = useState<Recipient[]>([]);
  const [results, setResults] = useState<ReadonlyMap<string, Result> | null>(
    null,
  );
  const [sending, setSending] = useState(false);
  const [actionError, setActionError] = useState('');
  const [feedback, setFeedback] = useState('');
  const pending = useRef(false);
  const request = useRef<ChatContentShareRequest | null>(null);
  const reportedSuccess = useRef(false);
  const term = search.trim().replace(/^@+/, '').toLowerCase();
  const directory = useProfileSearch(search, viewer, {
    purpose: 'direct',
    enabled: !results,
  });
  const recentDirectory = useProfileSearch('', viewer, {
    purpose: 'direct',
    profiles: recents.data ?? [],
    enabled: !term && !results,
  });
  const availableProfiles = new Map(
    (recentDirectory.data?.items ?? []).map(person => [
      profileKey(person),
      person,
    ]),
  );
  const recentPeople = term
    ? []
    : (recents.data ?? []).flatMap(profile => {
        const person = availableProfiles.get(profileKey(profile));
        return person ? [personRecipient(person)] : [];
      });
  const groups = !viewer
    ? []
    : [...(inbox.data?.groups ?? [])]
        .sort(
          (a, b) =>
            Date.parse(b.latestMessage?.createdAt ?? b.updatedAt) -
            Date.parse(a.latestMessage?.createdAt ?? a.updatedAt),
        )
        .flatMap((group): Recipient[] => {
          const members = group.members
            .map(member => member.profile)
            .filter(profile => profileKey(profile) !== profileKey(viewer));
          const title = groupDisplayName(group.name, members);
          if (term && !title.toLowerCase().includes(term)) return [];
          return [
            {
              target: { kind: 'group', conversationId: group.id },
              title,
              groupMembers: members,
              groupPhoto: group.photo
                ? groupMediaSource(viewer, group.id, group.photo.id, true)
                : undefined,
            },
          ];
        });
  const recentKeys = new Set(
    recentPeople.map(person => recipientKey(person.target)),
  );
  const people = (directory.data?.items ?? [])
    .map(personRecipient)
    .filter(person => !recentKeys.has(recipientKey(person.target)));
  const selectedKeys = new Set(
    selected.map(person => recipientKey(person.target)),
  );
  const failedRecipients = selected.filter(
    person => results?.get(recipientKey(person.target))?.status === 'failed',
  );
  const recipientSections = (
    results
      ? [{ title: 'Could not send to', data: failedRecipients }]
      : [
          { title: 'Recent chats', data: recentPeople },
          { title: 'Groups', data: groups },
          { title: term ? 'Search results' : 'People on Knock', data: people },
        ]
  ).filter(section => section.data.length);
  const perRow = results ? 1 : columns;
  const sections = recipientSections.map(section => ({
    title: section.title,
    data: section.data.reduce<Recipient[][]>((rows, recipient, index) => {
      if (index % perRow === 0) rows.push([]);
      rows[rows.length - 1].push(recipient);
      return rows;
    }, []),
  }));
  const loading =
    !results &&
    (directory.isLoading ||
      inbox.isLoading ||
      (!term && (recents.isLoading || recentDirectory.isLoading)));
  const lookupFailed =
    !results &&
    (directory.isError ||
      inbox.isError ||
      (!term && (recents.isError || recentDirectory.isError)));
  const unsent = failedRecipients.filter(person => {
    const result = results?.get(recipientKey(person.target));
    return result?.status === 'failed' && result.retryable;
  });
  const send = async () => {
    if (!viewer || pending.current) return;
    const parsed = chatContentShareItemSchema.safeParse(item);
    if (!parsed.success) {
      setActionError('This item is unavailable to share.');
      return;
    }
    const targets = (results ? unsent : selected).map(person => person.target);
    if (!targets.length) return;
    if (
      request.current &&
      profileKey(request.current.viewerProfile) !== profileKey(viewer)
    ) {
      setActionError('Switch back to the profile that started this share.');
      return;
    }
    const draft = request.current ?? {
      item: parsed.data,
      viewerProfile: viewer,
      requestId: createGroupChatId(),
      caption: caption.trim() || undefined,
      recipients: targets,
    };
    request.current = draft;
    pending.current = true;
    setSending(true);
    setActionError('');
    Keyboard.dismiss();
    const updated = new Map(results);
    try {
      const response = await apiClient.post<ChatContentShareResponse>(
        '/v1/messages/sharing/content',
        { ...draft, recipients: targets },
      );
      const received = new Map(
        response.results.map(result => [
          recipientKey(result.recipient),
          result,
        ]),
      );
      for (const target of targets) {
        const key = recipientKey(target);
        updated.set(
          key,
          received.get(key) ?? {
            recipient: target,
            status: 'failed',
            retryable: true,
            message: 'Delivery could not be confirmed.',
          },
        );
      }
    } catch (error) {
      const retryable =
        !(error instanceof ApiError) ||
        error.status === 0 ||
        error.status === 408 ||
        error.status === 429 ||
        error.status >= 500;
      for (const target of targets) {
        updated.set(recipientKey(target), {
          recipient: target,
          status: 'failed',
          retryable,
          message:
            error instanceof Error
              ? error.message
              : 'Delivery could not be confirmed.',
        });
      }
    } finally {
      pending.current = false;
      setSending(false);
    }
    if (
      !reportedSuccess.current &&
      [...updated.values()].some(result => result.status === 'sent')
    ) {
      reportedSuccess.current = true;
      if (engagementSurface && (item.kind === 'clip' || item.kind === 'flash')) {
        track('content_engagement', {
          surface: engagementSurface, content_type: item.kind === 'clip' ? 'clip' : 'post', action: 'share',
        });
      }
      onShared?.();
    }
    if ([...updated.values()].some(result => result.status === 'failed')) {
      setResults(updated);
    } else {
      onClose();
    }
  };

  const close = () => {
    if (!pending.current) onClose();
  };
  const secondaryAction = async (
    action: () => void | Promise<void>,
    keepOpen = false,
  ) => {
    if (pending.current) return;
    pending.current = true;
    setSending(true);
    setActionError('');
    setFeedback('');
    Keyboard.dismiss();
    try {
      await action();
      if (!keepOpen) onClose();
    } catch {
      setActionError('Could not share. Please try again.');
    } finally {
      pending.current = false;
      setSending(false);
    }
  };

  const shareMessage = [caption.trim(), shareLink].filter(Boolean).join('\n');
  const shareToOtherApps = onShareExternally
    ? () => onShareExternally(caption)
    : shareLink
    ? async () => {
        await Share.share({ message: shareMessage });
      }
    : undefined;
  const destinations: {
    label: string;
    icon: IconName;
    action: () => void;
    accent?: string;
  }[] = [];
  if (shareLink) {
    destinations.push({
      label: 'WhatsApp',
      icon: 'messages',
      accent: '#147A53',
      action: () =>
        void secondaryAction(async () => {
          try {
            await Linking.openURL(
              `whatsapp://send?text=${encodeURIComponent(shareMessage)}`,
            );
          } catch {
            if (shareToOtherApps) await shareToOtherApps();
            else throw new Error('No sharing app available');
          }
        }),
    });
  }
  if (onCopyLink || shareLink)
    destinations.push({
      label: 'Copy link',
      icon: 'clipboard',
      action: () =>
        void secondaryAction(() => {
          if (onCopyLink) onCopyLink();
          else if (shareLink) Clipboard.setString(shareLink);
          setFeedback('Link copied');
        }, true),
    });
  if (shareToOtherApps)
    destinations.push({
      label: 'More apps',
      icon: 'share',
      action: () => void secondaryAction(shareToOtherApps),
    });

  return (
    <Modal
      visible
      transparent
      animationType={reduceMotion ? 'none' : 'slide'}
      onRequestClose={close}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.modal}
      >
        <Pressable
          onPress={close}
          accessible={false}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView
          accessibilityViewIsModal
          edges={['bottom', 'left', 'right']}
          style={styles.sheet}
        >
          <GlassBackdrop variant="sheet" squareBottom />
          <View style={styles.controls}>
            <View
              importantForAccessibility="no"
              style={[
                styles.grabber,
                { backgroundColor: theme.colors.borderStrong },
              ]}
            />
            <View style={styles.heading}>
              <View style={styles.title}>
                <Text
                  accessibilityRole="header"
                  style={[
                    theme.typography.section,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  {item.kind === 'clip' ? 'Share Clip' : item.kind === 'live' ? 'Share Live' : 'Share Flash post'}
                </Text>
                <Text
                  style={[
                    theme.typography.bodySmall,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  Send to people and groups on Knock
                </Text>
              </View>
              <IconButton
                name="x"
                variant="plain"
                accessibilityLabel="Close sharing"
                onPress={close}
              />
            </View>
            {!results ? (
              <SearchBar
                placeholder="Search people and groups"
                value={search}
                onChangeText={setSearch}
                emphasized={false}
                showVoiceControls={false}
              />
            ) : null}
          </View>
          <SectionList
            sections={sections}
            style={styles.list}
            extraData={selected}
            stickySectionHeadersEnabled={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            keyExtractor={row => recipientKey(row[0].target)}
            renderSectionHeader={({ section }) => (
              <Text
                accessibilityRole="header"
                style={[
                  theme.typography.caption,
                  styles.sectionTitle,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {section.title}
              </Text>
            )}
            renderItem={({ item: row }) => (
              <View style={results ? undefined : styles.gridRow}>
                {row.map(person => {
                  const key = recipientKey(person.target);
                  const checked = selectedKeys.has(key);
                  const result = results?.get(key);
                  const disabled =
                    sending || (!checked && selected.length === MAX_RECIPIENTS);
                  const size = results ? 38 : 54;
                  const avatar =
                    person.target.kind === 'group' ? (
                      <GroupAvatar
                        members={person.groupMembers ?? []}
                        photoSource={person.groupPhoto}
                        size={size}
                      />
                    ) : (
                      <ProfileAvatar
                        plain
                        size={size}
                        uri={person.avatar}
                        name={person.title}
                        business={
                          person.target.kind === 'profile' &&
                          person.target.profile.type === 'business'
                        }
                      />
                    );
                  if (results) {
                    return (
                      <View key={key} style={styles.resultRow}>
                        {avatar}
                        <View style={styles.title}>
                          <Text
                            style={[
                              theme.typography.bodyBold,
                              { color: theme.colors.textPrimary },
                            ]}
                          >
                            {person.title}
                          </Text>
                          <Text
                            style={[
                              theme.typography.bodySmall,
                              { color: theme.colors.textSecondary },
                            ]}
                          >
                            {result?.status === 'failed' ? result.message : null}
                          </Text>
                        </View>
                      </View>
                    );
                  }
                  return (
                    <Pressable
                      key={key}
                      accessibilityRole="checkbox"
                      accessibilityLabel={person.title}
                      accessibilityHint={person.subtitle}
                      accessibilityState={{ checked, disabled }}
                      disabled={disabled}
                      style={({ pressed }) => [
                        styles.tile,
                        { width: `${100 / columns}%` as `${number}%` },
                        pressed && styles.pressed,
                      ]}
                      onPress={() =>
                        setSelected(current => {
                          if (pending.current) return current;
                          if (
                            current.some(
                              entry => recipientKey(entry.target) === key,
                            )
                          ) {
                            return current.filter(
                              entry => recipientKey(entry.target) !== key,
                            );
                          }
                          return current.length < MAX_RECIPIENTS
                            ? [...current, person]
                            : current;
                        })
                      }
                    >
                      <View
                        style={[
                          styles.avatar,
                          {
                            borderColor: checked
                              ? theme.colors.primary
                              : theme.colors.borderSoft,
                            backgroundColor: checked
                              ? theme.colors.primarySoft
                              : theme.colors.surfaceSecondary,
                          },
                        ]}
                      >
                        {avatar}
                        {checked ? (
                          <View
                            style={[
                              styles.selection,
                              {
                                backgroundColor: theme.colors.primary,
                                borderColor: theme.colors.backgroundElevated,
                              },
                            ]}
                          >
                            <AppIcon
                              name="check"
                              size={12}
                              color={theme.colors.textInverse}
                            />
                          </View>
                        ) : null}
                      </View>
                      <Text
                        numberOfLines={2}
                        style={[
                          theme.typography.bodyBold,
                          styles.tileLabel,
                          { color: theme.colors.textPrimary },
                        ]}
                      >
                        {person.title}
                      </Text>
                      {person.subtitle ? (
                        <Text
                          numberOfLines={1}
                          style={[
                            theme.typography.caption,
                            styles.tileLabel,
                            { color: theme.colors.textSecondary },
                          ]}
                        >
                          {person.subtitle}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            )}
            ListEmptyComponent={
              loading ? (
                <ActivityIndicator
                  style={styles.status}
                  color={theme.colors.primary}
                />
              ) : (
                <Text
                  style={[
                    theme.typography.body,
                    styles.status,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  {!viewer
                    ? 'Sign in to send through Knock.'
                    : lookupFailed
                    ? 'Some chats could not load.'
                    : term
                    ? 'No matching recipients.'
                    : 'No eligible chats yet.'}
                </Text>
              )
            }
            ListFooterComponent={
              lookupFailed ? (
                <Button
                  variant="ghost"
                  title="Retry loading chats"
                  onPress={() => {
                    if (directory.isError) void directory.refetch();
                    if (recentDirectory.isError) void recentDirectory.refetch();
                    if (recents.isError) void recents.refetch();
                    if (inbox.isError) void inbox.refetch();
                  }}
                />
              ) : null
            }
          />
          <View
            style={[styles.footer, { borderColor: theme.colors.borderSoft }]}
          >
            {!results && viewer && selected.length > 0 ? (
              <TextInput
                accessibilityLabel="Add an optional message"
                placeholder="Add a message (optional)"
                placeholderTextColor={theme.colors.textSecondary}
                value={caption}
                onChangeText={setCaption}
                editable={!sending}
                maxLength={5000}
                multiline
                style={[
                  theme.typography.body,
                  styles.caption,
                  {
                    color: theme.colors.textPrimary,
                    backgroundColor: theme.colors.surfaceSecondary,
                    borderRadius: theme.radius.md,
                  },
                ]}
              />
            ) : null}
            {!results && selected.length ? (
              <Text
                accessibilityLiveRegion="polite"
                style={[
                  theme.typography.caption,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {selected.length} of {MAX_RECIPIENTS} selected
              </Text>
            ) : null}
            {actionError ? (
              <Text
                accessibilityRole="alert"
                style={[
                  theme.typography.bodySmall,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {actionError}
              </Text>
            ) : null}
            {feedback ? (
              <Text
                accessibilityLiveRegion="polite"
                style={[
                  theme.typography.caption,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {feedback}
              </Text>
            ) : null}
            {results ? (
              unsent.length > 0 && (
                <Button
                  title="Retry failed sends"
                  loading={sending}
                  onPress={() => {
                    void send();
                  }}
                />
              )
            ) : (
              <>
                {selected.length > 0 ? (
                  <Button
                    title="Send"
                    icon="send"
                    disabled={!selected.length || !viewer}
                    loading={sending}
                    onPress={() => {
                      void send();
                    }}
                  />
                ) : null}
                {destinations.length ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={styles.destinationRow}
                  >
                    {destinations.map(({ label, icon, accent, action }) => (
                      <Pressable
                        key={label}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        accessibilityState={{ disabled: sending }}
                        disabled={sending}
                        onPress={action}
                        style={({ pressed }) => [
                          styles.destination,
                          (pressed || sending) && styles.pressed,
                        ]}
                      >
                        <View
                          style={[
                            styles.destinationIcon,
                            {
                              backgroundColor:
                                accent ?? theme.colors.primarySoft,
                            },
                          ]}
                        >
                          <AppIcon
                            name={icon}
                            size={22}
                            color={accent ? '#fff' : theme.colors.primary}
                          />
                        </View>
                        <Text
                          style={[
                            theme.typography.caption,
                            styles.destinationText,
                            { color: theme.colors.textPrimary },
                          ]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : null}
              </>
            )}
          </View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modal: { flex: 1, justifyContent: 'flex-end', backgroundColor: glassTokens.scrim },
  sheet: {
    height: '73%',
    maxHeight: 760,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    borderTopLeftRadius: glassTokens.radius.sheet,
    borderTopRightRadius: glassTokens.radius.sheet,
    overflow: 'hidden',
  },
  controls: { paddingHorizontal: 16, paddingTop: 16, gap: 12 },
  grabber: { alignSelf: 'center', height: 4, width: 36, borderRadius: 2 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, minWidth: 0, gap: 2 },
  list: { flex: 1 },
  sectionTitle: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4 },
  resultRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 12,
  },
  gridRow: { flexDirection: 'row', paddingHorizontal: 8 },
  tile: {
    minHeight: 92,
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 8,
    gap: 4,
  },
  tileLabel: { textAlign: 'center' },
  avatar: {
    width: 62,
    height: 62,
    borderWidth: 1.5,
    borderRadius: 31,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  selection: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 22,
    height: 22,
    borderWidth: 1.5,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
  status: { margin: 16 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, gap: 8, padding: 12 },
  destinationRow: { gap: 8, paddingBottom: 2 },
  destination: { width: 84, minHeight: 64, alignItems: 'center', gap: 6 },
  destinationIcon: {
    width: 44,
    height: 44,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  destinationText: { textAlign: 'center' },
  caption: { minHeight: 44, maxHeight: 100, padding: 10 },
});
