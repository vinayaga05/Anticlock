import React from 'react';
import { StyleSheet, View } from 'react-native';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';
import { providerThumbnailStyle } from './ProviderCardMedia';

export function HealthcarePhotoPlaceholder({
  hospital = false, standalone = false,
}: { hospital?: boolean; standalone?: boolean }) {
  const { colors } = useTheme();
  return (
    <View pointerEvents="none" accessible={false}
      testID={hospital ? 'hospital-photo-placeholder' : 'doctor-photo-placeholder'}
      style={[styles.icon, standalone ? providerThumbnailStyle : StyleSheet.absoluteFill, { backgroundColor: colors.primarySoft }]}>
      <AppIcon name={hospital ? 'hospital' : 'stethoscope'} size={30} color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { alignItems: 'center', justifyContent: 'center' },
});
