import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { Button } from '@/shared/components/Button';
import { SearchBar } from '@/shared/components/SearchBar';
import { BookingsTimeline } from '@/features/booking/components/BookingsTimeline';
import { PendingPayments } from '@/features/payments/PaymentHistory';

export function MyBookingsScreen() {
  const navigation = useNavigation<any>();
  const isFocused = useIsFocused();
  const [search, setSearch] = useState('');

  return (
    <ScreenContainer scrollable tabAware={false} edges={['left', 'right', 'bottom']}>
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search providers, services, or classes..."
        emphasized
        showVoiceControls
        compact
      />
      <PendingPayments kind="booking" />
      <BookingsTimeline searchQuery={search} genieActive={isFocused} onGenieQuery={setSearch} />
      <View style={styles.footer}>
        <Button
          title="Book again"
          icon="calendar"
          onPress={() => navigation.navigate('Main', { screen: 'Needs' })}
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  footer: {
    marginTop: 8,
  },
});
