import React, { useMemo, useState } from 'react';
import { SectionList, StyleSheet, Text, View } from 'react-native';
import type {
  ChatPoll,
  ChatPollVoter,
  GroupProfileRef,
} from '@anticlock/contracts';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { ChatDetailsSheet } from './ChatDetailsSheet';

type VoteSection = {
  key: string;
  option: string;
  count: number;
  visibleVoterCount: number;
  expanded: boolean;
  data: ChatPollVoter[];
};

const PREVIEW_VOTERS = 5;

function formatVoteTime(value?: string) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function ChatPollVotesSheet({
  poll,
  counts,
  votersByOption,
  viewer,
  onClose,
}: {
  poll: ChatPoll;
  counts: number[];
  votersByOption: ChatPollVoter[][];
  viewer: GroupProfileRef;
  onClose: () => void;
}) {
  const theme = useTheme();
  const primary = { color: theme.colors.textPrimary };
  const secondary = { color: theme.colors.textSecondary };
  const accent = { color: theme.colors.link };
  const [expandedOptions, setExpandedOptions] = useState<Set<string>>(() => new Set());
  const highestCount = Math.max(0, ...counts);
  const singleLeader = highestCount > 0 && counts.filter(count => count === highestCount).length === 1;
  const sections = useMemo<VoteSection[]>(
    () => poll.options.map((option, index) => {
      const voters = votersByOption[index] ?? [];
      const ownVote = voters.find(voter => voter.profile.id === viewer.id && voter.profile.type === viewer.type);
      const ordered = ownVote ? [ownVote, ...voters.filter(voter => voter !== ownVote)] : voters;
      const expanded = expandedOptions.has(option);
      return {
        key: option,
        option,
        count: counts[index] ?? 0,
        visibleVoterCount: voters.length,
        expanded,
        data: expanded ? ordered : ordered.slice(0, PREVIEW_VOTERS),
      };
    }),
    [counts, expandedOptions, poll.options, viewer.id, viewer.type, votersByOption],
  );

  function toggleOption(option: string) {
    setExpandedOptions(previous => {
      const next = new Set(previous);
      if (next.has(option)) next.delete(option);
      else next.add(option);
      return next;
    });
  }

  return (
    <ChatDetailsSheet title="Poll votes" onClose={onClose} scrollable={false}>
      <SectionList
        sections={sections}
        keyExtractor={({ profile }) => `${profile.type}:${profile.id}`}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={[styles.question, { backgroundColor: theme.colors.primarySoft }]}>
            <AppIcon name="chart-columns" size={23} color={theme.colors.link} />
            <Text accessibilityRole="header" style={[theme.typography.section, styles.label, primary]}>
              {poll.question}
            </Text>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View
            style={[
              styles.option,
              { borderBottomColor: theme.colors.borderSoft },
            ]}
          >
            <Text
              accessibilityRole="header"
              style={[theme.typography.bodyBold, styles.label, primary]}
            >
              {section.option}
            </Text>
            <View style={styles.optionResult}>
              {singleLeader && section.count === highestCount ? (
                <Text style={[theme.typography.caption, accent]}>Top choice</Text>
              ) : null}
              <Text style={[theme.typography.bodySmall, styles.count, secondary, { backgroundColor: theme.colors.surfaceMuted }]}>
                {section.count} {section.count === 1 ? 'vote' : 'votes'}
              </Text>
            </View>
          </View>
        )}
        renderItem={({ item: { profile, votedAt } }) => {
          const isViewer =
            viewer.id === profile.id && viewer.type === profile.type;
          const timestamp = formatVoteTime(votedAt);
          return (
            <View style={[styles.voterRow, { borderBottomColor: theme.colors.borderSoft }]}>
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <ProfileAvatar
                  plain
                  circular
                  name={profile.displayName}
                  uri={profile.avatarUrl}
                  size={38}
                />
              </View>
              <View style={styles.label}>
                <Text style={[theme.typography.body, primary]}>
                  {isViewer ? `${profile.displayName} (you)` : profile.displayName}
                </Text>
                {timestamp ? (
                  <Text accessibilityLabel={`Last vote update ${timestamp}`} style={[theme.typography.caption, secondary]}>
                    {timestamp}
                  </Text>
                ) : null}
              </View>
            </View>
          );
        }}
        renderSectionFooter={({ section }) => {
          const unavailable = section.count - section.visibleVoterCount;
          return (
            <View style={styles.optionFooter}>
              {section.visibleVoterCount > PREVIEW_VOTERS ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={section.expanded ? `Show fewer voters for ${section.option}` : `See all voters for ${section.option}`}
                  accessibilityState={{ expanded: section.expanded }}
                  onPress={() => toggleOption(section.option)}
                  style={styles.expand}
                >
                  <Text style={[theme.typography.bodyBold, accent]}>
                    {section.expanded ? 'Show fewer' : 'See all voters'}
                  </Text>
                  <View style={section.expanded ? styles.chevronUp : undefined}>
                    <AppIcon name="chevron-down" size={16} color={theme.colors.link} />
                  </View>
                </PressableScale>
              ) : null}
              {unavailable > 0 ? (
                <Text style={[theme.typography.caption, styles.unavailable, secondary]}>
                  {unavailable === 1 ? '1 voter profile unavailable' : `${unavailable} voter profiles unavailable`}
                </Text>
              ) : null}
            </View>
          );
        }}
      />
    </ChatDetailsSheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 24 },
  question: {
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 20,
  },
  option: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  optionResult: { alignItems: 'flex-end', gap: 3 },
  count: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  label: { flex: 1, minWidth: 0 },
  voterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 50,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  optionFooter: { minHeight: 18 },
  expand: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start' },
  chevronUp: { transform: [{ rotate: '180deg' }] },
  unavailable: { paddingVertical: 8 },
});
