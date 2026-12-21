import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { settingsColors } from './settingsColors';

const ART = [
  { uri: "https://api.anticlock.online/v1/catalog/images/health-doctor-consultation-60235ee8b5.webp" },
  { uri: "https://api.anticlock.online/v1/catalog/images/fitness-personal-trainer-e8b59466f1.webp" },
  { uri: "https://api.anticlock.online/v1/catalog/images/beauty-salon-male-7be75e7590.webp" },
];

/** Personal profile CTA: real service artwork, short title, one action. */
export function BecomeProviderCard({
  onPress,
}: {
  onPress: () => void;
}) {
  const theme = useTheme();
  const colors = settingsColors(theme.mode === 'dark');
  const bubbleBorder = { borderColor: colors.profile };
  return (
    <View testID="become-provider-card" style={[styles.card, { backgroundColor: colors.partner, borderColor: colors.border }]}>
      <View style={styles.copy}>
        <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
          Become a Business Partner
        </Text>
        <PressableScale
          testID="become-provider-action"
          accessibilityLabel="Add business"
          onPress={onPress}
          style={[styles.button, { backgroundColor: colors.action }]}>
          <Text style={styles.buttonLabel}>Add business</Text>
          <AppIcon name="arrow-right" size={17} color="#FFFFFF" strokeWidth={2.5} />
        </PressableScale>
      </View>
      <View style={styles.art} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Image source={ART[0]} style={[styles.bubble, styles.bubbleBack, bubbleBorder]} />
        <Image source={ART[2]} style={[styles.bubble, styles.bubbleSide, bubbleBorder]} />
        <Image source={ART[1]} style={[styles.bubble, styles.bubbleFront, bubbleBorder]} />
        <View style={styles.sparkles}>
          <AppIcon name="sparkles" size={21} color={colors.accent} strokeWidth={1.8} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 18,
    paddingLeft: 17,
    paddingRight: 8,
    minHeight: 148,
    overflow: 'hidden',
  },
  copy: { flex: 1, gap: 15, paddingRight: 4 },
  title: { fontSize: 19, fontWeight: '800', letterSpacing: -0.4, lineHeight: 24 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minHeight: 44,
  },
  buttonLabel: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', flexShrink: 1 },
  art: { width: 122, height: 111 },
  bubble: { position: 'absolute', borderWidth: 3 },
  bubbleBack: { width: 68, height: 68, borderRadius: 34, top: 0, left: 0 },
  bubbleSide: { width: 61, height: 61, borderRadius: 31, top: 8, right: 0 },
  bubbleFront: { width: 78, height: 78, borderRadius: 39, bottom: -3, left: 23 },
  sparkles: { position: 'absolute', right: 0, bottom: 7 },
});
