import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useReducedMotion } from 'react-native-reanimated';
import type { GroupProfile, GroupProfileRef } from '@anticlock/contracts';
import {
  useProfileSearch,
  type ProfileSearchItem,
} from '@/shared/api/profileSearch';
import { ApiError } from '@/shared/api/client';
import {
  createOrGetChannel,
  type CreateChannelResponse,
} from '@/shared/api/messagesClient';
import { AppIcon } from '@/shared/components/AppIcon';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { SearchBar } from '@/shared/components/SearchBar';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useReferralOffer } from '@/features/referrals/api';

type Props = {
  viewer: GroupProfileRef | null;
  recent: GroupProfile[];
  directAvailable: boolean;
  canCreateGroup?: boolean;
  onClose: () => void;
  onNewGroup: () => void;
  referralUserId?: string;
  onInviteFriends: () => void;
  onOpenDirect: (conversation: CreateChannelResponse) => void;
};

const profileKey = ({ type, id }: GroupProfileRef) => `${type}:${id}`;

export function NewChatSheet({
  viewer,
  recent,
  directAvailable,
  canCreateGroup,
  onClose,
  onNewGroup,
  referralUserId,
  onInviteFriends,
  onOpenDirect,
}: Props) {
  const theme = useTheme();
  const referral = useReferralOffer(referralUserId).data;
  const reduceMotion = useReducedMotion();
  const [search, setSearch] = useState('');
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState('');
  const mounted = useRef(true);
  const pending = useRef(false);
  const searching = Boolean(search.trim().replace(/^@+/, ''));

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const directory = useProfileSearch(search, viewer, { purpose: 'direct' });
  const recentLookup = useProfileSearch('', viewer, {
    purpose: 'direct',
    profiles: recent,
    enabled: !searching,
  });
  const allowed = new Map(
    (recentLookup.data?.items ?? []).map(person => [
      profileKey(person),
      person,
    ]),
  );
  const recentPeople = searching
    ? []
    : recent.flatMap(person => {
        const eligible = allowed.get(profileKey(person));
        return eligible ? [eligible] : [];
      });
  const recentKeys = new Set(recentPeople.map(profileKey));
  const people = (directory.data?.items ?? []).filter(
    person => !recentKeys.has(profileKey(person)),
  );
  const sections = [
    { title: 'Recent chats', data: recentPeople },
    { title: searching ? 'Search results' : 'People on Knock', data: people },
  ].filter(section => section.data.length);
  const canStartGroup = Boolean(viewer && canCreateGroup !== false);

  const startConversation = async (person: ProfileSearchItem) => {
    if (!viewer || !directAvailable || pending.current) return;
    pending.current = true;
    setOpening(profileKey(person));
    setOpenError('');
    try {
      const conversation = await createOrGetChannel(
        { id: person.id, type: person.type },
        viewer,
      );
      if (mounted.current) onOpenDirect(conversation);
    } catch (cause) {
      if (mounted.current)
        setOpenError(
          cause instanceof ApiError
            ? cause.message
            : 'Could not open the chat. Tap the person to retry.',
        );
    } finally {
      pending.current = false;
      if (mounted.current) setOpening(null);
    }
  };

  const status = !viewer
    ? 'Sign in to start a chat.'
    : !directAvailable
    ? 'Direct messages are currently unavailable.'
    : !directory.isLoading && !directory.isError && !sections.length
    ? searching
      ? 'No matching people'
      : 'No eligible people yet. You can start a direct chat after either profile accepts a follow.'
    : undefined;

  return (
    <Modal
      visible
      transparent
      animationType={reduceMotion ? 'none' : 'slide'}
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.modal, { backgroundColor: theme.colors.overlay }]}
      >
        <Pressable
          onPress={onClose}
          accessible={false}
          importantForAccessibility="no"
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView
          accessibilityViewIsModal
          edges={['bottom', 'left', 'right']}
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surfaceSecondary,
              borderTopLeftRadius: theme.radius.xl,
              borderTopRightRadius: theme.radius.xl,
            },
          ]}
        >
          <View style={styles.controls}>
            <View
              style={[styles.handle, { backgroundColor: theme.colors.border }]}
            />
            <View style={styles.titleRow}>
              <Text
                accessibilityRole="header"
                style={[
                  theme.typography.section,
                  styles.title,
                  { color: theme.colors.textPrimary },
                ]}
              >
                New chat
              </Text>
              <IconButton
                name="x"
                variant="plain"
                accessibilityLabel="Close new chat"
                onPress={onClose}
              />
            </View>
            <SearchBar
              placeholder="Name or @username"
              emphasized={false}
              showVoiceControls={false}
              value={search}
              onChangeText={setSearch}
            />
            <PressableScale
              accessibilityLabel={
                canStartGroup
                  ? 'New group'
                  : 'New group, unavailable for this profile'
              }
              accessibilityState={{
                disabled: !canStartGroup || opening !== null,
              }}
              disabled={!canStartGroup || opening !== null}
              onPress={onNewGroup}
              style={[
                styles.newGroup,
                {
                  backgroundColor: theme.colors.surface,
                  borderRadius: theme.radius.lg,
                },
              ]}
            >
              <View
                style={[
                  styles.groupIcon,
                  { backgroundColor: theme.colors.primarySoft },
                ]}
              >
                <AppIcon name="users" size={23} color={theme.colors.primary} />
              </View>
              <View style={styles.nameColumn}>
                <Text
                  style={[
                    theme.typography.bodyBold,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  New group
                </Text>
                <Text
                  style={[
                    theme.typography.bodySmall,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  {canStartGroup
                    ? 'Choose people to start a group'
                    : 'Unavailable for this profile'}
                </Text>
              </View>
              {canStartGroup ? (
                <AppIcon
                  name="chevron-right"
                  size={20}
                  color={theme.colors.textSecondary}
                />
              ) : null}
            </PressableScale>
            {referral?.enabled && referral.code && referral.inviteUrl ? (
              <PressableScale accessibilityLabel="Invite friends" onPress={onInviteFriends}
                style={[styles.newGroup, { backgroundColor: theme.colors.surface, borderRadius: theme.radius.lg }]}>
                <View style={[styles.groupIcon, { backgroundColor: theme.colors.primarySoft }]}>
                  <AppIcon name="user-plus" size={23} color={theme.colors.primary} />
                </View>
                <View style={styles.nameColumn}>
                  <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>Invite friends</Text>
                  <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>Share your Knock referral</Text>
                </View>
                <AppIcon name="chevron-right" size={20} color={theme.colors.textSecondary} />
              </PressableScale>
            ) : null}
            {openError ? (
              <Text
                accessibilityRole="alert"
                style={{ color: theme.colors.error }}
              >
                {openError}
              </Text>
            ) : null}
          </View>
          <SectionList
            sections={sections}
            keyExtractor={profileKey}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            stickySectionHeadersEnabled={false}
            contentContainerStyle={styles.directory}
            renderSectionHeader={({ section }) => (
              <Text
                accessibilityRole="header"
                style={[
                  theme.typography.bodyBold,
                  styles.section,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {section.title}
              </Text>
            )}
            renderItem={({ item, index, section }) => (
              <PressableScale
                accessibilityLabel={`Message ${item.displayName}`}
                accessibilityState={{
                  disabled: opening !== null || !directAvailable,
                  busy: opening === profileKey(item),
                }}
                disabled={opening !== null || !directAvailable}
                onPress={() => void startConversation(item)}
                style={[
                  styles.person,
                  {
                    backgroundColor: theme.colors.surface,
                    ...(index === 0
                      ? {
                          borderTopLeftRadius: theme.radius.lg,
                          borderTopRightRadius: theme.radius.lg,
                        }
                      : {}),
                    ...(index === section.data.length - 1
                      ? {
                          borderBottomLeftRadius: theme.radius.lg,
                          borderBottomRightRadius: theme.radius.lg,
                        }
                      : {}),
                  },
                ]}
              >
                <ProfileAvatar
                  plain
                  size={44}
                  name={item.displayName}
                  uri={item.avatarUrl}
                  business={item.type === 'business'}
                />
                <View
                  style={[
                    styles.nameColumn,
                    styles.personLabel,
                    index < section.data.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: theme.colors.borderSoft,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      theme.typography.bodyBold,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {item.displayName}
                  </Text>
                  {item.handle ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        theme.typography.bodySmall,
                        { color: theme.colors.textSecondary },
                      ]}
                    >
                      @{item.handle}
                    </Text>
                  ) : null}
                </View>
                {opening === profileKey(item) ? (
                  <ActivityIndicator color={theme.colors.primary} />
                ) : null}
              </PressableScale>
            )}
            ListFooterComponent={
              directory.isLoading ? (
                <ActivityIndicator
                  color={theme.colors.primary}
                  style={styles.feedback}
                />
              ) : directory.isError ? (
                <PressableScale
                  accessibilityLabel="Retry people search"
                  style={styles.feedback}
                  onPress={() => void directory.refetch()}
                >
                  <Text
                    style={[
                      theme.typography.bodySmall,
                      { color: theme.colors.primary, textAlign: 'center' },
                    ]}
                  >
                    Could not load people. Tap to retry.
                  </Text>
                </PressableScale>
              ) : status ? (
                <Text
                  style={[
                    theme.typography.bodySmall,
                    styles.feedback,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  {status}
                </Text>
              ) : null
            }
          />
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modal: { flex: 1, justifyContent: 'flex-end' },
  sheet: { flex: 1, marginTop: '18%', overflow: 'hidden' },
  controls: { paddingHorizontal: 16, paddingTop: 8, gap: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', paddingLeft: 48 },
  title: { flex: 1, textAlign: 'center' },
  handle: { alignSelf: 'center', borderRadius: 2, width: 36, height: 4 },
  newGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    padding: 12,
    marginTop: 4,
  },
  groupIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameColumn: { flex: 1, minWidth: 0, gap: 2 },
  directory: { paddingHorizontal: 16, paddingBottom: 16 },
  section: { marginTop: 16, marginBottom: 8, paddingHorizontal: 8 },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    minHeight: 60,
  },
  personLabel: {
    alignSelf: 'stretch',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  feedback: { paddingVertical: 16, minHeight: 48, textAlign: 'center' },
});
