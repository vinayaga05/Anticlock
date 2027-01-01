import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { KeyboardAwareScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';

const accents = {
  caption: { icon: 'edit', light: '#e6defc', dark: '#33254c', ink: '#53338c', glow: '#ae8ef4' },
  hashtags: { icon: 'hash', light: '#ffebd6', dark: '#492c22', ink: '#89431d', glow: '#fca466' },
  people: { icon: 'users', light: '#e6defc', dark: '#33254c', ink: '#53338c', glow: '#ae8ef4' },
  location: { icon: 'map-pin', light: '#d9f2e7', dark: '#1d3e35', ink: '#195b49', glow: '#65cbae' },
  audience: { icon: 'eye', light: '#dbebff', dark: '#26364f', ink: '#24558a', glow: '#80b6f6' },
  extras: { icon: 'sparkles', light: '#e6defc', dark: '#33254c', ink: '#53338c', glow: '#ae8ef4' },
  link: { icon: 'globe', light: '#dbebff', dark: '#26364f', ink: '#24558a', glow: '#80b6f6' },
  prompt: { icon: 'message-circle', light: '#ffebd6', dark: '#492c22', ink: '#89431d', glow: '#fca466' },
  poll: { icon: 'chart-columns', light: '#ffdfec', dark: '#48263a', ink: '#87305e', glow: '#ef90bd' },
  more: { icon: 'settings', light: '#e3e9f0', dark: '#2d3640', ink: '#3d5369', glow: '#93acc9' },
  cover: { icon: 'image', light: '#d9f2e7', dark: '#1d3e35', ink: '#195b49', glow: '#65cbae' },
  text: { icon: 'captions', light: '#e6defc', dark: '#33254c', ink: '#53338c', glow: '#ae8ef4' },
} satisfies Record<string, { icon: IconName; light: string; dark: string; ink: string; glow: string }>;

type Variant = keyof typeof accents;
type PanelProps = React.PropsWithChildren<{
  title: string;
  variant: Variant;
  onClose(): void;
  onRequestClose?(): void;
  onBack?(): void;
  done?(): void;
  actionLabel?: string;
  fullScreenContent?: React.ReactNode;
}>;

export function ClipComposerPanel(props: PanelProps) {
  return (
    <Modal
      animationType="fade"
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={props.onRequestClose ?? props.onBack ?? props.onClose}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <PanelContent {...props} />
      </SafeAreaProvider>
    </Modal>
  );
}

function PanelContent({
  title, variant, onClose, onBack, done, actionLabel = 'Done', fullScreenContent, children,
}: PanelProps) {
  const { colors, mode } = useTheme();
  const insets = useSafeAreaInsets();
  const accent = accents[variant];
  const dark = mode === 'dark';
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.viewport}>
      {fullScreenContent ? <View style={styles.expanded}>{fullScreenContent}</View> : (
        <View style={[styles.anchor, {
          paddingTop: insets.top + 8,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }]}>
          <Pressable accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} />
          <View
            accessibilityViewIsModal
            onAccessibilityEscape={onBack ?? onClose}
            style={[styles.sheet, {
              backgroundColor: colors.backgroundElevated,
              paddingBottom: Math.max(insets.bottom, 12),
            }]}>
            <View style={[styles.header, { backgroundColor: dark ? accent.dark : accent.light }]}>
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <View style={[styles.ribbon, { backgroundColor: accent.glow + '35' }]} />
                <View style={[styles.ring, { borderColor: accent.glow + '75' }]} />
              </View>
              <View style={[styles.emblem, { backgroundColor: dark ? '#ffffff1a' : '#ffffff9c' }]}>
                <AppIcon name={accent.icon} color={dark ? accent.glow : accent.ink} size={21} />
              </View>
              <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>
                {title}
              </Text>
              <PressableScale
                accessibilityLabel={onBack ? 'Back to clip options' : 'Back to clip'}
                onPress={onBack ?? onClose}
                style={styles.iconButton}>
                <AppIcon name={onBack ? 'back' : 'close'} size={20} color={colors.textPrimary} />
              </PressableScale>
              {done ? (
                <PressableScale
                  accessibilityLabel={actionLabel}
                  onPress={done}
                  style={[styles.action, { backgroundColor: dark ? accent.glow : accent.ink }]}>
                  <Text style={[styles.actionText, { color: dark ? '#17131d' : '#fff' }]}>{actionLabel}</Text>
                </PressableScale>
              ) : null}
            </View>
            <KeyboardAwareScrollView
              style={styles.scroll}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="none"
              contentContainerStyle={styles.body}>
              {children}
            </KeyboardAwareScrollView>
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

export function ClipSuggestionGroup<T>({
  title, items, label, onChoose, icon = 'sparkles',
}: {
  title: string;
  items: readonly T[];
  label(item: T): string;
  onChoose(item: T): void;
  icon?: IconName;
}) {
  const { colors, mode } = useTheme();
  const dark = mode === 'dark';
  const ink = dark ? '#dbcbff' : '#53338c';
  return (
    <View style={styles.suggestions}>
      <View style={styles.suggestionHeading}>
        <AppIcon name={icon} size={15} color={ink} />
        <Text style={[styles.groupTitle, { color: colors.textSecondary }]}>{title}</Text>
      </View>
      <View style={styles.suggestionList}>
        {items.map(item => {
          const name = label(item);
          return (
            <PressableScale key={name} onPress={() => onChoose(item)} accessibilityLabel={name}
              style={[styles.suggestionChip, { backgroundColor: dark ? '#382b4c' : '#eee7fc' }]}>
              <AppIcon name="plus" size={15} color={ink} />
              <Text style={[styles.chipText, { color: ink }]}>{name}</Text>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1, backgroundColor: '#070a11a3' },
  expanded: { flex: 1 },
  anchor: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { flexShrink: 1, minHeight: 0, width: '100%', maxWidth: 600, borderTopLeftRadius: 30, borderTopRightRadius: 30, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 70, paddingHorizontal: 16, paddingVertical: 10, overflow: 'hidden' },
  ribbon: { position: 'absolute', right: 90, top: -47, width: 60, height: 160, borderRadius: 14, transform: [{ rotate: '32deg' }] },
  ring: { position: 'absolute', right: -30, top: -72, width: 152, height: 152, borderRadius: 76, borderWidth: 12 },
  emblem: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 15 },
  title: { flex: 1, minWidth: 0, fontSize: 19, fontWeight: '800', letterSpacing: -0.4 },
  iconButton: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 15, borderRadius: 22 },
  actionText: { fontSize: 14, fontWeight: '800' },
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  body: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4, gap: 10 },
  suggestions: { gap: 7 },
  suggestionHeading: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  groupTitle: { fontSize: 13, fontWeight: '700' },
  suggestionList: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  suggestionChip: { minHeight: 44, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 15, paddingHorizontal: 10, paddingVertical: 5 },
  chipText: { flexShrink: 1, fontSize: 13, fontWeight: '600' },
});
