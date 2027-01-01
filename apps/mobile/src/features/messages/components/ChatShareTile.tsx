import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette, softFill } from '@/shared/theme/colors';

export type ChatShareAction = {
  title: string;
  onPress: () => void;
  icon?: IconName;
  disabled?: boolean;
};

type Appearance = {
  label: string;
  icon: IconName;
  ink: string;
  highlight: string;
};

const cameraAppearance = {
  label: 'Camera',
  icon: 'camera',
  ink: '#A02B55',
  highlight: '#FF9CB3',
} satisfies Appearance;

const appearances: Record<string, Appearance> = {
  Camera: cameraAppearance,
  'Take photo': { ...cameraAppearance, label: 'Take photo' },
  'Record video': {
    label: 'Record video',
    icon: 'video',
    ink: '#6740B5',
    highlight: '#C3ACFF',
  },
  'Photos & videos': {
    label: 'Gallery',
    icon: 'images',
    ink: '#6740B5',
    highlight: '#C3ACFF',
  },
  'Voice note': {
    label: 'Voice note',
    icon: 'mic',
    ink: '#0D6A72',
    highlight: '#72DBE2',
  },
  'Audio file': {
    label: 'Audio',
    icon: 'music',
    ink: '#9E4B19',
    highlight: '#FFB87F',
  },
  Document: {
    label: 'Files',
    icon: 'file-text',
    ink: '#414C9C',
    highlight: '#A9B6FF',
  },
  Location: {
    label: 'Location',
    icon: 'map-pin',
    ink: '#1A704F',
    highlight: '#7AD5A1',
  },
  Contact: {
    label: 'Contact',
    icon: 'user-round',
    ink: '#09678E',
    highlight: '#83D5F7',
  },
  'GIFs & stickers': {
    label: 'GIFs & stickers',
    icon: 'sticker',
    ink: '#8F5708',
    highlight: '#FFD47C',
  },
  Poll: {
    label: 'Poll',
    icon: 'chart-columns',
    ink: '#8D345F',
    highlight: '#F7A9D7',
  },
  'Knock content': {
    label: 'Knock',
    icon: 'square-play',
    ink: palette.cobalt,
    highlight: '#8DB8FF',
  },
};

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
  const appearance = appearances[action.title];
  const dark = theme.mode === 'dark';
  const color = dark
    ? appearance?.highlight ?? '#8DB8FF'
    : appearance?.ink ?? palette.cobalt;

  return (
    <PressableScale
      accessibilityRole="button"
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
        style={[
          styles.icon,
          { backgroundColor: softFill(color, dark ? 0.16 : 0.09) },
        ]}
      >
        <AppIcon
          name={appearance?.icon ?? action.icon ?? 'plus'}
          size={25}
          color={color}
          strokeWidth={1.9}
        />
      </View>
      <Text
        style={[
          theme.typography.bodySmall,
          styles.label,
          { color: theme.colors.textPrimary },
        ]}
      >
        {appearance?.label ?? action.title}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  tile: {
    minHeight: 82,
    paddingHorizontal: 3,
    alignItems: 'center',
    gap: 6,
  },
  icon: {
    width: 48,
    height: 48,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { textAlign: 'center', fontWeight: '600' },
});
