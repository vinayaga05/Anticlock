import { track } from '@/shared/analytics';
import React from 'react';
import { Alert, StyleSheet, Text, TextInput } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { HealthScreenShell } from '@/shared/components/HealthScreenShell';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { LocationBar } from '@/shared/components/LocationBar';
import { ModeTabs } from '@/shared/components/ModeTabs';
import {
  SchedulePicker,
  useScheduleState,
} from '@/shared/components/SchedulePicker';
import { Button } from '@/shared/components/Button';
import { LocationPickerButton } from '@/shared/location/LocationPickerButton';
import { addressInArea, locationLabel } from '@/shared/location/locationLabel';
import type { LocationSelection } from '@/shared/location/locationData';
import { Glass } from '@/shared/components/Glass';
import { useTheme } from '@/shared/hooks/useTheme';
import { healthTheme } from '@/shared/theme/healthTheme';
import { RootStackParamList } from '@/shared/navigation/types';
import { ServiceMode } from '@/shared/types';
import { isBookingCreditError, useBookingCredits, useCreateBookingMutation } from '@/shared/api/bookingHooks';
import { useAuth } from '@/shared/context/AuthProvider';
import { BookingCredits } from '../components/BookingCredits';
import { isApiEnabled } from '@/shared/api/config';
import { scheduleToIso } from '@/shared/utils/bookingDates';
import { usePaymentAvailability, useStartPayment } from '@/features/payments/paymentApi';
import type { CreateBookingRequest } from '@anticlock/contracts';

export { scheduleToIso };

const HEALTH_KINDS = new Set(['doctor', 'lab', 'appointment']);

