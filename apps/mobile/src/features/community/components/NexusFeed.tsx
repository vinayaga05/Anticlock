import React, { useCallback, useRef, useState } from 'react';
import { Alert, FlatList, Share, StyleSheet, Text, View, type ViewToken } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import type { Complaint, ExploreEvent } from '@anticlock/contracts';
import { apiRequest } from '@/shared/api/client';
import { useComplaintsQuery } from '@/shared/api/complaintHooks';
import { setContentPostLike } from '@/shared/api/contentEngagement';
import { useSaveExploreEventMutation } from '@/shared/api/exploreHooks';
import { Button } from '@/shared/components/Button';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { CaptionPreview } from '@/shared/components/CaptionPreview';
import { PhotoViewer } from '@/shared/components/PhotoViewer';
import { FlashActionRow } from '@/features/flash/components/FlashActionRow';
import { FlashMediaCarousel } from '@/features/flash/components/FlashMediaCarousel';
import { flashPostLayout } from '@/features/flash/components/flashPostLayout';
import { flashPostTime } from '@/features/flash/flashVideoItems';
import type { PostMedia } from '@/shared/data/flash/types';
import { MainTabVerticalScrollBoundary } from '@/shared/navigation/MainTabGestures';
import { useTabBarBottomInset } from '@/shared/navigation/tabBarInset';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { contentQueryKeys } from '@/shared/publishing/contentQueryKeys';
import { relativeTimeLabel } from '@/shared/publishing/contentPostMappers';
import { useAuth } from '@/shared/context/AuthProvider';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';

type NewsPost = {
  id: string; headline: string; caption: string; createdAt: string; publishedAt?: string;
  publisher: { displayName: string; avatarUrl?: string | null };
  location?: { name: string } | null;
  media?: { id: string; kind: string; url: string; posterUrl?: string | null; thumbnailUrl?: string | null; width?: number | null; height?: number | null }[];
  likeCount?: number; commentCount?: number; viewerHasLiked?: boolean;
};
type FeedItem = { kind: 'news'; item: NewsPost } | { kind: 'event'; item: ExploreEvent } | { kind: 'complaint'; item: Complaint };
export type NexusFeedFilter = 'all' | 'events' | 'news' | 'complaints';

const feedKey = (entry: FeedItem) => `${entry.kind}:${entry.item.id}`;
const videoViewability = { itemVisiblePercentThreshold: 60 };

