import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import React, { useEffect, useRef, useState } from 'react';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import {
  Alert,
  type AlertButton,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { FlashPost, PostVisibility, type ReactionType } from '@/shared/data/flash/types';
import { useEngagementStore } from '@/shared/services/engagementRepository';
import { contentLikeTarget, currentContentReaction, requestContentReaction, useContentLikes } from '@/shared/services/contentLikeCoordinator';
import { FlashActionRow } from '@/features/flash/components/FlashActionRow';
import { FlashMediaCarousel } from '@/features/flash/components/FlashMediaCarousel';
import { PostEndDivider } from '@/features/flash/components/PostEndDivider';
import { ReactionPicker } from '@/features/flash/components/ReactionPicker';
import { FlashShareSheet } from '@/features/flash/components/FlashShareSheet';
import { openKnockShare } from '@/features/messages/shareToKnock';
import { UserCallActions } from '@/features/calls/components/UserCallActions';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';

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
  playbackActive?: boolean;
  preparationEnabled?: boolean;
  onMediaLayout?: (
    postId: string,
    bounds: { y: number; height: number },
  ) => void;
  onOverlayChange?: (postId: string, open: boolean) => void;
};

export function FlashPostCard({
  post,
  playbackActive = false,
  preparationEnabled = false,
  onMediaLayout,
  onOverlayChange,
}: Props) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const toggleLike = useEngagementStore(s => s.toggleLike);
  const setReaction = useEngagementStore(s => s.setReaction);
  const toggleSavePost = useEngagementStore(s => s.toggleSavePost);
  const saved = useEngagementStore(s => s.saved.some(item => item.kind === 'flash' && item.refId === post.id));
  const hidePost = useEngagementStore(s => s.hidePost);
  const deletePost = useEngagementStore(s => s.deletePost);
  const setPostVisibility = useEngagementStore(s => s.setPostVisibility);
  const toggleComments = useEngagementStore(s => s.toggleComments);
  const pinPost = useEngagementStore(s => s.pinPost);
  const followAuthor = useEngagementStore(s => s.followAuthor);
  const openComments = useCommentsSheetStore(s => s.openComments);
  const { active } = useActiveProfile();
  const viewer = active
    ? { id: active.id, type: identityProfileType(active) }
    : undefined;
  const likeTarget = post.source === 'api' ? contentLikeTarget(post.id, viewer) : null;
  const likeState = useContentLikes(state => likeTarget ? state[likeTarget.key] : undefined);
  const viewerReaction = likeState ? likeState.reaction : post.viewerReaction;

  const [expanded, setExpanded] = useState(false);
  const [reactionsOpen, setReactionsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const alertGeneration = useRef(0);
  const overlayOpen = reactionsOpen || shareOpen || menuOpen;
  useEffect(() => {
    onOverlayChange?.(post.id, overlayOpen);
  }, [post.id, overlayOpen, onOverlayChange]);
  useEffect(
    () => () => onOverlayChange?.(post.id, false),
    [post.id, onOverlayChange],
  );
  const showPostAlert = (
    title: string,
    message?: string,
    buttons?: AlertButton[],
  ) => {
    const ticket = ++alertGeneration.current;
    setMenuOpen(true);
    const dismiss = () => {
      if (alertGeneration.current === ticket) setMenuOpen(false);
    };
    Alert.alert(
      title,
      message,
      (buttons ?? [{ text: 'OK' }]).map(button => ({
        ...button,
        onPress: () => {
          button.onPress?.();
          dismiss();
        },
      })),
      { cancelable: true, onDismiss: dismiss },
    );
  };

  const total = Object.values(post.reactionCounts).reduce(
    (a, b) => a + (b ?? 0),
    0,
  );
  const chooseReaction = (reaction: ReactionType | null) => {
    if (!likeTarget) setReaction(post.id, reaction, viewer);
    else requestContentReaction(likeTarget, { reaction: post.viewerReaction ?? null, count: total }, reaction);
  };
  const togglePostLike = () => {
    if (!likeTarget) return toggleLike(post.id, viewer);
    const current = currentContentReaction(likeTarget);
    chooseReaction((current ? current.reaction : post.viewerReaction) ? null : 'like');
  };
  const likePost = () => {
    const current = likeTarget ? currentContentReaction(likeTarget) : undefined;
    const latestPost = likeTarget ? post : useEngagementStore.getState().getPost(post.id) ?? post;
    if (!(current ? current.liked : latestPost.viewerReaction)) chooseReaction('like');
  };
  const longText = (post.text?.length ?? 0) > 160;
  const displayText =
    longText && !expanded ? `${post.text!.slice(0, 160)}…` : post.text;
  const togglePostSave = () => toggleSavePost(post.id, post);

  const openMenu = () => {
    const saveOption = { text: saved ? 'Remove from Saved' : 'Save post', onPress: togglePostSave };
    if (post.isOwn) {
      showPostAlert('Post options', undefined, [
        {
          text: 'Edit visibility',
          onPress: () =>
            showPostAlert('Visibility', undefined, [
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
      showPostAlert('Post options', undefined, [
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
            showPostAlert('Muted', `${post.author.name} muted (mock).`),
        },
        {
          text: 'Report post',
          onPress: () =>
            showPostAlert('Reported', 'Thanks — we will review this (mock).'),
        },
        {
          text: 'Copy link',
          onPress: () => setShareOpen(true),
        },
        {
          text: 'Block user',
          style: 'destructive',
          onPress: () =>
            showPostAlert('Blocked', `${post.author.name} blocked (mock).`),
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

  return (
    <View style={[styles.post, { backgroundColor: theme.colors.background }]}>
      <View style={styles.contentPad}>
        <View style={styles.header}>
          <PressableScale
            onPress={openAuthorProfile}
            accessibilityLabel={`Open ${post.author.name} profile`}
          >
            <ProfileAvatar plain name={post.author.name} uri={post.author.avatarUrl} size={40} business={post.author.isProvider} />
          </PressableScale>
          <View style={styles.headerMeta}>
            <PressableScale
              onPress={openAuthorProfile}
              accessibilityLabel={`Open ${post.author.name} profile`}
            >
              <View style={styles.nameRow}>
                <Text
                  style={[
                    styles.authorName,
                    { color: theme.colors.textPrimary },
                  ]}
                  numberOfLines={1}
                >
                  {post.author.name}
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
            </PressableScale>
            <Text
              style={[styles.metaText, { color: theme.colors.textTertiary }]}
              numberOfLines={1}
            >
              {post.author.handle ? `@${post.author.handle} · ` : ''}{post.timeLabel} · {VISIBILITY_LABEL[post.visibility]}
              {post.pinned ? ' · Pinned' : ''}
            </Text>
            {post.communityName ? (
              <PressableScale
                onPress={() =>
                  navigation.navigate('Main', { screen: 'Community' })
                }
                accessibilityLabel={`Open ${post.communityName}`}
              >
                <Text
                  style={[styles.metaText, { color: theme.colors.primary }]}
                >
                  {post.communityName}
                </Text>
              </PressableScale>
            ) : null}
          </View>
          {!post.isOwn && !post.author.followed ? (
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
          {post.isOwn ? null : (
            <UserCallActions
              showVideo={false}
              name={post.author.name}
              profileId={post.publisherProfileId ?? post.author.id}
              profileType={post.publisherProfileType ?? post.author.profileType}
              avatarUrl={post.author.avatarUrl}
            />
          )}
          <IconButton
            name="more"
            variant="plain"
            onPress={openMenu}
            accessibilityLabel="Post options"
          />
        </View>

        {displayText ? (
          <Pressable
            onPress={() => longText && setExpanded(e => !e)}
            style={styles.bodyBlock}
          >
            <Text
              style={[
                theme.typography.body,
                { color: theme.colors.textPrimary },
              ]}
            >
              {displayText}
            </Text>
            {longText ? (
              <Text style={[styles.seeMore, { color: theme.colors.primary }]}>
                {expanded ? 'Show less' : 'See more'}
              </Text>
            ) : null}
          </Pressable>
        ) : null}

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
          onLayout={event => onMediaLayout?.(post.id, event.nativeEvent.layout)}
        >
          <FlashMediaCarousel
            postId={post.id}
            preparationEnabled={preparationEnabled && !overlayOpen}
            media={post.media}
            playbackActive={playbackActive && !overlayOpen}
            onMediaDoubleTap={overlayOpen ? undefined : likePost}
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
        viewerReaction={viewerReaction}
        saved={saved}
        likeCount={likeState?.count ?? total}
        likeFailed={likeState?.failed}
        likePending={likeState?.pending}
        commentCount={post.commentCount}
        shareCount={post.shareCount}
        onLikePress={togglePostLike}
        onLikeLongPress={() => setReactionsOpen(true)}
        onComment={() =>
          openComments({
            sourceType: 'flashPost',
            contentId: post.id,
            commentCount: post.commentCount,
            commentsEnabled: post.commentsEnabled !== false,
          })
        }
        onShare={() => setShareOpen(true)}
        onSave={togglePostSave}
      />

      <PostEndDivider id={post.id} />

      <ReactionPicker
        visible={reactionsOpen}
        onClose={() => setReactionsOpen(false)}
        selected={viewerReaction}
        onSelect={chooseReaction}
      />
      <FlashShareSheet
        postId={post.id}
        visible={shareOpen}
        showAlert={showPostAlert}
        onClose={() => setShareOpen(false)}
        onSendKnock={caption => openKnockShare(navigation, { kind: 'flash', id: post.id }, caption)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  post: {
    width: '100%',
    paddingTop: 10,
    gap: 8,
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
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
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
  bodyBlock: {
    gap: 2,
  },
  seeMore: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 2,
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