export function ScheduleScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const route = useRoute<RouteProp<RootStackParamList, 'Schedule'>>();
  const { kind, title, fee, providerId, categoryId } = route.params;
  const createBooking = useCreateBookingMutation();
  const { user } = useAuth();
  const paymentAvailability = usePaymentAvailability(user?.id);
  const startPayment = useStartPayment(user?.id);
  const openingPayment = React.useRef(false);
  React.useEffect(() => {
    if (providerId && categoryId && isApiEnabled) track('booking_start', { surface: 'needs' });
  }, [categoryId, providerId]);
  const [preparing, setPreparing] = React.useState(false);
  const isHealth = HEALTH_KINDS.has(kind);
  const [mode, setMode] = React.useState<ServiceMode>('center');
  const useRazorpay = mode !== 'online' && (paymentAvailability.data?.booking ?? true);
  const [notes, setNotes] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [visitArea, setVisitArea] = React.useState<LocationSelection | null>(null);
  const { selectedDate, selectedTime, setSelectedDate, setSelectedTime } =
    useScheduleState();
  const credits = useBookingCredits(
    user?.id,
    providerId && categoryId && selectedDate && selectedTime
      ? { providerId, categoryId, serviceMode: mode }
      : null,
  );

  const confirm = async () => {
    if (openingPayment.current) return;
    if (!selectedDate || !selectedTime) {
      Alert.alert('Select schedule', 'Please choose a date and time slot.');
      return;
    }
    const visitAddress = addressInArea(address, visitArea);
    if (mode === 'home' && !visitAddress) {
      Alert.alert('Add an address', 'Enter the address for this home visit.');
      return;
    }
    if (mode === 'home' && visitAddress.length > 500) {
      Alert.alert('Address too long', 'Keep the service address under 500 characters.');
      return;
    }
    const place =
      mode === 'online'
        ? 'Online session'
        : mode === 'home'
          ? 'Home visit'
          : providerId
            ? title
            : 'Knock Clinic';
    if (providerId && isApiEnabled) {
      if (!categoryId) {
        Alert.alert('Service unavailable', 'Choose this service again from the provider profile.');
        return;
      }
      const startsAt = scheduleToIso(selectedDate, selectedTime);
      if (!startsAt) {
        Alert.alert('Select schedule', 'Please choose a valid date and time.');
        return;
      }
      try {
        const draft: CreateBookingRequest = {
          providerId,
          categoryId,
          category: kind === 'class' ? 'class' : 'appointment',
          serviceMode: mode,
          startsAt,
          durationMinutes: 60,
          amount: fee > 0 ? Math.round(fee) : null,
          ...(credits.creditQuote ? { creditQuote: credits.creditQuote } : {}),
          detail: {
            providerName: title,
            serviceTitle: title,
            locationLabel: mode === 'home' ? visitAddress : place,
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          },
        };
        if (useRazorpay) {
          openingPayment.current = true;
          setPreparing(true);
          try {
            const payment = await startPayment({ kind: 'booking', booking: draft });
            navigation.navigate('PaymentCheckout', {
              checkoutId: payment.checkoutId, reviewedPaise: credits.creditQuote?.payablePaise ?? Math.round(fee * 100),
            });
          } finally {
            openingPayment.current = false;
            setPreparing(false);
          }
          return;
        }
        const booking = await createBooking.mutateAsync(draft);
        if (credits.creditQuote) {
          navigation.replace('BookingDetail', { bookingId: booking.id });
          return;
        }
      } catch (err) {
        if (isBookingCreditError(err)) credits.refresh();
        Alert.alert('Booking failed', (err as Error).message);
        return;
      }
    }
    navigation.replace('BookingConfirm', {
      kind,
      title,
      subtitle:
        kind === 'doctor' || kind === 'appointment'
          ? 'Consultation'
          : kind === 'lab'
            ? 'Diagnostics'
            : 'Fitness class',
      when: `${selectedTime} · ${selectedDate}`,
      place,
      fee,
      patientName: 'Guest User',
    });
  };

  const Shell = isHealth ? HealthScreenShell : ScreenContainer;

  return (
    <Shell scrollable tabAware={false}>
      <LocationBar />
      <ModeTabs value={mode} onChange={setMode} />
      {isHealth ? (
        <Glass variant="health" intensity="heavy" radius={healthTheme.radiusMd} elevated style={{ padding: 16 }}>
          <Text style={[theme.typography.section, { color: healthTheme.navy }]}>
            {title}
          </Text>
          <Text style={[theme.typography.bodySmall, { color: healthTheme.textMuted, marginTop: 4 }]}>
            Fee Rs {fee}
          </Text>
        </Glass>
      ) : (
        <Glass intensity="medium" radius={theme.radius.lg} style={{ padding: 16 }}>
          <Text style={[theme.typography.section, { color: theme.colors.textPrimary }]}>
            {title}
          </Text>
          <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary, marginTop: 4 }]}>
            Fee Rs {fee}
          </Text>
        </Glass>
      )}
      <SchedulePicker
        selectedDate={selectedDate}
        selectedTime={selectedTime}
        onSelectDate={setSelectedDate}
        onSelectTime={setSelectedTime}
      />
      {mode === 'home' ? (
        <>
          <LocationPickerButton label={visitArea ? locationLabel(visitArea) : 'Choose visit area'}
            title="Home visit area" current={visitArea} disabled={preparing} onSelect={setVisitArea} />
          <TextInput
            value={address}
            onChangeText={setAddress}
            placeholder="Service address"
            placeholderTextColor={theme.colors.textTertiary}
            multiline
            style={[
              styles.input,
              { color: theme.colors.textPrimary, borderColor: theme.colors.borderSoft },
            ]}
          />
        </>
      ) : null}
      <TextInput
        value={notes}
        onChangeText={setNotes}
        placeholder="Notes for the provider (optional)"
        placeholderTextColor={theme.colors.textTertiary}
        multiline
        style={[
          styles.input,
          { color: theme.colors.textPrimary, borderColor: theme.colors.borderSoft },
        ]}
      />
      {selectedDate && selectedTime && credits.data ? (
        <BookingCredits
          quote={credits.data}
          checked={credits.checked}
          disabled={createBooking.isPending || credits.isFetching}
          onChange={credits.setChecked}
        />
      ) : null}
      <Button
        title={useRazorpay ? 'Review payment' : 'Confirm booking'}
        variant={isHealth ? 'health' : 'primary'}
        icon="calendar"
        onPress={() => void confirm()}
        loading={createBooking.isPending || preparing}
      />
    </Shell>
  );
}

const styles = StyleSheet.create({
  input: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 52,
    paddingHorizontal: 14,
    paddingVertical: 12,
    textAlignVertical: 'top',
  },
});
