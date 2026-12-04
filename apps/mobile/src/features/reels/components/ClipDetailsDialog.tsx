import React from 'react';
import { Alert, Linking, type AlertButton } from 'react-native';
import { useQueries } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api/client';
import type { ContentViewerProfile } from '@/shared/api/contentEngagement';
import type { ContentProfileSummary } from '@/shared/api/storyHooks';
import { GlassActionDialog } from '@/shared/components/GlassActionDialog';
import { contentQueryKeys } from '@/shared/publishing/contentQueryKeys';
import type { ReelItem } from '@/shared/types';

type Props = {
  metadata?: ReelItem['contentMetadata'];
  viewer?: ContentViewerProfile;
  onOpenProfile: (id: string) => void;
  onClose: () => void;
};

export function ClipDetailsDialog({ metadata, viewer, onOpenProfile, onClose }: Props) {
  const tags = [...new Set(metadata?.taggedUserIds ?? [])].slice(0, 20);
  const viewerQuery = viewer
    ? `?viewerProfileType=${encodeURIComponent(viewer.type)}&viewerProfileId=${encodeURIComponent(viewer.id)}`
    : '';
  const people = useQueries({
    queries: tags.map(id => ({
      queryKey: [...contentQueryKeys.profile('personal', id), viewer?.type ?? '', viewer?.id ?? ''],
      queryFn: async ({ signal }) => {
        const { profile } = await apiRequest<{ profile: ContentProfileSummary }>(
          `/v1/content/profiles/personal/${encodeURIComponent(id)}${viewerQuery}`,
          { signal },
        );
        return profile;
      },
      staleTime: 15_000,
      retry: false,
    })),
  });
  const buttons: AlertButton[] = [];
  const location = metadata?.location;
  if (location) {
    const query = location.latitude != null && location.longitude != null
      ? `${location.latitude},${location.longitude}`
      : location.name;
    buttons.push({
      text: `Open ${location.name} in Maps`,
      onPress: () => {
        const uri = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
        void Linking.openURL(uri).catch(() => Alert.alert('Couldn’t open Maps', 'Please try again.'));
      },
    });
  }
  for (const person of people) {
    const publisher = person.data?.publisher;
    if (publisher) {
      buttons.push({ text: publisher.displayName, onPress: () => onOpenProfile(publisher.id) });
    }
  }
  buttons.push({ text: 'Close', style: 'cancel' });
  const hashtags = metadata?.hashtags.map(hashtag => `#${hashtag.replace(/^#+/, '')}`).join(' ');
  const tagStatus = people.some(person => person.isLoading) ? 'Loading tagged people…' : undefined;
  return (
    <GlassActionDialog
      content={{ title: 'Clip details', message: [hashtags, tagStatus].filter(Boolean).join('\n\n'), buttons }}
      onClose={onClose}
    />
  );
}
