import React from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  projectPilotServiceDetails,
  type ProviderServiceWorkflowSnapshot,
} from '@anticlock/contracts';
import {
  PilotServicePresentation,
  pilotServiceActionLabel,
} from '@/features/business-profile/components/PilotServicePresentation';
import { parseNumberInput, selectedPilotServiceModes, validateField } from '@/features/provider-onboarding/utils/formValues';
import { Button } from '@/shared/components/Button';
import { useTheme } from '@/shared/hooks/useTheme';

type Props = {
  workflow: ProviderServiceWorkflowSnapshot;
  values: Record<string, unknown>;
  categoryName: string;
  onClose: () => void;
};

export function ProviderServicePreview({ workflow, values, categoryName, onClose }: Props) {
  const theme = useTheme();
  const modes = selectedPilotServiceModes(workflow.schema, values);
  const draftNumber = (key: string) => {
    const field = workflow.schema.fields.find(item => item.key === key);
    return field && !validateField(field, values[key], { pilot: true })
      ? parseNumberInput(values[key])
      : null;
  };
  const price = draftNumber('services.pricingStartsAt');
  const durationMinutes = draftNumber('services.durationMinutes');
  const details = projectPilotServiceDetails(workflow.categoryId, values, { price, modes, allowIncomplete: true });
  const name = typeof values['basic.providerName'] === 'string' ? values['basic.providerName'].trim() : '';
  const location = modes.includes('center')
    ? [values['location.area'], values['location.city']]
      .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
      .map(value => value.trim())
      .join(', ')
    : '';
  return (
    <Modal onRequestClose={onClose}>
      <SafeAreaView
        accessibilityViewIsModal
        style={[styles.root, { backgroundColor: theme.colors.background }]}
      >
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[theme.typography.title, styles.title, { color: theme.colors.textPrimary }]}>
            Customer preview
          </Text>
          <Button variant="icon" icon="x" accessibilityLabel="Close customer preview" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.borderSoft }]}>
            <Text style={[theme.typography.title, { color: theme.colors.textPrimary }]}>{name || categoryName}</Text>
            {name ? <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>{categoryName}</Text> : null}
            {location ? <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>{location}</Text> : null}
            {details ? (
              <>
                <PilotServicePresentation details={details} price={price} durationMinutes={durationMinutes} modes={modes} />
                <Button title={pilotServiceActionLabel(details)} disabled />
              </>
            ) : null}
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingVertical: 12 },
  title: { flex: 1 },
  content: { padding: 20 },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, gap: 12, padding: 16 },
});
