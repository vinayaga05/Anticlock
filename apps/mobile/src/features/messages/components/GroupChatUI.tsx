import React, {
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ImageSourcePropType,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { GroupProfile } from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { profileKey } from '../groupChatClient';

export function groupDisplayName(
  name: string | null | undefined,
  members: readonly GroupProfile[],
) {
  if (name?.trim()) return name;
  const names = members.map(member => member.displayName).filter(Boolean);
  if (names.length > 3)
    return `${names.slice(0, 3).join(', ')} +${names.length - 3}`;
  return names.join(', ') || 'Group chat';
}

export function GroupAvatar({
  members,
  photoSource,
  size = 48,
}: {
  name?: string | null;
  members: readonly GroupProfile[];
  photoSource?: ImageSourcePropType;
  size?: number;
}) {
  const theme = useTheme();
  const [failedSource, setFailedSource] = useState<string>();
  const sourceKey =
    photoSource &&
    typeof photoSource === 'object' &&
    !Array.isArray(photoSource)
      ? photoSource.uri
      : undefined;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.avatar, { width: size, height: size }]}
    >
      {photoSource && (!sourceKey || failedSource !== sourceKey) ? (
        <Image
          source={
            typeof photoSource === 'object' && !Array.isArray(photoSource)
              ? [photoSource]
              : photoSource
          }
          accessibilityIgnoresInvertColors
          onError={() => setFailedSource(sourceKey)}
          style={{ width: size, height: size, borderRadius: size / 2 }}
        />
      ) : members.length > 1 ? (
        members.slice(0, 2).map((member, index) => (
          <View
            key={profileKey(member)}
            style={[
              styles.stackedAvatar,
              {
                backgroundColor: theme.colors.background,
                borderRadius: size / 2,
                left: index ? undefined : 0,
                right: index ? 0 : undefined,
                top: index ? undefined : 0,
                bottom: index ? 0 : undefined,
              },
            ]}
          >
            <ProfileAvatar
              plain
              name={member.displayName}
              uri={member.avatarUrl}
              size={Math.floor(size * 0.64)}
              business={member.type === 'business'}
            />
          </View>
        ))
      ) : members[0] ? (
        <ProfileAvatar
          plain
          name={members[0].displayName}
          uri={members[0].avatarUrl}
          size={size}
          business={members[0].type === 'business'}
        />
      ) : (
        <View
          style={[
            styles.avatarPlaceholder,
            {
              backgroundColor: theme.colors.primarySoft,
              borderRadius: size / 2,
            },
          ]}
        >
          <AppIcon
            name="users"
            size={size * 0.44}
            color={theme.colors.primary}
          />
        </View>
      )}
    </View>
  );
}

export function GroupPage({
  children,
  title,
  subtitle,
  onBack,
  header,
  leading,
  action,
}: PropsWithChildren<{
  title?: string;
  subtitle?: string;
  onBack: () => void;
  header?: ReactNode;
  leading?: ReactNode;
  action?: ReactNode;
}>) {
  const theme = useTheme();
  return (
    <SafeAreaView
      style={[styles.page, { backgroundColor: theme.colors.background }]}
      edges={['top', 'bottom', 'left', 'right']}
    >
      <View
        style={[styles.header, { borderBottomColor: theme.colors.borderSoft }]}
      >
        <IconButton name="back" accessibilityLabel="Back" onPress={onBack} />
        {leading}
        {header ?? (
          <View style={styles.titleArea}>
            <Text
              accessibilityRole="header"
              style={[
                theme.typography.section,
                { color: theme.colors.textPrimary },
              ]}
            >
              {title}
            </Text>
            {subtitle ? (
              <Text
                style={[
                  theme.typography.caption,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {subtitle}
              </Text>
            ) : null}
          </View>
        )}
        {action}
      </View>
      {children}
    </SafeAreaView>
  );
}

export function GroupButton({
  title,
  onPress,
  disabled,
  busy,
  variant = 'secondary',
  icon,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  variant?: 'primary' | 'secondary' | 'destructive';
  icon?: IconName;
}) {
  const theme = useTheme();
  const primary = variant === 'primary';
  const text = primary
    ? '#FFFFFF'
    : variant === 'destructive'
    ? theme.colors.error
    : theme.colors.textPrimary;
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityLabel={title}
      accessibilityState={{ disabled: Boolean(disabled || busy), busy: Boolean(busy) }}
      style={[
        styles.button,
        {
          opacity: disabled && !busy ? 0.45 : 1,
          backgroundColor: primary
            ? theme.colors.primary
            : theme.colors.surfaceMuted,
          borderRadius: theme.radius.pill,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={text} />
      ) : icon ? (
        <AppIcon name={icon} size={18} color={text} />
      ) : null}
      <Text
        style={[theme.typography.label, styles.buttonText, { color: text }]}
      >
        {title}
      </Text>
    </PressableScale>
  );
}

export function GroupStatus({
  title,
  message,
  loading,
  action,
}: {
  title?: string;
  message?: string;
  loading?: boolean;
  action?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={styles.status}>
      {loading ? <ActivityIndicator color={theme.colors.primary} /> : null}
      {title ? (
        <Text
          accessibilityRole="header"
          style={[
            theme.typography.section,
            styles.center,
            { color: theme.colors.textPrimary },
          ]}
        >
          {title}
        </Text>
      ) : null}
      {message ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[
            theme.typography.body,
            styles.center,
            { color: theme.colors.textSecondary },
          ]}
        >
          {message}
        </Text>
      ) : null}
      {action}
    </View>
  );
}

