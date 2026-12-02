import React, { useId } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';

export type ChatShareAction = {
  title: string;
  onPress: () => void;
  icon?: IconName;
  disabled?: boolean;
};

const appearances: Record<
  string,
  { label: string; icon: IconName; colors: readonly [string, string] }
> = {
  Camera: {
    label: 'Camera',
    icon: 'camera',
    colors: [palette.like, palette.pinkDeep],
  },
  'Photos & videos': {
    label: 'Gallery',
    icon: 'images',
    colors: [palette.lavender, palette.lavenderDeep],
  },
  'Voice note': {
    label: 'Voice',
    icon: 'mic',
    colors: [palette.aqua, palette.aquaDeep],
  },
  'Audio file': {
    label: 'Audio',
    icon: 'music',
    colors: [palette.orange, palette.amberDeep],
  },
  Document: {
    label: 'Files',
    icon: 'file-text',
    colors: [palette.indigo, palette.indigoDeep],
  },
  Location: {
    label: 'Location',
    icon: 'map-pin',
    colors: [palette.success, palette.aquaDeep],
  },
  Contact: {
    label: 'Contact',
    icon: 'user-round',
    colors: [palette.sky, palette.skyDeep],
  },
  'GIFs & stickers': {
    label: 'Stickers',
    icon: 'sticker',
    colors: [palette.amber, palette.amberDeep],
  },
  Poll: {
    label: 'Poll',
    icon: 'chart-columns',
    colors: [palette.cyan, palette.aquaDeep],
  },
  'Knock content': {
    label: 'Knock',
    icon: 'square-play',
    colors: [palette.skyDeep, palette.cobalt],
  },
};

/** Visual labels stay short; accessibility retains the action's full meaning. */
export function ChatShareTile({
  action,
  columns,
  onPress,
}: {
  action: ChatShareAction;
  columns: number;
  onPress: () => void;
}) {
  const theme = useTheme();
  const gradientId = `share-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const appearance = appearances[action.title];
  const colors = appearance?.colors ?? [palette.cobalt, palette.cobaltDeep];
  return (
    <PressableScale
      accessibilityLabel={action.title}
      accessibilityState={{ disabled: Boolean(action.disabled) }}
      disabled={action.disabled}
      onPress={onPress}
      style={[
        styles.tile,
        { width: `${100 / columns}%`, opacity: action.disabled ? 0.4 : 1 },
      ]}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.icon}
      >
        <Svg width={52} height={52} style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={colors[0]} />
              <Stop offset="1" stopColor={colors[1]} />
            </LinearGradient>
          </Defs>
          <Rect width={52} height={52} rx={17} fill={`url(#${gradientId})`} />
        </Svg>
        <AppIcon
          name={appearance?.icon ?? action.icon ?? 'plus'}
          size={29}
          color={palette.white}
          strokeWidth={2}
        />
      </View>
      <Text style={[styles.label, { color: theme.colors.textPrimary }]}>
        {appearance?.label ?? action.title}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  tile: {
    minHeight: 92,
    paddingHorizontal: 2,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 7,
  },
  icon: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { fontSize: 13, lineHeight: 19, textAlign: 'center' },
});
