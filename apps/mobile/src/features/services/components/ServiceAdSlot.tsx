import React, { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import type { ServiceDetailAd } from '@anticlock/contracts';
import { useTheme } from '@/shared/hooks/useTheme';

export function ServiceAdSlot({ ad }: { ad: ServiceDetailAd }) {
  const theme = useTheme();
  const [imageFailed, setImageFailed] = useState(false);
  if (imageFailed) return null;

  return (
    <View
      style={[
        styles.banner,
        { borderRadius: theme.radius['2xl'], ...theme.shadows.card },
      ]}
      testID="service-ad"
    >
      <Image
        source={{ uri: ad.imageUrl }}
        style={styles.image}
        resizeMode="cover"
        accessible
        accessibilityLabel={ad.title}
        onError={() => setImageFailed(true)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { height: 170, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
});
