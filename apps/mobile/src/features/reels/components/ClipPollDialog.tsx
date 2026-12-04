import React from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiRequest, getApiToken } from '@/shared/api/client';
import type { ContentViewerProfile } from '@/shared/api/contentEngagement';
import { Button } from '@/shared/components/Button';
import { AppIcon } from '@/shared/components/AppIcon';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { readStoredSession } from '@/shared/services/auth/authService';
import { glassTokens } from '@/shared/theme/glassTokens';
import type { ReelItem } from '@/shared/types';

type PollResult = {
  counts: number[];
  viewerChoice: number | null;
};

type Props = {
  postId: string;
  poll?: NonNullable<ReelItem['clipSettings']>['poll'];
  viewer?: ContentViewerProfile;
  onClose: () => void;
};

export function ClipPollDialog({ postId, poll, viewer, onClose }: Props) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const client = useQueryClient();
  const account = readStoredSession()?.user.id;
  const token = getApiToken();
  const queryKey = ['clip-poll', account, postId, viewer?.type, viewer?.id] as const;
  const query = new URLSearchParams();
  if (viewer) {
    query.set('viewerProfileType', viewer.type);
    query.set('viewerProfileId', viewer.id);
  }
  const path = `/v1/content/posts/${encodeURIComponent(postId)}/poll${viewer ? `?${query}` : ''}`;
  const results = useQuery({
    queryKey,
    queryFn: ({ signal }) => apiRequest<PollResult>(path, { signal }),
    enabled: Boolean(poll && token),
    staleTime: 0,
    retry: false,
  });
  const vote = useMutation({
    mutationFn: (choice: number | null) =>
      apiRequest<PollResult>(path, { method: 'PUT', body: JSON.stringify({ choice }) }),
    onMutate: () => client.cancelQueries({ queryKey, exact: true }),
    onSuccess: result => {
      if (getApiToken() === token) client.setQueryData(queryKey, result);
    },
  });

  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.overlay, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
        <View style={styles.panel} accessibilityViewIsModal onAccessibilityEscape={onClose}>
          <GlassBackdrop variant="sheet" />
          <ScrollView bounces={false} contentContainerStyle={styles.content}>
            <View style={styles.header}>
              <Text accessibilityRole="header" style={[theme.typography.title, styles.heading, { color: theme.colors.textPrimary }]}>
                {poll?.question ?? 'Poll unavailable'}
              </Text>
              <IconButton name="close" accessibilityLabel="Close poll" onPress={onClose} />
            </View>
            {poll && !token ? (
              <Text style={{ color: theme.colors.textSecondary }}>Sign in to vote.</Text>
            ) : results.isLoading ? (
              <ActivityIndicator accessibilityLabel="Loading poll" color={theme.colors.primary} />
            ) : results.isError ? (
              <Button title="Retry loading poll" variant="secondary" onPress={() => { void results.refetch(); }} />
            ) : poll && results.data ? (
              <View style={styles.options}>
                {poll.options.map((option, index) => {
                  const selected = results.data?.viewerChoice === index;
                  const count = results.data?.counts[index] ?? 0;
                  const countLabel = `${count} ${count === 1 ? 'vote' : 'votes'}`;
                  return (
                    <PressableScale
                      key={index}
                      accessibilityLabel={`${option}, ${countLabel}`}
                      accessibilityState={{ selected, disabled: vote.isPending }}
                      disabled={vote.isPending}
                      onPress={() => vote.mutate(selected ? null : index)}
                      style={[styles.option, { backgroundColor: selected ? theme.colors.primarySoft : theme.colors.surfaceSecondary }]}
                    >
                      {selected ? <AppIcon name="check" size={18} color={theme.colors.primary} /> : null}
                      <Text style={[theme.typography.bodyBold, styles.heading, { color: theme.colors.textPrimary }]}>
                        {option}
                      </Text>
                      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>{countLabel}</Text>
                    </PressableScale>
                  );
                })}
                {vote.isError ? (
                  <Text accessibilityRole="alert" style={{ color: theme.colors.textPrimary }}>Could not save your vote. Try again.</Text>
                ) : null}
              </View>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20, backgroundColor: glassTokens.scrim },
  panel: { flexShrink: 1, width: '100%', maxWidth: 420, borderRadius: glassTokens.radius.sheet, overflow: 'hidden' },
  content: { padding: 16, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heading: { flex: 1 },
  options: { gap: 8 },
  option: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
});