export function GroupError({ message }: { message: string }) {
  const theme = useTheme();
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={[theme.typography.caption, { color: theme.colors.error }]}
    >
      {message}
    </Text>
  );
}

export function GroupActions({
  title,
  visible,
  onClose,
  actions,
  compact,
}: {
  title: string;
  visible: boolean;
  onClose: () => void;
  actions: {
    title: string;
    onPress: () => void;
    icon?: IconName;
    disabled?: boolean;
  }[];
  compact?: boolean;
}) {
  const theme = useTheme();
  const afterDismiss = useRef<(() => void) | null>(null);
  const choose = (action: () => void) => {
    // iOS cannot present a native picker while this modal is dismissing.
    if (Platform.OS === 'ios') afterDismiss.current = action;
    onClose();
    if (Platform.OS !== 'ios') action();
  };
  return (
    <Modal
      transparent
      animationType="none"
      visible={visible}
      onRequestClose={onClose}
      onDismiss={() => {
        const action = afterDismiss.current;
        afterDismiss.current = null;
        action?.();
      }}
    >
      <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.modal}>
        <View
          accessibilityViewIsModal
          style={[
            styles.modalCard,
            {
              backgroundColor: theme.colors.background,
              borderRadius: theme.radius.lg,
            },
          ]}
        >
          <ScrollView contentContainerStyle={styles.modalActions}>
            <View style={styles.modalHeading}>
              <Text
                accessibilityRole="header"
                style={[
                  theme.typography.section,
                  styles.titleArea,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {title}
              </Text>
              <IconButton name="x" accessibilityLabel="Close menu" onPress={onClose} />
            </View>
            <View style={compact ? styles.compactActions : styles.fullActions}>
              {actions.map(action => (
                <View
                  key={action.title}
                  style={compact ? styles.actionCell : undefined}
                >
                  <GroupButton
                    title={action.title}
                    icon={action.icon}
                    disabled={action.disabled}
                    onPress={() => choose(action.onPress)}
                  />
                </View>
              ))}
            </View>
          </ScrollView>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: {
    minHeight: 62,
    paddingVertical: 6,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleArea: { flex: 1, minWidth: 0, gap: 2 },
  avatar: { position: 'relative' },
  avatarPlaceholder: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  stackedAvatar: { position: 'absolute', padding: 1.5 },
  button: {
    minHeight: 48,
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  buttonText: { textAlign: 'center', flexShrink: 1 },
  status: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 28,
    paddingVertical: 20,
  },
  center: { textAlign: 'center' },
  modal: {
    flex: 1,
    backgroundColor: '#00000070',
    justifyContent: 'flex-end',
    paddingHorizontal: 12,
  },
  modalCard: { maxHeight: '86%', marginBottom: 12 },
  modalActions: { gap: 8, padding: 16 },
  modalHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  compactActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fullActions: { gap: 8 },
  actionCell: { width: '48%', flexGrow: 1 },
});
