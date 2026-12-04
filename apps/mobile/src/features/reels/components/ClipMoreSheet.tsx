import React, { useCallback, useEffect } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon, IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { glassTokens } from '@/shared/theme/glassTokens';

const SPRING = { ...glassTokens.motion.sheetSpring, reduceMotion: ReduceMotion.System };
const DISMISS = { duration: glassTokens.motion.sheetExitMs, reduceMotion: ReduceMotion.System };

export type ClipMoreAction =
  | 'save'
  | 'interested'
  | 'not_interested'
  | 'report'
  | 'block'
  | 'caption'
  | 'delete'
  | 'auto_scroll';

/** The exact profile to block; personal and business scopes must not blur. */
export type ClipBlockTarget = {
  type: 'user' | 'business';
  id: string;
  name?: string;
};

type Props = {
  visible: boolean;
  saved: boolean;
  autoScroll: boolean;
  /** Omit for legacy/editorial clips that are not tied to a profile. */
  blockTarget?: ClipBlockTarget | null;
  /** The viewer owns this Clip: offer Delete instead of Report/Block. */
  canDelete?: boolean;
  onClose: () => void;
  onAction: (action: ClipMoreAction) => void;
};

const ACTIONS: Array<{
  key: Exclude<ClipMoreAction, 'auto_scroll' | 'block' | 'delete'>;
  label: string;
  icon: IconName;
  destructive?: boolean;
}> = [
  { key: 'save', label: 'Save', icon: 'bookmark' },
  { key: 'interested', label: 'Interested', icon: 'interested' },
  { key: 'not_interested', label: 'Not interested', icon: 'unlike' },
  { key: 'report', label: 'Report', icon: 'report', destructive: true },
  { key: 'caption', label: 'Caption', icon: 'caption' },
];

