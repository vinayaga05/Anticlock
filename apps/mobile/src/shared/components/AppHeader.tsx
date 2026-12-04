import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '@/shared/hooks/useTheme';
import { BrandLogo } from '@/shared/components/BrandLogo';
import { IconButton } from '@/shared/components/IconButton';
import { APP_NAME } from '@/shared/constants';
import { useUnreadCount } from '@/shared/api/notificationHooks';

type AppHeaderProps = {
  showBrand?: boolean;
  showActions?: boolean;
  title?: string;
  greeting?: boolean;
  subtitle?: string;
  name?: string;
  onBack?: () => void;
  trailingAction?: React.ReactNode;
};

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export function AppHeader({
  showBrand = true,
  showActions = true,
  title,
  greeting,
  subtitle,
  name = 'there',
  onBack,
  trailingAction,
}: AppHeaderProps) {
  const theme = useTheme();

  return (
    <View style={[styles.wrap, { marginBottom: theme.spacing.sm }]}>
      <View style={styles.row}>
        {onBack ? <IconButton name="back" accessibilityLabel="Back" glass={false} onPress={onBack} /> : null}
        <View style={styles.lead}>
          {greeting ? (
            <>
              <BrandLogo height={36} />
              <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
                {getGreeting()}, {name}
              </Text>
              <Text style={[theme.typography.hero, { color: theme.colors.textPrimary }]}>
                {subtitle ?? 'Your health & lifestyle\nin one place.'}
              </Text>
            </>
          ) : showBrand ? (
            <BrandLogo height={40} showName name={title ?? APP_NAME} />
          ) : (
            <Text style={[theme.typography.title, { color: theme.colors.textPrimary }]}>
              {title}
            </Text>
          )}
        </View>

        {showActions ? <NotificationBell /> : null}
        {trailingAction}
      </View>
    </View>
  );
}

export function NotificationBell({
  variant,
}: {
  variant?: React.ComponentProps<typeof IconButton>['variant'];
} = {}) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const { data } = useUnreadCount();
  const unread = data?.unreadCount ?? 0;

  return (
    <View>
      <IconButton
        name="bell"
        variant={variant}
        accessibilityLabel={unread > 0 ? `Open notifications, ${unread} unread` : 'Open notifications'}
        onPress={() => navigation.navigate('Notifications')}
      />
      {unread > 0 ? (
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={[styles.unreadBadge, { backgroundColor: theme.colors.like }]}>
          <Text style={styles.unreadText}>{unread > 99 ? '99+' : unread}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  unreadBadge: { position: 'absolute', right: 1, top: 1, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, alignItems: 'center', justifyContent: 'center' },
  unreadText: { color: '#fff', fontSize: 9, fontWeight: '800' },
  wrap: {},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  lead: {
    flex: 1,
    gap: 4,
    justifyContent: 'center',
    minHeight: 40,
  },
});
