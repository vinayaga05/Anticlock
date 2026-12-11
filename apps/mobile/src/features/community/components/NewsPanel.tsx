import React from 'react';
import Video from 'react-native-video';
import { Image, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api/client';
import { Card } from '@/shared/components/Card';
import { Button } from '@/shared/components/Button';
import { useTheme } from '@/shared/hooks/useTheme';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { contentQueryKeys } from '@/shared/publishing/contentQueryKeys';

type NewsItem = {
  id: string;
  headline: string;
  caption: string;
  publisher: { displayName: string };
  media?: { id: string; kind: string; url: string }[];
};
export function NewsPanel() {
  const theme = useTheme();
  const { active } = useActiveProfile();
  const query = useQuery({
    queryKey: [
      ...contentQueryKeys.newsFeed,
      active?.id,
      active ? identityProfileType(active) : null,
    ],
    enabled: Boolean(active),
    queryFn: () =>
      apiRequest<{ items: NewsItem[] }>(
        '/v1/content/posts?format=news&limit=50' +
          `&viewerProfileId=${
            active!.id
          }&viewerProfileType=${identityProfileType(active!)}`,
      ),
  });
  if (query.isLoading)
    return (
      <Text style={{ color: theme.colors.textSecondary }}>Loading news…</Text>
    );
  if (query.error)
    return (
      <View style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.textPrimary }}>
          Could not load news.
        </Text>
        <Button
          title="Retry news"
          onPress={() => {
            void query.refetch();
          }}
        />
      </View>
    );
  if (!query.data?.items.length)
    return (
      <View testID="nexus-news-empty-state" style={{ gap: 8 }}>
        <Text
          style={[
            theme.typography.section,
            { color: theme.colors.textPrimary },
          ]}
        >
          No news yet
        </Text>
        <Text style={{ color: theme.colors.textSecondary }}>
          There are no news updates to show yet.
        </Text>
      </View>
    );
  return (
    <View style={{ gap: 12 }}>
      {query.data.items.map(item => (
        <Card key={item.id}>
          <Text
            style={[
              theme.typography.section,
              { color: theme.colors.textPrimary },
            ]}
          >
            {item.headline}
          </Text>
          <Text
            style={[
              theme.typography.caption,
              { color: theme.colors.textSecondary },
            ]}
          >
            {item.publisher.displayName}
          </Text>
          <Text
            style={[theme.typography.body, { color: theme.colors.textPrimary }]}
            selectable
          >
            {item.caption}
          </Text>
          {item.media
            ?.filter(media => media.kind === 'video')
            .map(media => (
              <Video
                key={media.id}
                source={{ uri: media.url }}
                controls
                paused
                resizeMode="contain"
                style={{ width: '100%', height: 220 }}
                accessibilityLabel="News video"
              />
            ))}
          {item.media
            ?.filter(media => media.kind === 'image')
            .map(media => (
              <Image
                key={media.id}
                source={{ uri: media.url }}
                accessibilityLabel="News attachment"
                style={{ width: '100%', height: 200, marginTop: 12 }}
                resizeMode="contain"
              />
            ))}
        </Card>
      ))}
    </View>
  );
}
