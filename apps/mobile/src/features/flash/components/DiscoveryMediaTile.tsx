import React from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { formatEngagementCount } from '@/shared/utils/formatEngagementCount';
import { flashImageDeliveryUrl } from '@/shared/publishing/flashImageDelivery';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';

type Props = {
  title: string;
  subtitle?: string;
  imageUrl?: string;
  video?: boolean;
  viewCount?: number;
  style?: StyleProp<ViewStyle>;
  onPress: () => void;
};

export function DiscoveryMediaTile({ title, subtitle, imageUrl, video, viewCount, style, onPress }: Props) {
  const { colors } = useTheme();
  const showTitle = !imageUrl || Boolean(subtitle);
  return (
    <PressableScale
      accessibilityLabel={title}
      onPress={onPress}
      style={[styles.tile, { backgroundColor: colors.surfaceMuted }, style]}>
      {imageUrl ? (
        <Image source={{ uri: flashImageDeliveryUrl(imageUrl) }} resizeMode="cover" style={StyleSheet.absoluteFill} />
      ) : (
        <AppIcon name={video ? 'reels' : 'save'} size={22} color={colors.textSecondary} />
      )}
      {video ? (
        <View style={styles.videoMark}>
          <Svg width={15} height={18} viewBox="0 0 15 18">
            <Rect x={0.5} y={0.5} width={14} height={17} rx={4} fill="#FFFFFF" />
            <Path d="M6 5.5L10.5 9L6 12.5Z" fill="#111111" />
          </Svg>
        </View>
      ) : null}
      {showTitle || typeof viewCount === 'number' ? (
        <View style={[styles.caption, imageUrl ? styles.scrim : null]}>
          {showTitle ? <Text numberOfLines={2} style={[styles.title, { color: imageUrl ? '#FFFFFF' : colors.textPrimary }]}>{title}</Text> : null}
          {subtitle ? <Text numberOfLines={2} style={{ color: imageUrl ? '#FFFFFF' : colors.textSecondary }}>{subtitle}</Text> : null}
          {typeof viewCount === 'number' ? (
            <View style={styles.views}>
              <AppIcon name="eye" size={13} strokeWidth={2} color={imageUrl ? '#FFFFFF' : colors.textSecondary} />
              <Text style={[styles.viewCount, { color: imageUrl ? '#FFFFFF' : colors.textSecondary }]}>{formatEngagementCount(viewCount)}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  tile: { width: '32%', aspectRatio: 3 / 4, borderRadius: 0, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  videoMark: { position: 'absolute', top: 7, right: 7 },
  caption: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: 7, paddingVertical: 5 },
  scrim: { backgroundColor: 'rgba(0, 0, 0, 0.24)' },
  views: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  viewCount: { fontSize: 13, fontWeight: '600' },
  title: { fontWeight: '700' },
});
