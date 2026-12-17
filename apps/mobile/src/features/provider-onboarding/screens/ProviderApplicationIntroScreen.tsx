import React, { useState } from 'react';
import type { BusinessType } from '@anticlock/contracts';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { Button } from '@/shared/components/Button';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';
import { isApiEnabled } from '@/shared/api/config';
import { PressableScale } from '@/shared/components/PressableScale';

export function ProviderApplicationIntroScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState<BusinessType>();
  return (
    <ScreenContainer
      tabAware={false}
      contentStyle={{ paddingTop: insets.top + 16 }}
    >
      <View style={styles.content}>
        <View
          style={[styles.hero, { backgroundColor: theme.colors.primarySoft }]}
        >
          <View
            style={[styles.heroIcon, { backgroundColor: theme.colors.primary }]}
          >
            <AppIcon name="shop" size={26} color="#FFFFFF" />
          </View>
          <View style={styles.heroCopy}>
            <Text
              style={[styles.eyebrow, { color: theme.colors.primaryMuted }]}
            >
              GROW WITH KNOCK
            </Text>
            <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
              Grow your business with us
            </Text>
          </View>
        </View>
        <Text style={[styles.body, { color: theme.colors.textSecondary }]}>
          Choose how you want customers to discover you.
        </Text>
        {!isApiEnabled ? (
          <Text style={[styles.banner, { color: theme.colors.textSecondary }]}>
            Connect to Knock to create or resume your saved business
            application.
          </Text>
        ) : null}
        {(
          [
            {
              type: 'SERVICE_PROVIDER',
              title: 'Become a Service Provider',
              copy: 'For professionals offering services: plumbers, electricians, tutors, beauty professionals and repair technicians.',
              domain: 'Customers find you in Needs',
            },
            {
              type: 'ECOMMERCE_SELLER',
              title: 'Open a Shop / Become an E-commerce Seller',
              copy: 'For merchants selling physical products: grocery, mobiles, clothing, electronics and bakeries.',
              domain: 'Customers find you in Shops',
            },
          ] as const
        ).map(option => (
          <PressableScale
            key={option.type}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected === option.type }}
            accessibilityLabel={`${option.title}. ${option.domain}`}
            onPress={() => setSelected(option.type)}
            style={[
              styles.option,
              {
                backgroundColor: theme.colors.surface,
                borderColor:
                  selected === option.type
                    ? theme.colors.primary
                    : theme.colors.borderSoft,
              },
            ]}
          >
            <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
              {option.title}
            </Text>
            <Text style={[styles.body, { color: theme.colors.textSecondary }]}>
              {option.copy}
            </Text>
            <Text style={[styles.discovery, { color: theme.colors.primary }]}>
              {option.domain}
            </Text>
          </PressableScale>
        ))}
        <Button
          title="Continue"
          disabled={!selected || !isApiEnabled}
          onPress={() =>
            selected &&
            navigation.navigate('ProviderApplicationStart', {
              businessType: selected,
              resumeExisting: true,
            })
          }
        />
        <Button
          title="View my businesses"
          variant="secondary"
          onPress={() => navigation.navigate('ProviderBusinesses')}
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  option: { padding: 18, borderWidth: 1.5, borderRadius: 18, gap: 10 },
  discovery: { fontSize: 14, fontWeight: '700' },
  content: {
    padding: 20,
    gap: 16,
  },
  hero: {
    alignItems: 'center',
    borderRadius: 22,
    flexDirection: 'row',
    gap: 14,
    padding: 18,
  },
  heroIcon: {
    alignItems: 'center',
    borderRadius: 18,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  heroCopy: {
    flex: 1,
    gap: 3,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  title: {
    fontSize: 21,
    fontWeight: '800',
    letterSpacing: -0.35,
  },
  body: {
    fontSize: 16,
    lineHeight: 24,
  },
  banner: {
    fontSize: 14,
  },
});
