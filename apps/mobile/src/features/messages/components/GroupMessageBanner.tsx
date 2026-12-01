import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';

export function GroupMessageBanner({ open, dismiss }: { open: () => void; dismiss: () => void }) {
  const theme = useTheme();
  const { top } = useSafeAreaInsets();
  return (
    <View style={[styles.wrap, { top: top + 8 }]} pointerEvents="box-none">
      <View style={[styles.banner, { backgroundColor: theme.colors.surface, borderColor: theme.colors.borderSoft }]}>
        <Pressable onPress={open} accessibilityRole="button" accessibilityLabel="Open new group message" style={styles.open}>
          <AppIcon name="message-circle" size={20} color={theme.colors.primary} />
          <Text accessibilityLiveRegion="polite" style={[styles.title, { color: theme.colors.textPrimary }]}>New group message</Text>
        </Pressable>
        <Pressable onPress={dismiss} accessibilityRole="button" accessibilityLabel="Dismiss group message notification" style={styles.dismiss}>
          <AppIcon name="x" size={18} color={theme.colors.textSecondary} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, right: 12, zIndex: 130, elevation: 130, alignItems: 'center' },
  banner: {
    width: '100%', maxWidth: 440, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16,
    flexDirection: 'row', alignItems: 'center', elevation: 5,
    shadowColor: '#000', shadowRadius: 14, shadowOpacity: 0.14, shadowOffset: { width: 0, height: 4 },
  },
  open: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  title: { flexShrink: 1, fontSize: 15, fontWeight: '700' },
  dismiss: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
