import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  pilotServiceFactFields,
  type PilotServiceDetails,
  type ServiceMode,
} from '@anticlock/contracts';
import { useTheme } from '@/shared/hooks/useTheme';
import { businessPrice } from '../businessProfileModel';

const modeLabels: Record<ServiceMode, string> = {
  center: 'On-site',
  home: 'Home visit',
  online: 'Online',
};

export function pilotServiceActionLabel(details: PilotServiceDetails) {
  switch (details.templateId) {
    case 'doctor':
      return 'Book consultation';
    case 'physiotherapy':
      return 'Book session';
    case 'electrician':
      return 'Call for a quote';
    case 'tuition':
      return 'Enquire about tuition';
  }
}

export function pilotServicePriceLabel(
  details: PilotServiceDetails,
  price: number | null,
) {
  if (price === null)
    return details.action === 'contact' ? 'Price on request' : null;
  if (details.templateId === 'electrician')
    return `${businessPrice(price)} visit charge`;
  return details.pricingType === 'from'
    ? `From ${businessPrice(price)}`
    : businessPrice(price);
}

export function PilotServicePresentation({
  details,
  price,
  durationMinutes,
  modes,
}: {
  details: PilotServiceDetails;
  price: number | null;
  durationMinutes: number | null;
  modes: ServiceMode[];
}) {
  const theme = useTheme();
  const priceLabel = pilotServicePriceLabel(details, price);
  const summary = [
    priceLabel,
    durationMinutes ? `${durationMinutes} min` : null,
    ...modes.map(mode => modeLabels[mode]),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={styles.details}>
      {summary ? (
        <Text
          style={[
            theme.typography.bodyBold,
            { color: theme.colors.textPrimary },
          ]}
        >
          {summary}
        </Text>
      ) : null}
      {pilotServiceFactFields(details.templateId).map(field => {
        const key = field.key.slice('service.'.length);
        if (key === 'coverage' && !modes.includes('home')) return null;
        const value = details.facts[key];
        if (!value) return null;
        const label = key === 'feeBasis' ? 'Fee basis' : field.label;
        return (
          <View key={key} style={styles.fact}>
            <Text
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textSecondary },
              ]}
            >
              {label}
            </Text>
            <Text
              style={[
                theme.typography.body,
                { color: theme.colors.textPrimary },
              ]}
            >
              {field.options?.find(option => option.value === value)?.label ??
                value}
            </Text>
          </View>
        );
      })}
      {details.publicPhone ? (
        <View style={styles.fact}>
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            Business phone
          </Text>
          <Text
            style={[theme.typography.body, { color: theme.colors.textPrimary }]}
          >
            {details.publicPhone}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ details: { gap: 10 }, fact: { gap: 2 } });
