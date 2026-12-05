import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { useTheme } from '@/shared/hooks/useTheme';
import type { GroupProfileRef } from '@anticlock/contracts';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import type { RootStackParamList } from '@/shared/navigation/types';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import type { LiveSession } from './liveApi';

export const liveColors = {
  background: '#121319',
  panel: 'rgba(16,17,24,0.88)',
  text: '#FFFFFF',
  muted: '#E2E3EA',
  accent: '#B2A4FC',
  badge: '#B12050',
  error: '#FFC0CC',
};

export function LiveBadge({ label = 'LIVE' }: { label?: string }) {
  return (
    <Text style={[styles.badge, label !== 'LIVE' && styles.neutralBadge]}>
      {label}
    </Text>
  );
}

export function OpenLiveBadge({
  session,
  viewer,
}: {
  session: LiveSession;
  viewer?: GroupProfileRef | null;
}) {
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`Watch ${session.hostProfile.displayName} live`}
      style={styles.badgeButton}
      onPress={() =>
        navigation.navigate('LiveRoom', {
          sessionId: session.id,
          viewer: viewer ?? undefined,
        })
      }
    >
      <LiveBadge />
    </PressableScale>
  );
}

export function LiveAvatar({
  session,
  viewer,
}: {
  session: LiveSession;
  viewer?: GroupProfileRef | null;
}) {
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const theme = useTheme();
  const host = session.hostProfile;
  return (
    <PressableScale
      style={styles.trayItem}
      accessibilityRole="button"
      accessibilityLabel={`${host.displayName} is live. Watch ${session.title}`}
      onPress={() =>
        navigation.navigate('LiveRoom', {
          sessionId: session.id,
          viewer: viewer ?? undefined,
        })
      }
    >
      <View style={styles.liveRing}>
        <ProfileAvatar
          plain
          name={host.displayName}
          uri={host.avatarUrl}
          business={host.type === 'business'}
          size={56}
        />
        <View style={styles.trayBadge}>
          <LiveBadge />
        </View>
      </View>
      <Text
        style={[styles.trayLabel, { color: theme.colors.textPrimary }]}
        numberOfLines={2}
      >
        {host.displayName}
      </Text>
    </PressableScale>
  );
}

export function LiveAction({
  label,
  onPress,
  icon,
  emphasis,
  disabled,
  busy,
  style,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  emphasis?: 'primary' | 'danger';
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const foreground =
    emphasis === 'primary' ? liveColors.background : liveColors.text;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: disabled || busy }}
      accessibilityLabel={label}
      disabled={disabled || busy}
      style={[
        styles.action,
        emphasis === 'primary' && styles.primary,
        emphasis === 'danger' && styles.danger,
        (disabled || busy) && styles.disabled,
        style,
      ]}
      onPress={onPress}
    >
      {!emphasis ? <GlassBackdrop variant="media" radius={20} /> : null}
      {busy ? (
        <ActivityIndicator color={foreground} />
      ) : icon ? (
        <AppIcon name={icon} size={18} color={foreground} />
      ) : null}
      <Text style={[styles.actionText, { color: foreground }]}>{label}</Text>
    </PressableScale>
  );
}

export function LiveNotice({
  title,
  detail,
  loading,
  children,
}: React.PropsWithChildren<{
  title: string;
  detail?: string;
  loading?: boolean;
}>) {
  return (
    <View style={styles.notice}>
      {loading ? <ActivityIndicator color={liveColors.accent} /> : null}
      <Text accessibilityRole="header" style={styles.noticeTitle}>
        {title}
      </Text>
      {detail ? <Text style={styles.noticeDetail}>{detail}</Text> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    color: liveColors.text,
    backgroundColor: liveColors.badge,
    borderRadius: 5,
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 3,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  neutralBadge: { backgroundColor: '#443574' },
  badgeButton: {
    minHeight: 48,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  trayItem: { width: 72, alignItems: 'center', gap: 6 },
  liveRing: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2,
    borderColor: liveColors.badge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trayBadge: { position: 'absolute', bottom: -4, alignSelf: 'center' },
  trayLabel: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  action: {
    minHeight: 48,
    overflow: 'hidden',
    borderRadius: 20,
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  primary: { backgroundColor: liveColors.accent },
  danger: { backgroundColor: liveColors.badge },
  disabled: { opacity: 0.6 },
  actionText: {
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
  },
  notice: {
    flex: 1,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    padding: 24,
    justifyContent: 'center',
    alignItems: 'stretch',
    gap: 16,
  },
  noticeTitle: {
    color: liveColors.text,
    fontSize: 25,
    fontWeight: '800',
    textAlign: 'center',
  },
  noticeDetail: { color: liveColors.muted, fontSize: 15, textAlign: 'center' },
});
