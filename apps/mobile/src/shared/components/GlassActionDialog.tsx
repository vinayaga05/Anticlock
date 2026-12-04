import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type AlertButton } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassBackdrop } from './GlassSurface';
import { PressableScale } from './PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { glassTokens } from '@/shared/theme/glassTokens';

export type GlassDialogContent = {
  title: string;
  message?: string;
  buttons?: AlertButton[];
};

export function GlassActionDialog({
  content,
  onClose,
}: {
  content: GlassDialogContent;
  onClose: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const buttons = content.buttons ?? [{ text: 'OK' }];

  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.overlay, {
        paddingTop: insets.top + 24,
        paddingBottom: insets.bottom + 24,
      }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
        <View accessibilityViewIsModal onAccessibilityEscape={onClose} style={styles.panel}>
          <GlassBackdrop variant="sheet" />
          <ScrollView key={content.title} bounces={false} style={styles.scroll} contentContainerStyle={styles.content}>
            <Text accessibilityRole="header" style={[theme.typography.title, { color: theme.colors.textPrimary }]}>
              {content.title}
            </Text>
            {content.message ? (
              <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
                {content.message}
              </Text>
            ) : null}
            <View>
              {buttons.map((button, index) => (
                <PressableScale
                  key={`${button.text}:${index}`}
                  onPress={() => {
                    onClose();
                    button.onPress?.();
                  }}
                  style={[styles.action, { borderColor: theme.colors.borderSoft }]}>
                  <Text style={[theme.typography.body, {
                    color: button.style === 'destructive' ? theme.colors.error : theme.colors.textPrimary,
                  }]}>
                    {button.text}
                  </Text>
                </PressableScale>
              ))}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    backgroundColor: glassTokens.scrim,
  },
  panel: { flexShrink: 1, width: '100%', maxWidth: 380, borderRadius: glassTokens.radius.sheet, overflow: 'hidden' },
  scroll: { flexGrow: 0 },
  content: { padding: 20, gap: 12 },
  action: { minHeight: 48, justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8 },
});
