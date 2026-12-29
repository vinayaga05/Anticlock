import React from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { glassTokens } from '@/shared/theme/glassTokens';
import type { BusinessBrand } from '../businessProfileModel';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { PressableScale } from '@/shared/components/PressableScale';

export type ProfileColors = {
  background: string;
  surface: string;
  ink: string;
  muted: string;
  line: string;
  soft: string;
  error: string;
};
export function profileColors(dark: boolean): ProfileColors {
  return dark
    ? {
        background: '#101713',
        surface: '#19211C',
        ink: '#F8F2E7',
        muted: '#B3BEB6',
        line: '#344139',
        soft: '#222D25',
        error: '#FFB8BA',
      }
    : {
        background: '#F4F2EB',
        surface: '#FFFDF9',
        ink: '#253029',
        muted: '#68746C',
        line: '#E2E5DD',
        soft: '#EBEEE7',
        error: '#AE3445',
      };
}

export function ProfileAction({
  label,
  icon,
  onPress,
  brand,
  colors,
  primary = false,
  disabled = false,
  pending = false,
}: {
  label: string;
  icon: IconName;
  onPress: () => void;
  brand: BusinessBrand;
  colors: ProfileColors;
  primary?: boolean;
  disabled?: boolean;
  pending?: boolean;
}) {
  return (
    <PressableScale
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || pending }}
      disabled={disabled || pending}
      onPress={onPress}
      style={[
        profileStyles.action,
        {
          backgroundColor: primary ? brand.button : undefined,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      {primary ? null : (
        <GlassBackdrop variant="floating" radius={glassTokens.radius.control} />
      )}
      {pending ? (
        <ActivityIndicator
          size="small"
          color={primary ? '#FFFFFF' : brand.accent}
        />
      ) : (
        <AppIcon
          name={icon}
          size={17}
          color={primary ? '#FFFFFF' : brand.accent}
        />
      )}
      <Text
        style={[
          profileStyles.actionLabel,
          { color: primary ? '#FFFFFF' : colors.ink },
        ]}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

export function ProfileSection({
  number,
  title,
  copy,
  children,
  colors,
  action,
  onAction,
  onLayout,
}: React.PropsWithChildren<{
  number: string;
  title: string;
  copy?: string;
  colors: ProfileColors;
  action?: string;
  onAction?: () => void;
  onLayout?: (y: number) => void;
}>) {
  return (
    <View
      onLayout={event => onLayout?.(event.nativeEvent.layout.y)}
      style={[
        profileStyles.section,
        { backgroundColor: colors.surface, borderColor: colors.line },
      ]}
    >
      <View style={profileStyles.sectionHeading}>
        <View style={{ flex: 1 }}>
          <Text style={[profileStyles.sectionIndex, { color: colors.muted }]}>
            {number} / THE DETAILS
          </Text>
          <Text
            accessibilityRole="header"
            style={[profileStyles.sectionTitle, { color: colors.ink }]}
          >
            {title}
          </Text>
          {copy ? (
            <Text style={[profileStyles.sectionCopy, { color: colors.muted }]}>
              {copy}
            </Text>
          ) : null}
        </View>
        {action && onAction ? (
          <PressableScale
            accessibilityLabel={action}
            onPress={onAction}
            style={profileStyles.sectionLink}
          >
            <Text style={[profileStyles.linkText, { color: colors.ink }]}>
              {action}
            </Text>
            <AppIcon name="chevron-right" size={15} color={colors.ink} />
          </PressableScale>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export function CompactProfileBar({
  name,
  ink,
  topInset,
  onBack,
  onMore,
}: {
  name: string;
  ink: string;
  topInset: number;
  onBack: () => void;
  onMore?: () => void;
}) {
  return (
    <View
      testID="business-compact-header"
      style={[
        profileStyles.compactBar,
        {
          paddingTop: topInset + 5,
        },
      ]}
    >
      <GlassBackdrop variant="floating" radius={0} />
      <PressableScale
        accessibilityLabel="Back"
        onPress={onBack}
        style={profileStyles.menuClose}
      >
        <AppIcon name="back" size={23} color={ink} />
      </PressableScale>
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: ink,
          fontWeight: '600',
          fontSize: 14,
        }}
      >
        {name}
      </Text>
      {onMore ? (
        <PressableScale
          accessibilityLabel="More business options"
          onPress={onMore}
          style={profileStyles.menuClose}
        >
          <AppIcon name="more" size={22} color={ink} />
        </PressableScale>
      ) : null}
    </View>
  );
}

export const profileStyles = StyleSheet.create({
  compactBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 12,
    paddingBottom: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  menuClose: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  action: {
    minHeight: 46,
    minWidth: 100,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: glassTokens.radius.control,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    flexShrink: 1,
  },
  actionLabel: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
  sections: { paddingHorizontal: 20, gap: 16 },
  section: {
    padding: 20,
    borderRadius: 25,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 18,
  },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sectionIndex: {
    fontSize: 8,
    fontWeight: '600',
    letterSpacing: 1.6,
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 24,
    lineHeight: 30,
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
    letterSpacing: -0.4,
  },
  sectionCopy: { marginTop: 6, fontSize: 12, lineHeight: 19 },
  sectionLink: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  linkText: { fontSize: 11, fontWeight: '600' },
});
