import React, { useState } from 'react';
import { Modal, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Button } from '@/shared/components/Button';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import { KeyboardAwareScrollView as ScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { useChallengesQuery, useCreateChallengeMutation, type ChallengeDraft } from '@/shared/api/challengeHooks';

const empty: ChallengeDraft = { title: '', description: '', category: '', location: '', rules: '', startDate: '', endDate: '' };
const fields: { key: keyof ChallengeDraft; label: string; placeholder: string; multiline?: boolean }[] = [
  { key: 'title', label: 'Challenge title', placeholder: 'Challenge title' },
  { key: 'description', label: 'Description', placeholder: 'Describe the challenge', multiline: true },
  { key: 'category', label: 'Sport or category', placeholder: 'Sport or category' },
  { key: 'location', label: 'Location (optional)', placeholder: 'Location' },
  { key: 'rules', label: 'Rules', placeholder: 'Challenge rules', multiline: true },
  { key: 'startDate', label: 'Start date', placeholder: 'YYYY-MM-DD' },
  { key: 'endDate', label: 'End date', placeholder: 'YYYY-MM-DD' },
];
export function ChallengeSubmissions() {
  const theme = useTheme();
  const { user, logout } = useAuth();
  const navigation = useNavigation<any>();
  const signedIn = Boolean(user && user.id !== 'temporary-guest');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ChallengeDraft>(empty);
  const query = useChallengesQuery();
  const submit = useCreateChallengeMutation();
  const inputStyle = [styles.input, { color: theme.colors.textPrimary, borderColor: theme.colors.border, backgroundColor: theme.colors.surface }];
  return <View style={{ gap: 12 }}>
    <Button title="Post Challenge" onPress={() => setOpen(true)} />
    {!signedIn ? <Text style={{ color: theme.colors.textSecondary }}>Sign in to see and post community challenges.</Text> : null}
    {query.isLoading && signedIn ? <Text style={{ color: theme.colors.textSecondary }}>Loading community challenges…</Text> : null}
    {query.isError ? <><Text accessibilityRole="alert" style={{ color: theme.colors.error }}>Could not load community challenges.</Text><Button title="Retry" variant="secondary" onPress={() => void query.refetch()} /></> : null}
    {query.data?.challenges.map(item => <View key={item.id} style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
      {item.reviewStatus === 'pending_review' ? <Text style={{ color: theme.colors.warning, fontWeight: '700' }}>Pending admin approval</Text> : null}
      <Text style={[theme.typography.section, { color: theme.colors.textPrimary }]}>{item.title}</Text>
      <Text style={{ color: theme.colors.textSecondary }}>{item.category} · {item.startDate} – {item.endDate}</Text>
      <Text style={{ color: theme.colors.textSecondary }}>By {item.creatorName}{item.location ? ` · ${item.location}` : ''}</Text>
      <Text style={{ color: theme.colors.textPrimary }}>{item.description}</Text>
      <Text style={{ color: theme.colors.textSecondary }}>Rules: {item.rules}</Text>
      {item.reviewStatus === 'approved' ? <>
        <Text style={{ color: theme.colors.textSecondary }}>{item.participantCount} {item.participantCount === 1 ? 'participant' : 'participants'}</Text>
        <Button title={item.participating ? 'Participating' : 'Participate'} variant="secondary" disabled={item.participating} onPress={() => navigation.navigate('ChallengeParticipate', { challengeId: item.id })} />
      </> : null}
    </View>)}
    <Modal visible={open} animationType="slide" onRequestClose={() => { if (!submit.isPending) setOpen(false); }}>
      <ScrollView contentContainerStyle={[styles.form, { backgroundColor: theme.colors.background }]} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={[theme.typography.section, { color: theme.colors.textPrimary }]}>Post Challenge</Text>
        {!signedIn ? <><Text style={{ color: theme.colors.textSecondary }}>Sign in to post a challenge.</Text><Button title="Sign in" onPress={() => void logout()} /></> : <>
          <Text style={{ color: theme.colors.textSecondary }}>Your challenge will be visible to you while it is pending admin approval. Everyone can see it after approval.</Text>
          {fields.map(field => <View key={field.key} style={{ gap: 6 }}><Text style={{ color: theme.colors.textPrimary }}>{field.label}</Text><TextInput accessibilityLabel={field.label} value={draft[field.key]} onChangeText={value => setDraft(current => ({ ...current, [field.key]: value }))} editable={!submit.isPending} placeholder={field.placeholder} placeholderTextColor={theme.colors.textTertiary} multiline={field.multiline} maxLength={field.key === 'description' ? 3000 : field.key === 'rules' ? 2000 : 200} style={[...inputStyle, field.multiline && { minHeight: 100, textAlignVertical: 'top' }]} /></View>)}
          {submit.isError ? <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{submit.error instanceof Error ? submit.error.message : 'Could not post challenge. Please check your entries and try again.'}</Text> : null}
          <Button title="Submit for approval" loading={submit.isPending} disabled={submit.isPending} onPress={() => submit.mutate(draft, { onSuccess: () => { setOpen(false); setDraft(empty); } })} />
        </>}
        <Button title="Cancel" variant="secondary" disabled={submit.isPending} onPress={() => setOpen(false)} />
      </ScrollView>
    </Modal>
  </View>;
}
const styles = StyleSheet.create({ card: { borderWidth: 1, borderRadius: 12, padding: 14, gap: 7 }, input: { borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 16, minHeight: 48 }, form: { padding: 20, gap: 14, flexGrow: 1 } });
