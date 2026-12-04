import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Coins, Gift } from 'lucide-react-native';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { useTheme } from '@/shared/hooks/useTheme';
import { glassTokens } from '@/shared/theme/glassTokens';
import { useReferralOffer, useRewards } from './api';
import { formatCredits, offerHeadline } from './referralCode';
import { useReferralColors } from './referralColors';

export function ReferralProfileTiles({
  userId,
  onRefer,
  onRewards,
}: {
  userId: string;
  onRefer: () => void;
  onRewards: () => void;
}) {
  const theme = useTheme();
  const colors = useReferralColors();
  const { width, fontScale } = useWindowDimensions();
  const offer = useReferralOffer(userId).data;
  const rewards = useRewards(userId, offer?.enabled === true).data;
  if (!offer?.enabled) return null;
  const stacked = fontScale > 1.25 || width < 335;

  const tiles = [
    {
      title: 'Refer & Earn',
      detail: offer.offer ? offerHeadline(offer.offer) : 'View referral offer',
      Icon: Gift,
      onPress: onRefer,
    },
    {
      title: 'My Rewards',
      detail: rewards
        ? `${formatCredits(rewards.availablePaise)} available`
        : 'View Knock Credits',
      Icon: Coins,
      onPress: onRewards,
    },
  ];

  return (
    <View style={[styles.tiles, stacked && styles.stack]}>
      {tiles.map(({ title, detail, Icon, onPress }) => (
        <Pressable
          key={title}
          accessibilityRole="button"
          accessibilityLabel={`${title}, ${detail}`}
          onPress={onPress}
          style={({ pressed }) => [
            styles.tile,
            !stacked && styles.tileHalf,
            { opacity: pressed ? 0.68 : 1 },
          ]}
        >
          <GlassBackdrop variant="floating" radius={glassTokens.radius.card} />
          <Icon accessible={false} size={21} color={colors.periwinkleText} />
          <View style={styles.copy}>
            <Text
              style={[
                theme.typography.bodyBold,
                { color: colors.periwinkleText },
              ]}
            >
              {title}
            </Text>
            <Text
              style={[
                theme.typography.bodySmall,
                { color: colors.periwinkleText },
              ]}
            >
              {detail}
            </Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', gap: 8 },
  stack: { flexDirection: 'column' },
  tile: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    padding: 12,
    minHeight: 58,
  },
  tileHalf: { flex: 1 },
  copy: { flex: 1, minWidth: 0 },
});
