import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';
import { GlassBackdrop } from './GlassSurface';
import { glassTokens } from '@/shared/theme/glassTokens';

export function ActionFeedback({ message, style }: { message?: string; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    setDismissed(false);
    if (!message) return;
    const timer = setTimeout(() => setDismissed(true), 3500);
    return () => clearTimeout(timer);
  }, [message]);

  if (!message || dismissed) return null;
  return (
    <View pointerEvents="none" style={[styles.notice, style]}>
      <GlassBackdrop variant="dense" radius={glassTokens.radius.card} />
      <Text accessibilityLiveRegion="polite" style={[styles.text, { color: theme.colors.textPrimary }]}>
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { paddingVertical: 5, paddingHorizontal: 8 },
  text: { fontSize: 12, fontWeight: '600' },
});
