import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';

export function ActionFeedback({ message, style }: { message?: string; style?: StyleProp<TextStyle> }) {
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
    <Text accessibilityLiveRegion="polite" style={[styles.notice, { color: theme.colors.textPrimary, backgroundColor: theme.colors.surface }, style]}>
      {message}
    </Text>
  );
}

const styles = StyleSheet.create({
  notice: { fontSize: 12, fontWeight: '600', paddingVertical: 5, paddingHorizontal: 8, borderRadius: 8, overflow: 'hidden' },
});
