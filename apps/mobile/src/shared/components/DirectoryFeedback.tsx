import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette, softFill, treeColors } from '@/shared/theme/colors';

type Props = {
  kind: 'empty' | 'error';
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  compact?: boolean;
};

export function DirectoryFeedback({
  kind,
  title,
  description,
  actionLabel,
  onAction,
  compact = false,
}: Props) {
  const theme = useTheme();
  const dark = theme.mode === 'dark';
  const error = kind === 'error';
  const accent = error ? palette.coralDeep : treeColors.local_services.accent;
  const glyph = dark ? (error ? palette.coral : palette.aqua) : accent;
  const wash = softFill(glyph, dark ? 0.18 : 0.09);
  const edge = softFill(glyph, dark ? 0.32 : 0.22);

  return (
    <View
      style={[
        styles.panel,
        compact && styles.compactPanel,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
        },
      ]}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.illustration, compact && styles.compactIllustration]}
      >
        <View style={[styles.halo, { backgroundColor: wash }]} />
        <View style={[styles.backTile, { backgroundColor: edge }]} />
        <View
          style={[
            styles.tile,
            { backgroundColor: theme.colors.surface, borderColor: edge },
          ]}
        >
          <AppIcon
            name={error ? 'file-text' : 'map'}
            color={glyph}
            size={compact ? 17 : 27}
          />
        </View>
        <View
          style={[
            styles.badge,
            { backgroundColor: accent, borderColor: theme.colors.surface },
          ]}
        >
          <AppIcon
            name={error ? 'zap-off' : 'search'}
            color={palette.white}
            size={compact ? 12 : 17}
          />
        </View>
        <View style={styles.spark}>
          <AppIcon
            name={error ? 'minus' : 'sparkles'}
            color={glyph}
            size={compact ? 9 : 13}
          />
        </View>
        <View style={[styles.dot, { backgroundColor: glyph }]} />
      </View>
      <View style={[styles.copy, compact && styles.compactCopy]}>
        <Text
          accessibilityLiveRegion="polite"
          role={error ? 'alert' : 'status'}
          style={[
            compact ? theme.typography.bodyBold : theme.typography.section,
            styles.centeredText,
            compact && styles.startText,
            { color: theme.colors.textPrimary },
          ]}
        >
          {title}
        </Text>
        {description ? (
          <Text
            style={[
              theme.typography.bodySmall,
              styles.centeredText,
              compact && styles.startText,
              { color: theme.colors.textSecondary },
            ]}
          >
            {description}
          </Text>
        ) : null}
        {actionLabel && onAction ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            onPress={onAction}
            style={({ pressed }) => [
              styles.action,
              compact && styles.compactAction,
              { backgroundColor: pressed ? edge : wash, borderColor: edge },
            ]}
          >
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <AppIcon
                name={error ? 'refresh' : 'arrow-right'}
                color={glyph}
                size={15}
              />
            </View>
            <Text
              style={[
                theme.typography.bodyBold,
                styles.actionText,
                { color: theme.colors.textPrimary },
              ]}
            >
              {actionLabel}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 25,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 22,
  },
  compactPanel: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 13,
    borderRadius: 18,
  },
  illustration: {
    width: 98,
    height: 78,
  },
  compactIllustration: {
    width: 55,
    height: 48,
  },
  halo: {
    position: 'absolute',
    top: '6%',
    left: '12%',
    width: '69%',
    aspectRatio: 1,
    borderRadius: 999,
  },
  backTile: {
    position: 'absolute',
    top: '19%',
    left: '26%',
    width: '50%',
    aspectRatio: 1,
    borderRadius: 10,
    transform: [{ rotate: '12deg' }],
  },
  tile: {
    position: 'absolute',
    top: '13%',
    left: '15%',
    width: '52%',
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    transform: [{ rotate: '-10deg' }],
  },
  badge: {
    position: 'absolute',
    top: '48%',
    left: '56%',
    width: '35%',
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 2,
  },
  spark: {
    position: 'absolute',
    top: '7%',
    right: '6%',
  },
  dot: {
    position: 'absolute',
    bottom: '16%',
    left: '8%',
    width: '5%',
    aspectRatio: 1,
    borderRadius: 999,
    opacity: 0.6,
  },
  copy: { width: '100%', maxWidth: 350, gap: 4 },
  compactCopy: { flex: 1, width: undefined, maxWidth: undefined },
  centeredText: { textAlign: 'center' },
  startText: { textAlign: 'auto' },
  action: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
    maxWidth: '100%',
    minHeight: 44,
    marginTop: 7,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  compactAction: { alignSelf: 'flex-start' },
  actionText: { flexShrink: 1, textAlign: 'center' },
});