export function NexusFeed({ filter, events, search, eventsLoading, eventsError, retryEvents, header }: {
  filter: NexusFeedFilter; events: ExploreEvent[]; search: string;
  eventsLoading: boolean; eventsError: unknown; retryEvents: () => void;
  header?: React.ReactElement;
}) {
  const theme = useTheme();
  const route = useRoute();
  const focused = useIsFocused();
  const bottomInset = useTabBarBottomInset();
  const commentsOpen = useCommentsSheetStore(sheet => sheet.open || sheet.closing);
  const [activePost, setActivePost] = useState<string>();
  const [photo, setPhoto] = useState<{ url: string; label: string }>();
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<FeedItem>[] }) => {
    const visibleVideo = viewableItems.find(({ item }) => item.kind !== 'complaint' && item.item.media?.some(media => media.kind === 'video'));
    setActivePost(visibleVideo ? feedKey(visibleVideo.item) : undefined);
  }).current;
  useFocusEffect(useCallback(() => () => {
    const sheet = useCommentsSheetStore.getState();
    if (sheet.hostKey === route.key) sheet.completeClose();
  }, [route.key]));
  const { active } = useActiveProfile();
  const { user, logout } = useAuth();
  const signedIn = Boolean(user && user.id !== 'temporary-guest');
  const showNews = filter === 'all' || filter === 'news';
  const showComplaints = filter === 'all' || filter === 'complaints';
  const news = useQuery({
    queryKey: [...contentQueryKeys.newsFeed, active?.id, active ? identityProfileType(active) : null],
    enabled: showNews && Boolean(active),
    queryFn: () => apiRequest<{ items: NewsPost[] }>(`/v1/content/posts?format=news&limit=50&viewerProfileId=${encodeURIComponent(active!.id)}&viewerProfileType=${identityProfileType(active!)}`),
  });
  const complaints = useComplaintsQuery(showComplaints && signedIn);
  const items: FeedItem[] = [];
  if (filter === 'all' || filter === 'events') events.forEach(item => items.push({ kind: 'event', item }));
  if (showNews) news.data?.items.forEach(item => items.push({ kind: 'news', item }));
  if (showComplaints) {
    const unique = new Map(complaints.data?.pages.flatMap(page => page.complaints).map(item => [item.id, item]));
    unique.forEach(item => items.push({ kind: 'complaint', item }));
  }
  const term = search.trim().toLocaleLowerCase();
  const matching = items.filter(entry => {
    const text = entry.kind === 'news'
      ? `${entry.item.headline} ${entry.item.caption}`
      : `${entry.item.title} ${entry.item.description}`;
    return !term || text.toLocaleLowerCase().includes(term);
  }).sort((a, b) => b.item.createdAt.localeCompare(a.item.createdAt));
  const visible: FeedItem[] = [];
  if (filter === 'all') {
    const groups = (['news', 'event', 'complaint'] as const).map(kind =>
      matching.filter(item => item.kind === kind),
    );
    const longest = Math.max(...groups.map(group => group.length));
    for (let index = 0; index < longest; index += 1) {
      groups.forEach(group => {
        if (group[index]) visible.push(group[index]);
      });
    }
  } else {
    visible.push(...matching);
  }
  const body = [theme.typography.bodySmall, { color: theme.colors.textSecondary }];
  const loading = (showNews && news.isLoading) || (showComplaints && complaints.isLoading) || ((filter === 'all' || filter === 'events') && eventsLoading);
  const feedHeader = (
    <>
      {header}
      {showNews && news.error ? <View style={styles.status}><Text style={body}>Could not load news.</Text><Button title="Retry news" variant="secondary" onPress={() => void news.refetch()} /></View> : null}
      {showComplaints && complaints.isError ? <View style={styles.status}><Text style={body}>Could not load complaints.</Text><Button title="Retry complaints" variant="secondary" onPress={() => void complaints.refetch()} /></View> : null}
      {(filter === 'all' || filter === 'events') && eventsError ? <View style={styles.status}><Text style={body}>Could not load events.</Text><Button title="Retry events" variant="secondary" onPress={retryEvents} /></View> : null}
      {showComplaints && !signedIn ? <View style={styles.status}><Text style={body}>Sign in to read community complaints.</Text><Button title="Sign in" onPress={() => void logout()} /></View> : null}
      {loading ? <Text style={[body, styles.status]}>Loading posts…</Text> : null}
    </>
  );
  return (
    <>
      <MainTabVerticalScrollBoundary>
        <FlatList
          data={visible}
          keyExtractor={feedKey}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: bottomInset }}
          showsVerticalScrollIndicator={false}
          viewabilityConfig={videoViewability}
          onViewableItemsChanged={onViewableItemsChanged}
          renderItem={({ item }) => (
            <NexusPost entry={item} hostKey={route.key} onOpenPhoto={setPhoto}
              playbackActive={focused && !commentsOpen && !photo && activePost === feedKey(item)} />
          )}
          ListHeaderComponent={feedHeader}
          ListEmptyComponent={loading ? null : <Text style={[body, styles.status]}>{term ? 'No matching posts. Try another search.' : 'No posts yet.'}</Text>}
          ListFooterComponent={showComplaints && complaints.hasNextPage ? <View style={styles.status}><Button title={complaints.isFetchNextPageError ? 'Retry loading complaints' : 'More complaints'} variant="secondary" loading={complaints.isFetchingNextPage} onPress={() => { if (!complaints.isFetching) void complaints.fetchNextPage(); }} /></View> : null}
        />
      </MainTabVerticalScrollBoundary>
      {photo ? <PhotoViewer url={photo.url} imageLabel={photo.label} onClose={() => setPhoto(undefined)} /> : null}
    </>
  );
}

