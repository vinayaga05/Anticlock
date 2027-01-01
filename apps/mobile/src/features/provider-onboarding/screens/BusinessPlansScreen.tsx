import React, { useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { BUSINESS_PLANS, BusinessPlanIdSchema, type BusinessPlanId } from '@anticlock/contracts';
import { formatPaise, usePaymentHistory, useStartPayment } from '@/features/payments/paymentApi';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';

// Card bounds in the supplied 1024 × 1536 artwork. Scale the hit targets with the image.
const cards = {
  starter: { top: 237, height: 421 },
  professional: { top: 670, height: 392 },
  enterprise: { top: 1074, height: 430 },
};

export function BusinessPlansScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, 'BusinessPlans'>>();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { colors, typography } = useTheme();
  const { user } = useAuth();
  const { applicationId, businessName } = params;
  const history = usePaymentHistory(user?.id, 'business_publication', applicationId);
  const startPayment = useStartPayment(user?.id);
  const starting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState<BusinessPlanId>();
  const latest = history.data?.[0];
  const active = latest && (latest.status === 'creating' || latest.status === 'pending')
    && new Date(latest.expiresAt).getTime() > Date.now();
  const resume = latest && (active || latest.status === 'captured');
  const selected = resume ? latest.businessPlanId : selection;
  const plan = selected && BUSINESS_PLANS[selected];

  const pay = async () => {
    if (starting.current || !selected) return;
    starting.current = true;
    setBusy(true);
    setError('');
    try {
      const checkout = await startPayment({ kind: 'business_publication', applicationId, planId: selected });
      if (checkout.status === 'expired') {
        setError('This checkout expired. Choose your plan again to retry.');
        await history.refetch();
        return;
      }
      navigation.replace('PaymentCheckout', {
        checkoutId: checkout.checkoutId, reviewedPaise: BUSINESS_PLANS[selected].amountPaise, autoOpen: true,
      });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not open payment. Please try again.');
      await history.refetch();
    } finally {
      starting.current = false;
      setBusy(false);
    }
  };

  return (
    <ScreenContainer scrollable padded={false} tabAware={false}>
      <View style={styles.artwork} accessibilityRole="radiogroup" accessibilityLabel="Business plans">
        <Image source={require('../../../../assets/business-plans.png')} accessible={false} style={styles.image} />
        {BusinessPlanIdSchema.options.map(id => {
          const item = BUSINESS_PLANS[id];
          const checked = selected === id;
          const disabled = busy || !!resume || history.isLoading;
          return (
            <Pressable
              key={id}
              accessibilityRole="radio"
              accessibilityLabel={`${item.name}, ${formatPaise(item.amountPaise)}. ${item.description}`}
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              onPress={() => { setSelection(id); setError(''); }}
              style={[
                styles.card,
                { top: `${cards[id].top / 1536 * 100}%`, height: `${cards[id].height / 1536 * 100}%` },
                checked && styles.selected,
              ]}
            >
              <View style={[styles.radio, checked && styles.checked]}>
                {checked ? <AppIcon name="check" color="#FFFFFF" size={18} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.footer}>
        <Text style={[typography.body, styles.name, { color: colors.textPrimary }]}>One-time payment for {businessName}</Text>
        {error ? <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text> : null}
        {history.isLoading ? <ActivityIndicator color={colors.primary} /> : resume ? (
          <Button
            title={active ? `Resume payment · ${formatPaise(latest.amountPaise)}` : 'View payment'}
            onPress={() => navigation.replace('PaymentCheckout', { checkoutId: latest.checkoutId })}
          />
        ) : (
          <Button
            title={plan ? `Pay ${formatPaise(plan.amountPaise)} · ${plan.name}` : 'Select a plan to continue'}
            disabled={!selected || busy}
            loading={busy}
            onPress={pay}
          />
        )}
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  artwork: { alignSelf: 'center', width: '100%', maxWidth: 520, aspectRatio: 1024 / 1536 },
  image: { width: '100%', height: '100%' },
  card: { position: 'absolute', left: '2.34%', right: '2.34%', borderRadius: 21, borderWidth: 3, borderColor: 'transparent' },
  selected: { borderColor: '#101944' },
  radio: { position: 'absolute', right: 8, top: 8, backgroundColor: '#FFF', borderRadius: 14, width: 26, height: 26,
    borderWidth: 2, borderColor: '#757B9D', alignItems: 'center', justifyContent: 'center' },
  checked: { backgroundColor: '#101944', borderColor: '#FFFFFF' },
  footer: { width: '100%', alignSelf: 'center', maxWidth: 520, paddingHorizontal: 16, paddingTop: 10, gap: 12 },
  name: { textAlign: 'center', fontWeight: '600' },
});
