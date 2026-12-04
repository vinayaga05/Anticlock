import type { AppTheme } from '@/shared/theme';
import { getGlassMaterial, glassTokens } from '@/shared/theme/glassTokens';
import type { DeepPartial, Theme } from 'stream-chat-react-native';

/**
 * Keep Stream's independently themed components in sync with Anticlock's
 * resolved app theme. Stream otherwise follows only the device appearance,
 * which can leave a dark conversation inside a light Anticlock screen.
 */
export function createStreamChatTheme(theme: AppTheme, accent?: string): DeepPartial<Theme> {
  const accentColor = accent && /^#[0-9a-f]{6}$/i.test(accent) ? accent : undefined;
  const outgoing = accentColor ?? glassTokens.message[
    theme.mode === 'dark' ? 'outgoingDark' : 'outgoingLight'
  ];
  const dense = getGlassMaterial('dense', theme.mode === 'dark', true);
  return {
    semantics: {
      backgroundCoreApp: theme.colors.background,
      backgroundCoreSurfaceDefault: theme.colors.backgroundElevated,
      backgroundCoreSurfaceSubtle: theme.colors.surfaceMuted,
      chatBgIncoming: dense.tint,
      chatBgOutgoing: outgoing,
      chatTextIncoming: theme.colors.textPrimary,
      chatTextOutgoing: contrastText(outgoing),
      chatTextSystem: theme.colors.textSecondary,
      chatTextTimestamp: theme.colors.textTertiary,
      reactionBg: theme.colors.backgroundElevated,
      reactionBorder: theme.colors.borderSoft,
    },
    messageList: {
      container: { backgroundColor: theme.colors.background },
      listContainer: { backgroundColor: theme.colors.background },
      messageSystem: {
        dateText: { color: theme.colors.textTertiary, flexShrink: 1, textAlign: 'center' },
      },
    },
    messageItemView: {
      reactionListItemWrapper: {
        containerSelected: {
          backgroundColor: theme.colors.primarySoft,
          borderColor: theme.colors.primary,
        },
      },
      // Stream renders system messages using this shared blocked-message style.
      // A column layout prevents the date from being pushed off-screen by a
      // longer connection/welcome message.
      messageBlocked: {
        container: {
          alignSelf: 'center',
          backgroundColor: theme.colors.surfaceMuted,
          flexDirection: 'column',
          maxWidth: '88%',
        },
        text: { color: theme.colors.textSecondary, flexShrink: 1, textAlign: 'center' },
      },
    },
    messageComposer: {
      wrapper: {
        backgroundColor: 'transparent',
        borderTopWidth: 0,
        paddingHorizontal: 12,
        paddingTop: 10,
      },
      inputBox: { color: theme.colors.textPrimary },
      inputBoxWrapper: {
        backgroundColor: dense.tint,
        borderColor: dense.border,
        borderRadius: glassTokens.radius.control,
      },
      focusedInputBoxContainer: { borderColor: theme.colors.primary },
    },
  };
}

function contrastText(color: string) {
  const [red, green, blue] = [1, 3, 5].map(start => {
    const channel = parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  return luminance > 0.179 ? '#000000' : '#FFFFFF';
}