export function ClipMoreSheet({
  visible,
  saved,
  autoScroll,
  blockTarget,
  canDelete = false,
  onClose,
  onAction,
}: Props) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const translateY = useSharedValue(screenHeight);
  const sheetHeight = useSharedValue(screenHeight);
  const dragStartY = useSharedValue(0);
  const backdropOpacity = useSharedValue(0);
  const dismissing = useSharedValue(false);

  useEffect(() => {
    if (!visible) {
      translateY.value = screenHeight;
      backdropOpacity.value = 0;
      dismissing.value = false;
    }
  }, [visible, screenHeight, translateY, backdropOpacity, dismissing]);

  const openSheet = () => {
    translateY.value = withSpring(0, SPRING);
    backdropOpacity.value = withSpring(0.45, SPRING);
  };

  const dismissSheet = useCallback(() => {
    if (dismissing.value) return;
    dismissing.value = true;
    translateY.value = withTiming(screenHeight, DISMISS, finished => {
      if (finished) runOnJS(onClose)();
    });
    backdropOpacity.value = withTiming(0, DISMISS);
  }, [backdropOpacity, dismissing, onClose, screenHeight, translateY]);

  const pan = Gesture.Pan()
    .activeOffsetY([-10, 10])
    .onStart(() => {
      if (dismissing.value) return;
      cancelAnimation(translateY);
      dragStartY.value = translateY.value;
    })
    .onUpdate(event => {
      if (dismissing.value) return;
      translateY.value = Math.max(0, dragStartY.value + event.translationY);
      backdropOpacity.value = 0.45 * Math.max(0, 1 - translateY.value / sheetHeight.value);
    })
    .onEnd(event => {
      if (dismissing.value) return;
      if (event.velocityY > 1200 || event.translationY > sheetHeight.value * 0.28) {
        runOnJS(dismissSheet)();
      } else {
        translateY.value = withSpring(0, SPRING);
        backdropOpacity.value = withSpring(0.45, SPRING);
      }
    })
    .onFinalize((_event, success) => {
      if (!success && !dismissing.value) {
        translateY.value = withSpring(0, SPRING);
        backdropOpacity.value = withSpring(0.45, SPRING);
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdropOpacity.value }));
  const actions: Array<{
    key: Exclude<ClipMoreAction, 'auto_scroll'>;
    label: string;
    icon: IconName;
    destructive?: boolean;
  }> = canDelete
    ? [
        ...ACTIONS.filter(action => action.key !== 'report'),
        { key: 'delete', label: 'Delete', icon: 'trash', destructive: true },
      ]
    : blockTarget
    ? [
        ...ACTIONS,
        {
          key: 'block' as const,
          label: `Block ${blockTarget.type === 'business' ? 'business' : 'user'}`,
          icon: blockTarget.type === 'business' ? ('shop' as const) : ('user' as const),
          destructive: true,
        },
      ]
    : ACTIONS;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onShow={openSheet}
      onRequestClose={dismissSheet}>
      <GestureHandlerRootView style={styles.container}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdropStyle]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel="Close clip menu"
            onPress={dismissSheet}
          />
        </Animated.View>
        <GestureDetector gesture={pan}>
          <Animated.View
            onLayout={event => {
              sheetHeight.value = event.nativeEvent.layout.height;
            }}
            accessibilityViewIsModal
            onAccessibilityEscape={dismissSheet}
            style={[
              styles.sheet,
              sheetStyle,
              {
                paddingBottom: Math.max(insets.bottom, 16) + 8,
              },
            ]}>
            <GlassBackdrop variant="sheet" squareBottom />
            <View style={styles.handle} />
            <Text style={[theme.typography.title, { color: theme.colors.textPrimary }]}>
              More
            </Text>
            {actions.map(action => {
              const active = action.key === 'save' && saved;
              const label =
                action.key === 'save' ? (saved ? 'Saved' : 'Save') : action.label;

              return (
                <PressableScale
                  key={action.key}
                  accessibilityLabel={label}
                  onPress={() => onAction(action.key)}
                  style={[
                    styles.row,
                    {
                      borderColor: theme.colors.borderSoft,
                      borderRadius: theme.radius.md,
                      backgroundColor: theme.colors.surface,
                    },
                  ]}>
                  <AppIcon
                    name={action.icon}
                    size={20}
                    color={
                      action.destructive
                        ? theme.colors.error
                        : active
                          ? theme.colors.primary
                          : theme.colors.textPrimary
                    }
                    strokeWidth={1.85}
                    fill={action.key === 'save' && saved ? theme.colors.primary : 'none'}
                  />
                  <Text
                    style={[
                      theme.typography.body,
                      {
                        color: action.destructive
                          ? theme.colors.error
                          : theme.colors.textPrimary,
                        fontWeight: '500',
                        flex: 1,
                      },
                    ]}>
                    {label}
                  </Text>
                </PressableScale>
              );
            })}

            <View
              style={[
                styles.row,
                {
                  borderColor: theme.colors.borderSoft,
                  borderRadius: theme.radius.md,
                  backgroundColor: theme.colors.surface,
                },
              ]}>
              <AppIcon
                name="auto-scroll"
                size={20}
                color={autoScroll ? theme.colors.primary : theme.colors.textPrimary}
                strokeWidth={1.85}
              />
              <Text
                style={[
                  theme.typography.body,
                  {
                    color: theme.colors.textPrimary,
                    fontWeight: '500',
                    flex: 1,
                  },
                ]}>
                Auto scroll
              </Text>
              <Switch
                value={autoScroll}
                onValueChange={() => onAction('auto_scroll')}
                trackColor={{
                  false: theme.colors.borderSoft,
                  true: theme.colors.primary,
                }}
                thumbColor="#FFFFFF"
                ios_backgroundColor={theme.colors.borderSoft}
                accessibilityLabel="Auto scroll"
              />
            </View>
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    backgroundColor: '#000000',
  },
  sheet: {
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 8,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(128,128,128,0.35)',
    marginBottom: 6,
  },
  row: {
    minHeight: 52,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
