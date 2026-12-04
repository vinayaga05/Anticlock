import React, { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '@/shared/hooks/useTheme';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon } from '@/shared/components/AppIcon';
import { palette } from '@/shared/theme/colors';
import { useAssistantStore } from '@/features/assistant/store/assistantStore';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { useAuth } from '@/shared/context/AuthProvider';
import { identityProfileType } from '@/shared/publishing/publisherSelection';

export function FlashComposerBar() {
  const theme = useTheme();
  const navigation = useNavigation<any>();

  const { active } = useActiveProfile();
  const { user } = useAuth();
  const personal = !active || identityProfileType(active) === 'personal';
  const avatar = personal
    ? user?.avatarUrl?.trim()
    : active?.publisher?.avatarUrl?.trim() || active?.avatarUrl?.trim();
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null);

  return (
    <View style={[styles.wrap, { borderBottomColor: theme.colors.borderSoft }]}>
      <PressableScale
        onPress={() => navigation.navigate('FlashComposer')}
        accessibilityRole="button"
        accessibilityLabel="Share a moment"
        style={styles.prompt}
      >
        {avatar && failedAvatar !== avatar ? (
          <Image
            accessibilityLabel="Current profile photo"
            source={{ uri: avatar }}
            style={styles.avatar}
            onError={() => setFailedAvatar(avatar)}
          />
        ) : (
          <View
            style={[
              styles.avatar,
              {
                backgroundColor: theme.colors.primarySoft,
                alignItems: 'center',
                justifyContent: 'center',
              },
            ]}
          >
            <Text style={{ color: theme.colors.primary }}>
              {(personal ? user?.displayName || active?.name : active?.name)
                ?.trim()
                .slice(0, 1)
                .toUpperCase() || '?'}
            </Text>
          </View>
        )}
        <Text
          numberOfLines={1}
          style={[styles.promptText, { color: theme.colors.textSecondary }]}
        >
          Share a moment…
        </Text>
      </PressableScale>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Add photo to Flash post"
        style={styles.tool}
        onPress={() =>
          navigation.navigate('FlashComposer', { initialMedia: 'photo' })
        }
      >
        <AppIcon
          name="image"
          size={22}
          color={theme.mode === 'dark' ? palette.pink : palette.pinkDeep}
        />
      </PressableScale>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Add video to Flash post"
        style={styles.tool}
        onPress={() =>
          navigation.navigate('FlashComposer', { initialMedia: 'video' })
        }
      >
        <AppIcon
          name="video"
          size={23}
          color={
            theme.mode === 'dark' ? palette.lavender : palette.lavenderDeep
          }
        />
      </PressableScale>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Open Genie"
        style={styles.tool}
        onPress={() => useAssistantStore.getState().openAssistant()}
      >
        <AppIcon
          name="sparkles"
          size={24}
          color={theme.mode === 'dark' ? palette.amber : palette.amberDeep}
        />
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingStart: 14,
    paddingEnd: 4,
    minHeight: 54,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  prompt: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  promptText: { flexShrink: 1, fontSize: 15 },
  avatar: { width: 34, height: 34, borderRadius: 17 },
  tool: {
    width: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
