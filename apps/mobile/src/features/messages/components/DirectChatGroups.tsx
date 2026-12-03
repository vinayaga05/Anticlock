import React, { useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type {
  GroupInbox,
  GroupProfile,
  GroupProfileRef,
  GroupSummary,
} from '@anticlock/contracts';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import {
  groupChatClient,
  groupErrorMessage,
  groupMediaSource,
  profileKey,
} from '../groupChatClient';
import { groupChatKeys, useGroupInbox } from '../groupInbox';
import { GroupAvatar, GroupButton, groupDisplayName } from './GroupChatUI';

type Props = {
  viewer: GroupProfileRef | null;
  peer: GroupProfile | null;
  onOpenGroup: (groupId: string) => void;
  onCreateGroup: () => void;
};

export function DirectChatGroups(props: Props) {
  const { viewer, peer } = props;
  if (!viewer || !peer || profileKey(viewer) === profileKey(peer)) return null;
  return (
    <GroupOptions
      key={`${profileKey(viewer)}|${profileKey(peer)}`}
      {...props}
      viewer={viewer}
      peer={peer}
    />
  );
}

function GroupOptions({
  viewer,
  peer,
  onOpenGroup,
  onCreateGroup,
}: Props & {
  viewer: GroupProfileRef;
  peer: GroupProfile;
}) {
  const { colors, typography, radius } = useTheme();
  const inbox = useGroupInbox(viewer);
  const query = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(
    null,
  );
  const request = useRef(false);
  const peerKey = profileKey(peer);
  const isMember = (group: GroupSummary) =>
    group.members.some(member => profileKey(member.profile) === peerKey);
  const groups = inbox.data?.groups ?? [];
  const common = groups.filter(isMember);
  const limit = inbox.data?.memberLimit ?? 0;
  const eligible = groups.filter(
    group =>
      group.role === 'admin' &&
      !isMember(group) &&
      group.members.length + group.pendingInvites.length < limit &&
      !group.pendingInvites.some(
        invite => profileKey(invite.profile) === peerKey,
      ),
  );
  const heading = !inbox.data
    ? 'Groups in common'
    : `${common.length} ${common.length === 1 ? 'group' : 'groups'} in common`;

  async function addToGroup(group: GroupSummary) {
    if (request.current) return;
    request.current = true;
    setPending(group.id);
    setStatus(null);
    const inboxKey = groupChatKeys.inbox(viewer);
    try {
      const result = await groupChatClient.manage(group.id, viewer, {
        action: 'invite',
        participants: [{ id: peer.id, type: peer.type }],
      });
      const updated = result.group;
      if (!updated) throw new Error('This group is no longer available.');
      const added = isMember(updated);
      const invited = updated.pendingInvites.some(
        invite => profileKey(invite.profile) === peerKey,
      );
      if (!added && !invited)
        throw new Error('Could not confirm that this person was added.');
      await query.cancelQueries({ queryKey: inboxKey });
      query.setQueryData<GroupInbox>(
        inboxKey,
        current =>
          current && {
            ...current,
            groups: current.groups.map(item =>
              item.id === group.id ? updated : item,
            ),
          },
      );
      setChoosing(false);
      setStatus({
        text: added
          ? `${peer.displayName} was added to the group.`
          : `An invitation was sent to ${peer.displayName}.`,
        error: false,
      });
    } catch (error) {
      setStatus({ text: groupErrorMessage(error), error: true });
    } finally {
      void query.invalidateQueries({ queryKey: groupChatKeys.profile(viewer) });
      request.current = false;
      setPending(null);
    }
  }

  function groupRow(
    group: GroupSummary,
    onPress: () => void,
    inviting: boolean,
  ) {
    const members = group.members.map(member => member.profile);
    const others = members.filter(
      member => profileKey(member) !== profileKey(viewer),
    );
    const name = groupDisplayName(group.name, others);
    const photo = group.photo
      ? groupMediaSource(viewer, group.id, group.photo.id)
      : undefined;
    return (
      <PressableScale
        key={group.id}
        style={[styles.groupRow, { borderTopColor: colors.borderSoft }]}
        onPress={onPress}
        disabled={inviting && pending !== null}
        accessibilityLabel={
          inviting ? `Add ${peer.displayName} to ${name}` : `Open group ${name}`
        }
        accessibilityState={{
          disabled: inviting && pending !== null,
          busy: inviting && pending === group.id,
        }}
      >
        <GroupAvatar members={others} photoSource={photo} size={40} />
        <View style={styles.name}>
          <Text
            numberOfLines={2}
            style={[typography.label, { color: colors.textPrimary }]}
          >
            {name}
          </Text>
          <Text
            numberOfLines={1}
            style={[typography.caption, { color: colors.textSecondary }]}
          >
            {members.length} members
          </Text>
        </View>
        {inviting && pending === group.id ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <AppIcon
            name={inviting ? 'plus' : 'chevron-right'}
            size={19}
            color={colors.primary}
          />
        )}
      </PressableScale>
    );
  }

  return (
    <View style={styles.section}>
      <Text
        accessibilityRole="header"
        style={[typography.section, { color: colors.textPrimary }]}
      >
        {heading}
      </Text>
      <View
        style={[
          styles.card,
          {
            borderRadius: radius.lg,
            backgroundColor: colors.surface,
            borderColor: colors.borderSoft,
          },
        ]}
      >
        {inbox.isLoading ? (
          <ActivityIndicator style={styles.feedback} color={colors.primary} />
        ) : null}
        {inbox.isError ? (
          <View style={styles.feedback}>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              Could not load groups.
            </Text>
            <GroupButton title="Retry" onPress={() => void inbox.refetch()} />
          </View>
        ) : null}
        {inbox.data && !inbox.isError ? (
          <>
            <View style={styles.buttons}>
              {inbox.data.canCreate ? (
                <GroupButton
                  title={`Create group with ${peer.displayName}`}
                  icon="plus"
                  onPress={onCreateGroup}
                />
              ) : null}
              <GroupButton
                title={choosing ? 'Cancel' : 'Add to group'}
                icon={choosing ? 'x' : 'users'}
                disabled={pending !== null}
                onPress={() => {
                  setChoosing(value => !value);
                  setStatus(null);
                }}
              />
            </View>
            {choosing ? (
              <>
                <Text
                  style={[
                    typography.caption,
                    styles.pickerLabel,
                    { color: colors.textSecondary },
                  ]}
                >
                  {eligible.length
                    ? 'Choose a group you manage'
                    : 'No available groups you manage. Groups already shared, full, or with a pending invite are excluded.'}
                </Text>
                {eligible.map(group =>
                  groupRow(group, () => void addToGroup(group), true),
                )}
              </>
            ) : (
              common.map(group =>
                groupRow(group, () => onOpenGroup(group.id), false),
              )
            )}
          </>
        ) : null}
        {status ? (
          <Text
            accessibilityLiveRegion="polite"
            style={[
              typography.body,
              styles.pickerLabel,
              { color: status.error ? colors.error : colors.textPrimary },
            ]}
          >
            {status.text}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10 },
  card: { borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  buttons: { padding: 12, gap: 8 },
  feedback: { margin: 12, gap: 8 },
  pickerLabel: { paddingHorizontal: 14, paddingVertical: 10 },
  groupRow: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  name: { flex: 1, minWidth: 0 },
});
