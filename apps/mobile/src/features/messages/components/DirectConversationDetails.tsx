import { ScrollView } from '@/shared/components/ScrollToTop';
import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { GroupPage } from './GroupChatUI';

export type ConversationDetailAction = {
  id: string;
  label: string;
  icon: IconName;
  onPress: () => void;
  value?: string;
  description?: string;
  destructive?: boolean;
  disabled?: boolean;
  busy?: boolean;
};

export type ConversationDetailSection = {
  key: string;
  title?: string;
  rows: readonly ConversationDetailAction[];
};

type Props = {
  name: string;
  subtitle?: string | null;
  avatarUrl?: string | null;
  business?: boolean;
  onBack: () => void;
  onEdit?: () => void;
  quickActions?: readonly ConversationDetailAction[];
  groups?: React.ReactNode;
  sections: readonly ConversationDetailSection[];
};

export function DirectConversationDetails({
  name,
  subtitle,
  avatarUrl,
  business,
  onBack,
  onEdit,
  quickActions = [],
  groups,
  sections,
}: Props) {
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const span = width < 360 || fontScale > 1.25 ? '47%' : '21%';
  const accent =
    theme.mode === 'dark' ? theme.colors.textPrimary : theme.colors.primary;

  return (
    <GroupPage
      title="Conversation details"
      onBack={onBack}
      action={
        onEdit ? (
          <PressableScale
            accessibilityLabel="Edit contact name"
            onPress={onEdit}
            style={[styles.edit, { backgroundColor: theme.colors.primarySoft }]}
          >
            <Text style={[theme.typography.bodyBold, { color: accent }]}>
              Edit
            </Text>
          </PressableScale>
        ) : undefined
      }
    >
      <ScrollView contentContainerStyle={styles.content}>
        <View
          style={[
            styles.identity,
            { backgroundColor: theme.colors.primarySoft },
          ]}
        >
          <View style={styles.identityRow}>
            <ProfileAvatar
              name={name}
              uri={avatarUrl}
              size={72}
              business={business}
              plain
            />
            <View style={styles.flex}>
              <Text
                accessibilityRole="header"
                style={[
                  theme.typography.title,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {name}
              </Text>
              {subtitle ? (
                <Text
                  style={[
                    theme.typography.bodySmall,
                    styles.subtitle,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  {subtitle}
                </Text>
              ) : null}
            </View>
          </View>
          {quickActions.length > 0 ? (
            <View style={styles.quickActions}>
              {quickActions.map(action => (
                <PressableScale
                  key={action.id}
                  testID={`conversation-details-${action.id}`}
                  accessibilityLabel={action.label}
                  accessibilityState={{
                    disabled: Boolean(action.disabled || action.busy),
                    busy: Boolean(action.busy),
                  }}
                  disabled={action.disabled || action.busy}
                  onPress={action.onPress}
                  style={[
                    styles.quickAction,
                    { flexBasis: span, backgroundColor: theme.colors.surface },
                    action.disabled && styles.disabled,
                  ]}
                >
                  {action.busy ? (
                    <ActivityIndicator size="small" color={accent} />
                  ) : (
                    <AppIcon name={action.icon} color={accent} size={21} />
                  )}
                  <Text
                    style={[
                      theme.typography.bodySmall,
                      styles.quickLabel,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {action.label}
                  </Text>
                </PressableScale>
              ))}
            </View>
          ) : null}
        </View>
        {sections.length === 0 ? groups : null}
        {sections.map((section, index) => (
          <React.Fragment key={section.key}>
            {section.rows.length > 0 ? (
              <View style={styles.section}>
                {section.title ? (
                  <Text
                    accessibilityRole="header"
                    style={[
                      theme.typography.bodyBold,
                      styles.sectionTitle,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {section.title}
                  </Text>
                ) : null}
                <View
                  style={[
                    styles.card,
                    {
                      backgroundColor: theme.colors.surface,
                      borderColor: theme.colors.borderSoft,
                    },
                  ]}
                >
                  {section.rows.map((action, index) => (
                    <DetailRow
                      key={action.id}
                      action={action}
                      divided={index > 0}
                    />
                  ))}
                </View>
              </View>
            ) : null}
            {index === 0 ? groups : null}
          </React.Fragment>
        ))}
      </ScrollView>
    </GroupPage>
  );
}

function DetailRow({
  action,
  divided,
}: {
  action: ConversationDetailAction;
  divided: boolean;
}) {
  const theme = useTheme();
  const tint = action.destructive
    ? theme.colors.error
    : theme.colors.textPrimary;
  const label = [action.label, action.value, action.description]
    .filter(Boolean)
    .join(', ');
  return (
    <PressableScale
      testID={`conversation-details-${action.id}`}
      accessibilityLabel={label}
      accessibilityState={{
        disabled: Boolean(action.disabled || action.busy),
        busy: Boolean(action.busy),
      }}
      disabled={action.disabled || action.busy}
      onPress={action.onPress}
      style={[
        styles.row,
        divided && {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: theme.colors.borderSoft,
        },
        action.disabled && styles.disabled,
      ]}
    >
      <View
        style={[styles.icon, { backgroundColor: theme.colors.surfaceMuted }]}
      >
        <AppIcon name={action.icon} color={tint} size={19} />
      </View>
      <View style={styles.flex}>
        <Text style={[theme.typography.bodyBold, { color: tint }]}>
          {action.label}
        </Text>
        {action.description ? (
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            {action.description}
          </Text>
        ) : null}
      </View>
      {action.value ? (
        <Text
          style={[
            theme.typography.bodySmall,
            styles.value,
            { color: theme.colors.textSecondary },
          ]}
        >
          {action.value}
        </Text>
      ) : null}
      {action.busy ? (
        <ActivityIndicator size="small" color={tint} />
      ) : (
        <AppIcon
          name="chevron-right"
          color={theme.colors.textSecondary}
          size={16}
        />
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    padding: 16,
    paddingBottom: 28,
    gap: 20,
  },
  edit: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 15,
    justifyContent: 'center',
  },
  identity: { padding: 16, borderRadius: 22, gap: 16 },
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  flex: { flex: 1, minWidth: 0 },
  subtitle: { marginTop: 4 },
  quickActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickAction: {
    flexGrow: 1,
    minHeight: 64,
    padding: 8,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  quickLabel: { textAlign: 'center' },
  disabled: { opacity: 0.48 },
  section: { gap: 6 },
  sectionTitle: { paddingHorizontal: 4 },
  card: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  icon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  value: { maxWidth: '34%', textAlign: 'right' },
});
