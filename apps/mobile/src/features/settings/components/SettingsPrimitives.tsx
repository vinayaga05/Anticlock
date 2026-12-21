import React, { PropsWithChildren } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { StatusChip, type StatusTone } from '@/shared/publishing/ProfileTypeBadge';
import { settingsColors } from './settingsColors';

/** Compact grouped section: short label + rounded card. */
export function SettingsSection({
  label,
  children,
  testID,
}: PropsWithChildren<{ label?: string; testID?: string }>) {
  const theme = useTheme();
  const colors = settingsColors(theme.mode === 'dark');
  return (
    <View style={styles.section} testID={testID}>
      {label ? (
        <Text accessibilityRole="header" style={[styles.sectionLabel, { color: theme.colors.textSecondary }]}>{label}</Text>
      ) : null}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {children}
      </View>
    </View>
  );
}

export type RowTone = 'default' | 'danger';

/** Icon row; chevron only when it navigates. */
export function SettingsRow({
  icon,
  label,
  onPress,
  chip,
  value,
  navigates = true,
  tone = 'default',
  iconTint,
  divider = true,
  testID,
  description,
  expanded,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  chip?: { label: string; tone: StatusTone } | null;
  value?: string;
  navigates?: boolean;
  tone?: RowTone;
  iconTint?: { fg: string; bg: string };
  divider?: boolean;
  testID?: string;
  description?: string;
  expanded?: boolean;
}) {
  const theme = useTheme();
  const danger = tone === 'danger';
  const fg = danger ? theme.colors.error : iconTint?.fg ?? theme.colors.textPrimary;
  const bg = danger ? 'rgba(239, 68, 68, 0.1)' : iconTint?.bg ?? theme.colors.surfaceMuted;
  return (
    <View>
      <PressableScale
        testID={testID}
        accessibilityLabel={chip ? `${label}, ${chip.label}` : label}
        accessibilityState={expanded === undefined ? undefined : { expanded }}
        onPress={onPress}
        scaleTo={0.985}
        style={styles.row}>
        <View style={[styles.iconWrap, { backgroundColor: bg }]}>
          <AppIcon name={icon} size={19} color={fg} strokeWidth={2} />
        </View>
        <View style={styles.rowCopy}><Text
          style={[
            styles.rowLabel,
            { color: danger ? theme.colors.error : theme.colors.textPrimary },
          ]}>
          {label}
        </Text>{description ? <Text style={[styles.rowDescription, { color: theme.colors.textSecondary }]}>{description}</Text> : null}</View>
        {chip ? <StatusChip label={chip.label} tone={chip.tone} style={styles.rowChip} /> : null}
        {value ? (
          <Text style={[styles.value, { color: theme.colors.textSecondary }]}>{value}</Text>
        ) : null}
        {navigates || expanded !== undefined ? (
          <View style={expanded ? { transform: [{ rotate: '180deg' }] } : undefined}><AppIcon name={expanded === undefined ? 'chevron-right' : 'chevron-down'} size={18} color={theme.colors.textMuted} strokeWidth={2.25} /></View>
        ) : null}
      </PressableScale>
      {divider ? (
        <View style={[styles.divider, { backgroundColor: theme.colors.border }]} />
      ) : null}
    </View>
  );
}

export type Tile = {
  id: string;
  label: string;
  icon: IconName;
  onPress: () => void;
  tint: { fg: string; bg: string };
};

/** Icon tile grid (4 per row) for quick destinations. */
export function TileGrid({ tiles, columns = 4 }: { tiles: Tile[]; columns?: number }) {
  const theme = useTheme();
  return (
    <View style={styles.tiles}>
      {tiles.map(tile => (
        <PressableScale
          key={tile.id}
          testID={`tile-${tile.id}`}
          accessibilityLabel={tile.label}
          onPress={tile.onPress}
          style={[styles.tile, { width: `${100 / columns}%` as `${number}%` }]}>
          <View style={[styles.tileIcon, { backgroundColor: tile.tint.bg }]}>
            <AppIcon name={tile.icon} size={22} color={tile.tint.fg} strokeWidth={2} />
          </View>
          <Text
            numberOfLines={1}
            style={[styles.tileLabel, { color: theme.colors.textPrimary }]}>
            {tile.label}
          </Text>
        </PressableScale>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10 },
  sectionLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    letterSpacing: 0.15,
    textTransform: 'uppercase',
    paddingHorizontal: 6,
  },
  card: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    minHeight: 52,
    paddingVertical: 8,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowCopy: { flex: 1, minWidth: 0, gap: 4 },
  rowDescription: { fontSize: 13, lineHeight: 19 },
  rowLabel: { fontSize: 15, fontWeight: '700' },
  value: { fontSize: 14, fontWeight: '600' },
  rowChip: { alignSelf: 'center' },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 60 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 10 },
  tile: { alignItems: 'center', gap: 7, paddingVertical: 8 },
  tileIcon: {
    width: 50,
    height: 50,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileLabel: { fontSize: 12.5, fontWeight: '600' },
});