function NexusPost({ entry, hostKey, playbackActive, onOpenPhoto }: {
  entry: FeedItem; hostKey: string; playbackActive: boolean;
  onOpenPhoto: (photo: { url: string; label: string }) => void;
}) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const { active } = useActiveProfile();
  const client = useQueryClient();
  const viewer = active ? { id: active.id, type: identityProfileType(active) } : undefined;
  const event = entry.kind === 'event' ? entry.item : undefined;
  const news = entry.kind === 'news' ? entry.item : undefined;
  const complaint = entry.kind === 'complaint' ? entry.item : undefined;
  const save = useSaveExploreEventMutation(event?.id ?? '', viewer);
  const [likePending, setLikePending] = useState(false);
  const [notice, setNotice] = useState<string>();
  const author = event?.publisher ?? news?.publisher ?? complaint!.author;
  const title = event?.title ?? news?.headline ?? complaint!.title;
  const description = event?.description ?? news?.caption ?? complaint!.description;
  const label = event ? 'Event' : news ? 'News' : 'Complaint';
  const assets: NewsPost['media'] = event?.media ?? news?.media ?? [];
  const media: PostMedia[] = assets.flatMap(asset => {
    if (asset.kind !== 'image' && asset.kind !== 'video') return [];
    return [{
      id: asset.id, url: asset.url, type: asset.kind,
      posterUrl: asset.posterUrl ?? asset.thumbnailUrl ?? undefined,
      aspectRatio: asset.width && asset.height ? asset.width / asset.height : undefined,
    }];
  });
  const eventPlace = event?.venueType === 'online' ? 'Online' : event?.location?.name || event?.location?.address;
  const postedAt = news?.publishedAt ?? entry.item.createdAt;
  const time = relativeTimeLabel(postedAt);
  const eventDate = event ? new Date(event.startsAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';
  const price = event?.price ? new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: event.currency, minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(event.price / 100) : 'Free';
  const openEvent = () => {
    if (!event) return;
    if (event.reviewStatus === 'approved') navigation.navigate('EventDetail', { eventId: event.id });
    else navigation.navigate('ExploreSubmissionDetail', { kind: 'event', itemId: event.id });
  };
  const share = async () => {
    try { await Share.share({ message: [title, description].filter(Boolean).join('\n\n') }); }
    catch { setNotice('Could not share this post. Please try again.'); }
  };
  const like = async () => {
    if (!news || !viewer || likePending) return;
    setLikePending(true); setNotice(undefined);
    try {
      const result = await setContentPostLike(news.id, !news.viewerHasLiked, viewer);
      if (!result) throw new Error();
      await client.invalidateQueries({ queryKey: contentQueryKeys.newsFeed });
    } catch { setNotice('Could not update your reaction. Please try again.'); }
    finally { setLikePending(false); }
  };
  const openMenu = () => Alert.alert(title, undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Share', onPress: () => void share() },
    ...(event ? [{ text: 'View event', onPress: openEvent }]
      : [{ text: 'Read post', onPress: () => Alert.alert(title, description) }]),
  ]);
  const caption = [title, description !== title ? description : undefined].filter(Boolean).join('\n\n');
  const showComments = (withCaption = false) => {
    if (!news) return;
    useCommentsSheetStore.getState().openComments({
      sourceType: 'flashPost', contentId: news.id, commentCount: news.commentCount ?? 0,
      serverBacked: true, hostKey,
      postDetails: { authorName: author.displayName, caption: withCaption ? caption : title, authorAvatarUrl: author.avatarUrl },
    });
  };
  const captionView = (
    <CaptionPreview text={caption} maxLines={3} inlineExpandLimit={20}
      leadingText={media.length ? author.displayName : undefined} leadingStyle={flashPostLayout.captionAuthor}
      textStyle={[media.length ? theme.typography.bodySmall : theme.typography.body, { color: theme.colors.textPrimary }]}
      moreStyle={[flashPostLayout.seeMore, { color: theme.colors.textSecondary }]}
      onMore={() => news ? showComments(true) : Alert.alert(title, description)} />
  );

  return (
    <View style={[flashPostLayout.feedPost, { backgroundColor: theme.mode === 'light' ? theme.colors.surface : theme.colors.background }]}>
      <View style={flashPostLayout.contentPad}>
        <View style={[flashPostLayout.header, flashPostLayout.feedHeader]}>
          <View style={flashPostLayout.authorTarget}>
            <ProfileAvatar plain name={author.displayName} uri={author.avatarUrl ?? undefined} size={36} business={event?.publisher.type === 'business'} />
            <View style={flashPostLayout.headerMeta}>
              <Text numberOfLines={1} style={[flashPostLayout.authorName, flashPostLayout.feedAuthorName, { color: theme.colors.textPrimary }]}>{author.displayName}</Text>
              <View style={styles.categoryRow}>
                <View style={[styles.categoryBadge, { backgroundColor: theme.mode === 'dark' ? '#263C62' : theme.colors.primarySoft }]}>
                  <Text style={[styles.categoryText, { color: theme.mode === 'dark' ? '#D5E4FF' : theme.colors.primary }]}>{label}</Text>
                </View>
                {news?.location?.name ? (
                  <Text numberOfLines={1} style={[flashPostLayout.metaText, styles.location, { color: theme.colors.textSecondary }]}>
                    {news.location.name}
                  </Text>
                ) : null}
              </View>
            </View>
          </View>
          <IconButton name="more" variant="plain" color={theme.colors.textSecondary} accessibilityLabel={`More options for ${title}`} onPress={openMenu} />
        </View>
        {media.length === 0 ? captionView : null}
      </View>
      {media.length ? (
        <FlashMediaCarousel postId={feedKey(entry)} media={media}
          playbackActive={playbackActive}
          onPhotoPress={id => {
            const photo = media.find(item => item.id === id && item.type === 'image');
            if (typeof photo?.url === 'string') onOpenPhoto({ url: photo.url, label: `Photo for ${title}` });
          }} />
      ) : null}
      <FlashActionRow presentation="feed"
        likeCount={news?.likeCount ?? 0} viewerReaction={news?.viewerHasLiked ? 'like' : null} likePending={likePending}
        commentCount={news?.commentCount ?? 0} shareCount={0}
        onLikePress={news ? () => void like() : undefined}
        onComment={news ? () => showComments() : undefined}
        onShare={() => void share()}
        saved={event?.viewerHasSaved} savePending={save.isPending}
        saveLabel={event?.viewerHasSaved ? 'Unsave event' : 'Save event'}
        onSave={event ? () => {
          setNotice(undefined);
          save.mutate(event.viewerHasSaved, { onError: () => setNotice('Could not update saved events. Please try again.') });
        } : undefined} />
      <View style={flashPostLayout.feedFooter}>
        {media.length ? captionView : null}
        {event ? (
          <View style={styles.eventDetails}>
            <Text style={[theme.typography.bodySmall, styles.eventMeta, { color: theme.colors.textSecondary }]}>
              {[eventDate, eventPlace, price].filter(Boolean).join(' · ')}
            </Text>
            <PressableScale accessibilityLabel="View event" onPress={openEvent} style={flashPostLayout.commentsLink}>
              <Text style={[theme.typography.bodySmall, flashPostLayout.seeMore, { color: theme.colors.primary }]}>View event</Text>
            </PressableScale>
          </View>
        ) : null}
        {news?.commentCount ? (
          <PressableScale onPress={() => showComments()} style={flashPostLayout.commentsLink}>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
              {news.commentCount === 1 ? 'View 1 comment' : `View all ${news.commentCount} comments`}
            </Text>
          </PressableScale>
        ) : null}
        <Text style={[theme.typography.caption, flashPostLayout.timestamp, { color: theme.colors.textSecondary }]}>{flashPostTime(time)}</Text>
        {notice ? <Text accessibilityRole="alert" style={[theme.typography.bodySmall, { color: theme.colors.error }]}>{notice}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  status: { padding: 16, gap: 8 },
  categoryRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  categoryBadge: { alignSelf: 'flex-start', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  categoryText: { fontSize: 12, fontWeight: '700' },
  location: { flexShrink: 1 },
  eventDetails: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  eventMeta: { flexGrow: 1, flexShrink: 1 },
});
