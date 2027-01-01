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
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ImageSourcePropType,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { GroupProfile } from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import { glassTokens } from '@/shared/theme/glassTokens';
import { profileKey } from '../groupChatClient';
import { ChatShareTile, type ChatShareAction } from './ChatShareTile';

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
      accessibilityState={{
        disabled: Boolean(disabled || busy),
        busy: Boolean(busy),
      }}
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
  share = false,
}: {
  title: string;
  visible: boolean;
  onClose: () => void;
  actions: ChatShareAction[];
  compact?: boolean;
  share?: boolean;
}) {
  const theme = useTheme();
  const { reduceMotion } = useGlassAccessibility();
  const { width, fontScale } = useWindowDimensions();
  const columns = Math.max(
    1,
    Math.min(
      actions.length,
      5,
      Math.floor((Math.min(width, 520) - 40) / (62 * Math.max(1, fontScale))),
    ),
  );
  const actionRows = share
    ? Array.from({ length: Math.ceil(actions.length / columns) }, (_, index) =>
        actions.slice(index * columns, (index + 1) * columns),
      )
    : [];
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
      animationType={
        share && Platform.OS === 'ios' && !reduceMotion ? 'fade' : 'none'
      }
      visible={visible}
      onRequestClose={onClose}
      onDismiss={() => {
        const action = afterDismiss.current;
        afterDismiss.current = null;
        action?.();
      }}
    >
      <SafeAreaView
        edges={share ? ['left', 'right'] : ['bottom', 'left', 'right']}
        style={[
          styles.modal,
          { backgroundColor: theme.colors.overlay },
          share && styles.shareModal,
        ]}
      >
        {share ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss attachments"
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <SafeAreaView
          edges={share ? ['bottom'] : []}
          accessibilityViewIsModal
          style={[
            styles.modalCard,
            share && [
              styles.shareCard,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.borderStrong,
              },
            ],
          ]}
        >
          {!share ? (
            <GlassBackdrop variant="sheet" radius={glassTokens.radius.sheet} />
          ) : null}
          {share ? (
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[
                styles.shareHandle,
                { backgroundColor: theme.colors.border },
              ]}
            />
          ) : null}
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.modalActions,
              share && styles.shareActions,
            ]}
          >
            <View style={styles.modalHeading}>
              <Text
                accessibilityRole="header"
                style={[
                  theme.typography.section,
                  styles.titleArea,
                  share && styles.shareTitle,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {title}
              </Text>
              <IconButton
                name="x"
                accessibilityLabel="Close menu"
                variant="surface"
                onPress={onClose}
              />
            </View>
            {share ? (
              <View style={styles.shareGrid}>
                {actionRows.map(row => (
                  <View key={row[0].title} style={styles.shareRow}>
                    {row.map(action => (
                      <ChatShareTile
                        key={action.title}
                        action={action}
                        columns={columns}
                        onPress={() => choose(action.onPress)}
                      />
                    ))}
                  </View>
                ))}
              </View>
            ) : (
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
            )}
          </ScrollView>
        </SafeAreaView>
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
    justifyContent: 'flex-end',
    paddingHorizontal: 12,
  },
  modalCard: { maxHeight: '86%', marginBottom: 12 },
  modalActions: { gap: 8, padding: 16 },
  modalHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  compactActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fullActions: { gap: 8 },
  actionCell: { width: '48%', flexGrow: 1 },
  shareModal: { paddingHorizontal: 0 },
  shareCard: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    marginBottom: 0,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    overflow: 'hidden',
  },
  shareHandle: {
    width: 34,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 12,
  },
  shareActions: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 20,
    gap: 16,
  },
  shareTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
  },
  shareGrid: { gap: 12 },
  shareRow: { flexDirection: 'row' },
});
