import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import React, { useEffect, useState } from 'react';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import {
  type AlertButton,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { GroupProfileRef } from '@anticlock/contracts';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { CaptionPreview } from '@/shared/components/CaptionPreview';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import {
  GlassActionDialog,
  type GlassDialogContent,
} from '@/shared/components/GlassActionDialog';
import {
  FlashPost,
  PostVisibility,
  type ReactionType,
} from '@/shared/data/flash/types';
import { useEngagementStore } from '@/shared/services/engagementRepository';
import {
  contentLikeTarget,
  currentContentReaction,
  requestContentReaction,
  useContentLikes,
} from '@/shared/services/contentLikeCoordinator';
import { FlashActionRow } from '@/features/flash/components/FlashActionRow';
import { LikesAndViewsSheet } from '@/shared/components/engagement/LikesAndViewsSheet';
import { PhotoViewer } from '@/shared/components/PhotoViewer';
import {
  flashPostTime,
  flashVideoRouteParams,
} from '../flashVideoItems';
import { FlashMediaCarousel } from '@/features/flash/components/FlashMediaCarousel';
import { PostEndDivider } from '@/features/flash/components/PostEndDivider';
import { ReactionPicker } from '@/features/flash/components/ReactionPicker';
import { FlashShareSheet } from '@/features/flash/components/FlashShareSheet';
import {
  type CommentsPostDetails,
} from '@/shared/store/commentsSheetStore';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { formatEngagementCount } from '@/shared/utils/formatEngagementCount';
import { useCommentsMediaPreview } from '@/shared/components/engagement/useCommentsMediaPreview';

const CONTENT_PAD = 12;

const VISIBILITY_LABEL: Record<PostVisibility, string> = {
  public: 'Public',
  followers: 'Followers',
  friends: 'Friends',
  community: 'Community',
  only_me: 'Only me',
};

type Props = {
  post: FlashPost;
  presentation?: 'feed' | 'detail';
  viewerProfile?: GroupProfileRef;
  commentsHostKey?: string;
  playbackActive?: boolean;
  preparationEnabled?: boolean;
  onMediaLayout?: (
    postId: string,
    bounds: { y: number; height: number },
  ) => void;
  onOverlayChange?: (postId: string, open: boolean) => void;
  onOpenLikes?: (postId: string, count: number) => void;
  likesSheetOpen?: boolean;
  onOpenVideo?: (postId: string, mediaId: string, handoffId?: string) => boolean | void;
};

export function FlashPostCard({
  post,
  presentation = 'detail',
  viewerProfile,
  commentsHostKey,
  playbackActive = false,
  preparationEnabled = false,
  onMediaLayout,
  onOverlayChange,
  onOpenLikes,
  likesSheetOpen = false,
  onOpenVideo,
}: Props) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const inFeed = presentation === 'feed';
  const toggleLike = useEngagementStore(s => s.toggleLike);
  const setReaction = useEngagementStore(s => s.setReaction);
  const toggleSavePost = useEngagementStore(s => s.toggleSavePost);
  const saved = useEngagementStore(s =>
    s.saved.some(item => item.kind === 'flash' && item.refId === post.id),
  );
  const hidePost = useEngagementStore(s => s.hidePost);
  const deletePost = useEngagementStore(s => s.deletePost);
  const setPostVisibility = useEngagementStore(s => s.setPostVisibility);
  const toggleComments = useEngagementStore(s => s.toggleComments);
  const pinPost = useEngagementStore(s => s.pinPost);
  const followAuthor = useEngagementStore(s => s.followAuthor);
  const commentsPreview = useCommentsMediaPreview(post.id, commentsHostKey);
  const [activeMediaId, setActiveMediaId] = useState<string | null>(post.media[0]?.id ?? null);
  const { active } = useActiveProfile();
  const viewer =
    viewerProfile ??
    (active ? { id: active.id, type: identityProfileType(active) } : undefined);
  const likeTarget =
    post.source === 'api' ? contentLikeTarget(post.id, viewer) : null;
  const likeState = useContentLikes(state =>
    likeTarget ? state[likeTarget.key] : undefined,
  );
  const viewerReaction = likeState ? likeState.reaction : post.viewerReaction;

  const [reactionsOpen, setReactionsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [likersOpen, setLikersOpen] = useState(false);
  const [selectedMedia, setSelectedMedia] = useState<{
    postId: string;
    mediaId: string;
  } | null>(null);
  const preview =
    selectedMedia?.postId === post.id
      ? post.media.find(
          item => item.id === selectedMedia.mediaId && item.type === 'image',
        )
      : undefined;
  useEffect(() => {
    if (selectedMedia && !preview) setSelectedMedia(null);
  }, [preview, selectedMedia]);

  const [dialog, setDialog] = useState<GlassDialogContent | null>(null);
  const overlayOpen =
    reactionsOpen ||
    shareOpen ||
    Boolean(dialog) ||
    likersOpen ||
    likesSheetOpen ||
    Boolean(preview);
  useEffect(() => {
    onOverlayChange?.(post.id, overlayOpen);
  }, [post.id, overlayOpen, onOverlayChange]);
  useEffect(
    () => () => onOverlayChange?.(post.id, false),
    [post.id, onOverlayChange],
  );
  const showPostDialog = (
    title: string,
    message?: string,
    buttons?: AlertButton[],
  ) => setDialog({ title, message, buttons });

  const total = Object.values(post.reactionCounts).reduce(
    (a, b) => a + (b ?? 0),
    0,
  );
  const chooseReaction = (reaction: ReactionType | null) => {
    if (!likeTarget) setReaction(post.id, reaction, viewer);
    else
      requestContentReaction(
        likeTarget,
        { reaction: post.viewerReaction ?? null, count: total },
        reaction,
      );
  };
  const togglePostLike = () => {
    if (!likeTarget) return toggleLike(post.id, viewer);
    const current = currentContentReaction(likeTarget);
    chooseReaction(
      (current ? current.reaction : post.viewerReaction) ? null : 'like',
    );
  };
  const likePost = () => {
    const current = likeTarget ? currentContentReaction(likeTarget) : undefined;
    const latestPost = likeTarget
      ? post
      : useEngagementStore.getState().getPost(post.id) ?? post;
    if (!(current ? current.liked : latestPost.viewerReaction))
      chooseReaction('like');
  };
  const captionText = post.text?.trim();
  const togglePostSave = () => toggleSavePost(post.id, post);

  const openMenu = () => {
    const saveOption = {
      text: saved ? 'Remove from Saved' : 'Save post',
      onPress: togglePostSave,
    };
    if (post.isOwn) {
      showPostDialog('Post options', undefined, [
        {
          text: 'Edit visibility',
          onPress: () =>
            showPostDialog('Visibility', undefined, [
              {
                text: 'Public',
                onPress: () => setPostVisibility(post.id, 'public'),
              },
              {
                text: 'Followers',
                onPress: () => setPostVisibility(post.id, 'followers'),
              },
              {
                text: 'Friends',
                onPress: () => setPostVisibility(post.id, 'friends'),
              },
              {
                text: 'Only me',
                onPress: () => setPostVisibility(post.id, 'only_me'),
              },
              { text: 'Cancel', style: 'cancel' },
            ]),
        },
        {
          text:
            post.commentsEnabled === false
              ? 'Turn comments on'
              : 'Turn comments off',
          onPress: () => toggleComments(post.id),
        },
        saveOption,
        {
          text: post.pinned ? 'Unpin post' : 'Pin post',
          onPress: () => pinPost(post.id),
        },
        {
          text: 'Delete post',
          style: 'destructive',
          onPress: () => deletePost(post.id),
        },
        { text: 'Cancel', style: 'cancel' },
      ]);
    } else {
      showPostDialog('Post options', undefined, [
        saveOption,
        { text: 'Hide post', onPress: () => hidePost(post.id) },
        {
          text: post.author.followed ? 'Following' : 'Follow',
          onPress: () =>
            post.source === 'api'
              ? openAuthorProfile()
              : followAuthor(post.author.id, !post.author.followed),
        },
        {
          text: 'Mute user',
          onPress: () =>
            showPostDialog('Muted', `${post.author.name} muted (mock).`),
        },
        {
          text: 'Report post',
          onPress: () =>
            showPostDialog('Reported', 'Thanks — we will review this (mock).'),
        },
        {
          text: 'Block user',
          style: 'destructive',
          onPress: () =>
            showPostDialog('Blocked', `${post.author.name} blocked (mock).`),
        },
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  };

  const openAuthorProfile = () => {
    if (
      post.source === 'api' &&
      post.publisherProfileId &&
      post.publisherProfileType
    ) {
      navigateToProfile(navigation, {
        type: post.publisherProfileType,
        id: post.publisherProfileId,
      });
    } else navigation.navigate('Profile', { userId: post.author.id });
  };

  const authorLabel =
    (inFeed && post.author.handle?.trim().replace(/^@/, '')) ||
    post.author.name;
  const metaLabel = inFeed
    ? [
        post.locationName,
        post.visibility !== 'public' && VISIBILITY_LABEL[post.visibility],
        post.pinned && 'Pinned',
      ]
        .filter(Boolean)
        .join(' · ')
    : [
        post.author.handle ? `@${post.author.handle}` : null,
        post.timeLabel,
        VISIBILITY_LABEL[post.visibility],
        post.pinned && 'Pinned',
      ]
        .filter(Boolean)
        .join(' · ');
  const captionBelowMedia =
    inFeed &&
    Boolean(post.media.length || post.linkPreview || post.sharedClipTitle);
  const commentsLabel =
    post.commentCount === 1
      ? 'View 1 comment'
      : `View all ${post.commentCount} comments`;
  const showComments = (postDetails?: CommentsPostDetails) =>
    commentsPreview.open({
      sourceType: 'flashPost',
      contentId: post.id,
      commentCount: post.commentCount,
      commentsEnabled: post.commentsEnabled !== false,
      serverBacked: post.source === 'api',
      hostKey: commentsHostKey,
      postDetails,
    }, post.media.some(media => media.id === activeMediaId && media.type === 'video'));
  const onComment = () => showComments();
  const caption = captionText ? (
    <CaptionPreview
      key={post.id}
      text={captionText}
      maxLines={3}
      inlineExpandLimit={20}
      leadingText={captionBelowMedia ? authorLabel : undefined}
      leadingStyle={styles.captionAuthor}
      onLeadingPress={captionBelowMedia ? openAuthorProfile : undefined}
      textStyle={[
        captionBelowMedia ? theme.typography.bodySmall : theme.typography.body,
        { color: theme.colors.textPrimary },
      ]}
      moreStyle={[styles.seeMore, { color: theme.colors.textSecondary }]}
      onMore={() =>
        showComments({
          authorName: post.author.name,
          authorAvatarUrl: post.author.avatarUrl,
          caption: captionText,
          timeLabel: post.timeLabel,
          locationName: post.locationName,
        })
      }
    />
  ) : null;

  return (
    <View
      style={[
        styles.post,
        inFeed && styles.feedPost,
        {
          backgroundColor:
            inFeed && theme.mode === 'light'
              ? theme.colors.surface
              : theme.colors.background,
        },
      ]}
    >
      <View style={styles.contentPad}>
        <View style={[styles.header, inFeed && styles.feedHeader]}>
          <PressableScale
            onPress={openAuthorProfile}
            accessibilityLabel={`Open ${post.author.name} profile`}
            style={styles.authorTarget}
          >
            <ProfileAvatar
              plain
              name={post.author.name}
              uri={post.author.avatarUrl}
              size={inFeed ? 36 : 40}
              business={post.author.isProvider}
            />
            <View style={styles.headerMeta}>
              <View style={styles.nameRow}>
                <Text
                  style={[
                    styles.authorName,
                    inFeed && styles.feedAuthorName,
                    { color: theme.colors.textPrimary },
                  ]}
                  numberOfLines={1}
                >
                  {authorLabel}
                </Text>
                {post.author.verified ? (
                  <AppIcon
                    name="verified"
                    size={14}
                    color={theme.colors.primary}
                    strokeWidth={2}
                  />
                ) : null}
              </View>
              <Text
                style={[styles.metaText, { color: theme.colors.textSecondary }]}
                numberOfLines={1}
              >
                {metaLabel}
              </Text>
            </View>
          </PressableScale>
          {!inFeed && !post.isOwn && !post.author.followed ? (
            <PressableScale
              onPress={() =>
                post.source === 'api'
                  ? openAuthorProfile()
                  : followAuthor(post.author.id, true)
              }
              scaleTo={0.96}
              style={[
                styles.follow,
                {
                  borderColor: theme.colors.primary,
                  borderRadius: theme.radius.pill,
                },
              ]}
            >
              <Text
                style={[styles.followLabel, { color: theme.colors.primary }]}
              >
                Follow
              </Text>
            </PressableScale>
          ) : null}
          <IconButton
            name="more"
            variant="plain"
            color={theme.colors.textSecondary}
            onPress={openMenu}
            accessibilityLabel="Post options"
          />
        </View>
        {post.communityName ? (
          <PressableScale
            onPress={() => navigation.navigate('Main', { screen: 'Community' })}
            accessibilityLabel={`Open ${post.communityName}`}
          >
            <Text style={[styles.metaText, { color: theme.colors.primary }]}>
              {post.communityName}
            </Text>
          </PressableScale>
        ) : null}

        {!captionBelowMedia ? caption : null}

        {post.sharedClipTitle ? (
          <View
            style={[
              styles.clipShare,
              {
                backgroundColor: theme.colors.surfaceMuted,
                borderRadius: 8,
              },
            ]}
          >
            <AppIcon
              name="reels"
              size={18}
              color={theme.colors.primary}
              strokeWidth={2}
            />
            <Text
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textPrimary, flex: 1 },
              ]}
              numberOfLines={1}
            >
              {post.sharedClipTitle}
            </Text>
          </View>
        ) : null}
      </View>

      {post.media.length > 0 ? (
        <View
          ref={commentsPreview.source}
          collapsable={false}
          onLayout={event => onMediaLayout?.(post.id, event.nativeEvent.layout)}
        >
          <FlashMediaCarousel
            commentsPreview={commentsPreview.active ? { hostName: commentsPreview.hostName, style: commentsPreview.mediaStyle } : undefined}
            onActiveMediaChange={setActiveMediaId}
            postId={post.id}
            preparationEnabled={preparationEnabled || playbackActive || commentsPreview.active}
            media={post.media}
            playbackActive={(playbackActive || (commentsPreview.active && commentsPreview.playing)) && !overlayOpen}
            onMediaDoubleTap={overlayOpen ? undefined : likePost}
            onPhotoPress={
              overlayOpen
                ? undefined
                : mediaId => setSelectedMedia({ postId: post.id, mediaId })
            }
            onVideoPress={
              overlayOpen
                ? undefined
                : (mediaId, handoffId) => {
                    if (onOpenVideo) return handoffId
                      ? onOpenVideo(post.id, mediaId, handoffId)
                      : onOpenVideo(post.id, mediaId);
                    const params = flashVideoRouteParams([post], post.id, mediaId, viewer);
                    if (!params) return false;
                    navigation.navigate('FlashVideos', handoffId ? { ...params, handoffId } : params);
                    return true;
                  }
            }
          />
        </View>
      ) : null}

      {post.linkPreview ? (
        <View style={[styles.link, { borderColor: theme.colors.border }]}>
          {post.linkPreview.imageUrl ? (
            <Image
              source={{ uri: post.linkPreview.imageUrl }}
              style={styles.linkImage}
            />
          ) : null}
          <View style={[styles.linkBody, styles.contentPad]}>
            <Text
              style={[styles.metaText, { color: theme.colors.textTertiary }]}
              numberOfLines={1}
            >
              {post.linkPreview.url.replace(/^https?:\/\//, '')}
            </Text>
            <Text
              style={[
                theme.typography.body,
                { color: theme.colors.textPrimary, fontWeight: '600' },
              ]}
              numberOfLines={2}
            >
              {post.linkPreview.title}
            </Text>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
              numberOfLines={2}
            >
              {post.linkPreview.description}
            </Text>
          </View>
        </View>
      ) : null}

      <FlashActionRow
        presentation={presentation}
        viewerReaction={viewerReaction}
        saved={saved}
        likeCount={likeState?.count ?? total}
        likeFailed={likeState?.failed}
        likePending={likeState?.pending}
        commentCount={post.commentCount}
        shareCount={post.shareCount}
        onLikePress={togglePostLike}
        onLikesPress={() => onOpenLikes ? onOpenLikes(post.id, likeState?.count ?? total) : setLikersOpen(true)}
        onLikeLongPress={() => setReactionsOpen(true)}
        onComment={onComment}
        onShare={() => setShareOpen(true)}
        onSave={togglePostSave}
      />

      {inFeed &&
      ((captionBelowMedia && captionText) ||
        post.commentCount > 0 ||
        post.timeLabel) ? (
        <View style={styles.feedFooter}>
          {captionBelowMedia ? caption : null}
          {post.commentCount > 0 ? (
            <Pressable
              onPress={onComment}
              accessibilityRole="button"
              accessibilityLabel={commentsLabel}
              style={styles.commentsLink}
            >
              <Text
                style={[
                  theme.typography.bodySmall,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {post.commentCount === 1
                  ? commentsLabel
                  : `View all ${formatEngagementCount(post.commentCount)} comments`}
              </Text>
            </Pressable>
          ) : null}
          {post.timeLabel ? (
            <Text
              style={[
                theme.typography.caption,
                styles.timestamp,
                { color: theme.colors.textSecondary },
              ]}
            >
              {flashPostTime(post.timeLabel)}
            </Text>
          ) : null}
        </View>
      ) : null}
      {!inFeed ? <PostEndDivider id={post.id} /> : null}

      {dialog ? (
        <GlassActionDialog content={dialog} onClose={() => setDialog(null)} />
      ) : null}
      <ReactionPicker
        visible={reactionsOpen}
        onClose={() => setReactionsOpen(false)}
        selected={viewerReaction}
        onSelect={chooseReaction}
      />
      {shareOpen ? (
        <FlashShareSheet
          post={post}
          viewerProfile={viewer}
          onClose={() => setShareOpen(false)}
        />
      ) : null}
      {preview?.type === 'image' ? (
        <PhotoViewer
          key={preview.url}
          url={preview.url}
          imageLabel="Flash photo"
          onClose={() => setSelectedMedia(null)}
        />
      ) : null}
      {likersOpen ? (
        <LikesAndViewsSheet
          postId={post.source === 'api' ? post.id : undefined}
          viewer={viewer}
          likeCount={likeState?.count ?? total}
          viewCount={post.viewCount}
          onClose={() => setLikersOpen(false)}
          onProfile={id => navigateToProfile(navigation, { id, type: 'personal' })}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  post: {
    width: '100%',
    paddingTop: 10,
    gap: 8,
  },
  feedPost: { paddingTop: 0, paddingBottom: 28, gap: 0 },
  feedHeader: { minHeight: 56 },
  authorTarget: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    minWidth: 0,
  },
  feedFooter: { paddingHorizontal: CONTENT_PAD },
  timestamp: { marginTop: 4 },
  captionAuthor: { fontWeight: '800' },
  commentsLink: {
    minHeight: 48,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  contentPad: {
    paddingHorizontal: CONTENT_PAD,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 40,
    gap: 10,
  },
  headerMeta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  authorName: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  feedAuthorName: { fontWeight: '800', fontSize: 16 },
  metaText: {
    fontSize: 13,
  },
  follow: {
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  followLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  seeMore: {
    fontWeight: '600',
  },
  link: {
    overflow: 'hidden',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  linkImage: {
    width: '100%',
    aspectRatio: 4 / 5,
  },
  linkBody: {
    paddingVertical: 10,
    gap: 2,
    backgroundColor: 'transparent',
  },
  clipShare: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
  },
});
