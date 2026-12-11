import React, { type PropsWithChildren } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, type TextInputProps, View } from 'react-native';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { useTheme } from '@/shared/hooks/useTheme';

export const affiliateDisclosure = 'The influencer can earn a commission from eligible purchases. The seller funds the commission.';
export const dateLabel = (date: string) => new Date(date).toLocaleDateString('en-IN');
export const money = (paise: number) => new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
}).format(paise / 100);
export const readableStatus = (status: string) => status
  .replace(/_/g, ' ')
  .replace(/^./, letter => letter.toUpperCase());
export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Please try again.';

export function Page({ children }: PropsWithChildren) {
  return <ScreenContainer scrollable tabAware={false} contentStyle={styles.page}>{children}</ScreenContainer>;
}

export function Section({ title, children }: PropsWithChildren<{ title?: string }>) {
  const theme = useTheme();
  return (
    <Card style={styles.section}>
      {title ? <Text accessibilityRole="header" style={[theme.typography.section, { color: theme.colors.textPrimary }]}>{title}</Text> : null}
      {children}
    </Card>
  );
}

export function Copy({ children, strong = false }: PropsWithChildren<{ strong?: boolean }>) {
  const theme = useTheme();
  return (
    <Text style={[theme.typography.body, { color: strong ? theme.colors.textPrimary : theme.colors.textSecondary }, strong && styles.strong]}>
      {children}
    </Text>
  );
}

export function Field({ label, multiline, ...props }: TextInputProps & { label: string }) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Copy strong>{label}</Copy>
      <TextInput
        {...props}
        accessibilityLabel={label}
        multiline={multiline}
        placeholderTextColor={theme.colors.textTertiary}
        style={[
          theme.typography.body,
          styles.input,
          multiline && styles.multiline,
          { color: theme.colors.textPrimary, borderColor: theme.colors.border },
        ]}
      />
    </View>
  );
}

export function Notice({ message }: { message: string }) {
  const theme = useTheme();
  return <Text accessibilityLiveRegion="polite" style={[theme.typography.body, { color: theme.colors.error }]}>{message}</Text>;
}

export function QueryState({ loading, error, reload }: { loading?: boolean; error?: unknown; reload: () => void }) {
  const theme = useTheme();
  if (loading) return <ActivityIndicator size="large" color={theme.colors.primary} accessibilityLabel="Loading" />;
  if (!error) return null;
  return (
    <Section>
      <Notice message={errorMessage(error)} />
      <Button title="Try again" variant="secondary" onPress={reload} />
    </Section>
  );
}

export function Disclosure({ detail = affiliateDisclosure }: { detail?: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.disclosure, { backgroundColor: theme.colors.primarySoft }]}>
      <Text style={[styles.strong, { color: theme.colors.primaryMuted }]}>Affiliate</Text>
      <Copy>{detail.replace(/^Affiliate\s*·\s*/i, '')}</Copy>
    </View>
  );
}

export const influencerStyles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  media: { width: '100%', aspectRatio: 1.25, borderRadius: 16, overflow: 'hidden', backgroundColor: '#171717' },
  avatar: { width: 72, height: 72, borderRadius: 36 },
});

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  section: { gap: 12 },
  strong: { fontWeight: '700' },
  field: { gap: 5 },
  input: { borderRadius: 12, borderWidth: 1, padding: 12, minHeight: 48 },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  disclosure: { borderRadius: 12, padding: 12, gap: 4 },
});
