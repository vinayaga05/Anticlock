import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import {
  useIsFocused,
  useNavigation,
  type NavigationProp,
} from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import type { ChatKnockItem, GroupProfileRef } from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { profileDestination } from '@/shared/navigation/businessNavigation';
import type { RootStackParamList } from '@/shared/navigation/types';
import { palette } from '@/shared/theme/colors';
import { knockItemLabel, loadKnockResourcePreview } from '../chatRichModel';
import { isSharedPostUnavailable } from '../useSharedKnockPost';

const icons: Record<ChatKnockItem['kind'], IconName> = {
  clip: 'clapperboard',
  flash: 'zap',
  profile: 'user-round',
  product: 'shopping-bag',
  live: 'video',
};

export function SharedKnockItemCard({
  item,
  viewer,
}: {
  item: ChatKnockItem;
  viewer?: GroupProfileRef | null;
}) {
  const theme = useTheme();
  const focused = useIsFocused();
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const [busy, setBusy] = useState(false);
  const [failedImage, setFailedImage] = useState<string>();
  const opening = useRef(false);
  const label = knockItemLabel[item.kind];
  const resource = item.kind === 'clip' || item.kind === 'flash' ? null : item;
  const query = useQuery({
    queryKey: [
      'knock-resource-preview',
      item.kind,
      item.id,
      item.kind === 'profile' ? item.profileType : null,
      viewer?.type,
      viewer?.id,
    ],
    queryFn:
      resource && viewer
        ? ({ signal }) => loadKnockResourcePreview(resource, viewer, signal)
        : undefined,
    enabled: Boolean(resource && viewer && focused),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchInterval: current =>
      focused && current.state.data && !current.state.error ? 30_000 : false,
    retry: false,
  });
  const preview = query.isError ? undefined : query.data;
  const title = preview?.title?.trim() || label;
  const imageUrl = preview?.imageUrl;
  const unavailable = query.isError && isSharedPostUnavailable(query.error);
  const hasViewer = Boolean(resource && viewer);
  const detail = unavailable
    ? 'Content unavailable'
    : query.isError
    ? 'Could not load preview'
    : hasViewer && !preview
    ? 'Loading preview…'
    : null;
  const canOpen = hasViewer && Boolean(preview);
  const canRetry =
    hasViewer && query.isError && !unavailable && !query.isFetching;
  const action = preview?.live
    ? 'Watch live'
    : resource?.kind === 'live'
    ? 'View session'
    : resource?.kind === 'profile'
    ? 'View profile'
    : 'View product';
  const actionLabel = preview?.live
    ? 'Watch live'
    : `Open ${label.toLowerCase()}`;
  const statusLabel = preview?.live
    ? 'Live now'
    : item.kind === 'profile' && item.profileType === 'business'
    ? 'Business profile'
    : label;
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;

  useEffect(
    () => () => {
      opening.current = false;
    },
    [],
  );

  const open = async () => {
    if (!resource || !viewer || opening.current) return;
    opening.current = true;
    setBusy(true);
    try {
      const latest = await query.refetch({ cancelRefetch: false });
      if (!opening.current || !latest.isSuccess || !navigation.isFocused())
        return;
      if (resource.kind === 'live') {
        navigation.navigate('LiveRoom', { sessionId: resource.id, viewer });
      } else if (resource.kind === 'product') {
        navigation.navigate('ProductDetail', { productId: resource.id });
      } else {
        const destination = profileDestination({
          id: resource.id,
          type: resource.profileType,
        });
        if (destination.screen === 'BusinessProfile')
          navigation.navigate('BusinessProfile', destination.params);
        else navigation.navigate('Profile', destination.params);
      }
    } finally {
      if (opening.current) {
        opening.current = false;
        setBusy(false);
      }
    }
  };

  const frame = [
    styles.card,
    {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderStrong,
      borderRadius: theme.radius.lg,
    },
  ];
  const content = (
    <View style={styles.body}>
      <View
        style={[
          styles.imageTile,
          {
            backgroundColor: theme.colors.primarySoft,
            borderRadius:
              item.kind === 'profile' && item.profileType === 'personal'
                ? theme.radius.pill
                : theme.radius.md,
          },
        ]}
      >
        {imageUrl && imageUrl !== failedImage ? (
          <Image
            key={imageUrl}
            source={{ uri: imageUrl }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            accessible={false}
            accessibilityIgnoresInvertColors
            onError={() => setFailedImage(imageUrl)}
          />
        ) : (
          <AppIcon name={icons[item.kind]} size={22} color={accent} />
        )}
      </View>
      <View style={styles.details}>
        {title !== label || preview?.live ? (
          <View style={styles.statusRow}>
            {preview?.live && (
              <View style={[styles.liveDot, { backgroundColor: accent }]} />
            )}
            <Text
              numberOfLines={1}
              style={[
                theme.typography.caption,
                styles.statusText,
                { color: accent },
              ]}
            >
              {statusLabel}
            </Text>
          </View>
        ) : null}
        <Text
          numberOfLines={2}
          style={[
            theme.typography.bodyBold,
            { color: theme.colors.textPrimary },
          ]}
        >
          {title}
        </Text>
        {detail ? (
          <Text
            style={[
              theme.typography.caption,
              { color: theme.colors.textSecondary },
            ]}
          >
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
  if (!canOpen && !canRetry)
    return (
      <View style={frame} accessibilityLiveRegion="polite">
        {content}
      </View>
    );
  return (
    <PressableScale
      accessibilityLabel={
        canRetry
          ? 'Could not load preview. Retry'
          : `${actionLabel}${title !== label ? ` ${title}` : ''}`
      }
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={
        canRetry
          ? () => {
              void query.refetch();
            }
          : open
      }
      style={frame}
    >
      {content}
      <View
        style={[styles.action, { borderTopColor: theme.colors.borderSoft }]}
      >
        <Text
          style={[
            theme.typography.bodyBold,
            styles.actionLabel,
            { color: accent },
          ]}
          numberOfLines={1}
        >
          {canRetry ? 'Retry preview' : action}
        </Text>
        {busy ? (
          <ActivityIndicator size="small" color={accent} />
        ) : (
          <AppIcon
            name={preview?.live ? 'play' : 'chevron-right'}
            size={16}
            color={accent}
          />
        )}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: {
    width: 256,
    maxWidth: '100%',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  body: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 11,
    gap: 10,
  },
  details: { flex: 1, minWidth: 0, gap: 2 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { flexShrink: 1 },
  imageTile: {
    width: 54,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 38,
    gap: 5,
    paddingHorizontal: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  actionLabel: { flexShrink: 1 },
});
