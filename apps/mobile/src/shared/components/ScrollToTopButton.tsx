import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from './AppIcon';
import { GlassBackdrop } from './GlassSurface';
import { glassTokens } from '@/shared/theme/glassTokens';
import { TAB_BAR_VISIBLE_HEIGHT } from '@/shared/navigation/tabBarInset';

export function ScrollToTopButton({
  onPress,
  testID = 'scroll-to-top',
}: {
  onPress: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Scroll to top"
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          bottom: TAB_BAR_VISIBLE_HEIGHT + Math.max(insets.bottom, 8) + 20,
          opacity: pressed ? 0.65 : 1,
        },
      ]}
    >
      <GlassBackdrop variant="floating" radius={glassTokens.radius.control} />
      <AppIcon name="arrow-up" size={24} color={theme.mode === 'dark' ? glassTokens.ink.dark : theme.colors.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    left: 16,
    width: 48,
    height: 48,
    borderRadius: glassTokens.radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    zIndex: 1,
  },
});
