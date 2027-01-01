import React, { type PropsWithChildren } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';

export function ChatDetailsSheet({ title, onClose, onDismiss, visible = true, scrollable = true, children }: PropsWithChildren<{
  title: string;
  onClose: () => void;
  onDismiss?: () => void;
  visible?: boolean;
  scrollable?: boolean;
}>) {
  const theme = useTheme();
  const { reduceMotion } = useGlassAccessibility();
  return (
    <Modal
      visible={visible}
      animationType={reduceMotion ? 'none' : 'slide'}
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      <SafeAreaProvider>
        <View style={[styles.backdrop, { backgroundColor: theme.colors.backgroundElevated }]}>
          <SafeAreaView
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
            edges={['top', 'bottom', 'left', 'right']}
            style={[styles.sheet, { backgroundColor: theme.colors.backgroundElevated }]}
          >
            <View style={styles.header}>
              <IconButton name="x" variant="plain" accessibilityLabel={`Close ${title.toLowerCase()}`} onPress={onClose} />
              <Text accessibilityRole="header" style={[theme.typography.title, styles.title, { color: theme.colors.textPrimary }]}>
                {title}
              </Text>
              <View style={styles.headerSpacer} />
            </View>
            {scrollable ? (
              <ScrollView style={styles.body} contentContainerStyle={styles.padding} keyboardShouldPersistTaps="handled">
                {children}
              </ScrollView>
            ) : (
              <View style={styles.body}>{children}</View>
            )}
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  sheet: { flex: 1, width: '100%', maxWidth: 620, alignSelf: 'center' },
  header: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 },
  title: { flex: 1, minWidth: 0, textAlign: 'center' },
  headerSpacer: { width: 44 },
  body: { flex: 1, minHeight: 0 },
  padding: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 20, gap: 14 },
});
