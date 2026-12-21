import { track } from '@/shared/analytics';
import type { FlashOrigin } from '@/shared/navigation/types';
import { FlatList } from '@/shared/components/ScrollToTop';
import { OpenLiveBadge } from '@/features/live/LiveChrome';
import { useLiveDiscovery } from '@/features/live/liveApi';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import { messagingUnavailableReason } from '@/features/messages/profileMessaging';
import {
  Alert,
  ActivityIndicator,
  Image,
  Platform,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { IconButton } from '@/shared/components/IconButton';
import { PhotoViewer } from '@/shared/components/PhotoViewer';
import { FilterPills } from '@/shared/components/FilterPills';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { PressableScale } from '@/shared/components/PressableScale';
import { createOrGetChannel } from '@/shared/api/messagesClient';
import { discardContentDraft } from '@/shared/api/publishingHooks';
import { formatProfileCount } from '@/shared/data/flash';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import {
  useContentProfilePostsQuery,
  useContentProfileQuery,
  useMyContentQuery,
  type ApiContentPost,
  type MyContentItem,
} from '@/shared/api/storyHooks';
import {
  identityProfileType,
  type PublisherProfileType,
} from '@/shared/publishing/publisherSelection';
import {
  useProfileFollowMutation,
  type ProfileRelationship,
} from '@/shared/api/profileFollows';
import { ReferralProfileTiles } from '@/features/referrals/ReferralProfileTiles';
import { chooseKnockShare } from '@/features/messages/shareToKnock';
import { profileShareMessage } from '@/features/settings/profileHubModel';
import { softFill } from '@/shared/theme/colors';
import { glassTokens } from '@/shared/theme/glassTokens';
import { FollowSuggestionsSection } from './FollowSuggestionsSection';

type Tab = 'flash' | 'clip';

/** Unpublished drafts the owner can still throw away. */
const DISCARDABLE = new Set(['draft', 'uploading', 'processing', 'failed']);

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  uploading: 'Uploading',
  processing: 'Processing',
  pending_review: 'In review',
  rejected: 'Rejected',
  failed: 'Failed',
  removed: 'Removed',
};

function thumbnailOf(post: ApiContentPost): string | null {
  if (post.posterUrl) return post.posterUrl;
  const image = post.media?.find(item => item.kind === 'image');
  return image?.url ?? null;
}

/**
 * API-backed profile: header, counts and content tabs for the content
 * published AS this profile (personal or business). Business content never
 * appears on the owner's personal profile and vice versa. On the viewer's
 * own profiles a switcher moves between owned profiles and an owner-only
 * "In progress" list shows processing/review/failed items.
 */
export function PublisherProfileView({
  profileType,
  profileId,
  flashOrigin,
}: {
  profileType?: PublisherProfileType;
  profileId?: string;
  flashOrigin?: FlashOrigin;
}) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const cellSize = (width - 2) / 3;
  const { identities, active: globalActive } = useActiveProfile();

  // A switcher choice wins; then an explicit profile; otherwise the
  // viewer's global active profile (personal unless switched in Settings).
  const [ownSelectedId, setOwnSelectedId] = useState<string | null>(null);
  const selectedOwned = ownSelectedId
    ? identities.find(item => item.id === ownSelectedId)
    : undefined;
  const fallbackOwned = globalActive;
  const activeRef: { type: PublisherProfileType; id: string } | null =
    selectedOwned
      ? { type: identityProfileType(selectedOwned), id: selectedOwned.id }
      : profileId
        ? { type: profileType ?? 'personal', id: profileId }
        : fallbackOwned
          ? { type: identityProfileType(fallbackOwned), id: fallbackOwned.id }
          : null;

  const followerRef = globalActive
    ? { id: globalActive.id, type: identityProfileType(globalActive) }
    : null;
  const [liveSession] = useLiveDiscovery(followerRef, activeRef);
  const [tab, setTab] = useState<Tab>('clip');
  const profileQuery = useContentProfileQuery(activeRef?.type, activeRef?.id, followerRef);
  const postsQuery = useContentProfilePostsQuery(
    activeRef?.type,
    activeRef?.id,
    tab,
    followerRef,
  );
  const profile = profileQuery.data;
  const relationship = profile?.relationship;
  const isOwner = Boolean(profile?.viewerCanManage);
  const mineQuery = useMyContentQuery(activeRef?.id, isOwner);
  const inProgress = useMemo<MyContentItem[]>(
    () =>
      (mineQuery.data ?? []).filter(
        item => item.contentStatus !== 'published' && item.contentStatus !== 'removed',
      ),
    [mineQuery.data],
  );

  const refetchProfile = profileQuery.refetch;
  const refetchPosts = postsQuery.refetch;
  const refetchMine = mineQuery.refetch;
  useFocusEffect(
    useCallback(() => {
      if (!activeRef?.id) return;
      refetchProfile();
      refetchPosts();
      if (isOwner) refetchMine();
    }, [activeRef?.id, isOwner, refetchProfile, refetchPosts, refetchMine]),
  );
  useEffect(() => {
    if (relationship?.canViewContent !== undefined) refetchPosts();
  }, [relationship?.canViewContent, refetchPosts]);

  const ownedIds = new Set(identities.map(item => item.id));
  const showSwitcher =
    identities.length > 1 && activeRef !== null && ownedIds.has(activeRef.id);
  const publisher = profile?.publisher;
  const [photoProfileId, setPhotoProfileId] = useState<string | null>(null);
  const closePhoto = useCallback(() => setPhotoProfileId(null), []);
  const followedRef = publisher ? { id: publisher.id, type: publisher.type } : null;
  const followMutation = useProfileFollowMutation(followerRef, followedRef);
  const [openingChat, setOpeningChat] = useState(false);
  const [followOverride, setFollowOverride] = useState<
    ProfileRelationship['followStatus'] | null
  >(null);
  useEffect(() => setFollowOverride(null), [
    followerRef?.id,
    followedRef?.id,
    relationship?.followStatus,
  ]);
  const displayedFollowStatus = followOverride ?? relationship?.followStatus;
  const isDisplayedFollowing = displayedFollowStatus === 'following';
  const isDisplayedRequested = displayedFollowStatus === 'requested';
  const posts = postsQuery.data ?? [];
  const followLabel = isDisplayedRequested
    ? 'Requested'
    : isDisplayedFollowing
      ? 'Following'
      : 'Follow';
  const followSelected = isDisplayedFollowing || isDisplayedRequested;
  const followDisabled = followMutation.isPending || !relationship?.canFollow || !displayedFollowStatus;
  const followColor = followSelected ? theme.colors.textPrimary : '#fff';
  const messageDisabled = openingChat || !publisher || relationship?.canMessage !== true;
  const ownedTarget = activeRef
    ? identities.some(item => item.id === activeRef.id)
    : false;
  const isOwnProfile = profile?.viewerCanManage ?? ownedTarget;
  const showSocialActions = Boolean(activeRef) && !isOwnProfile;
  const providerCategoryId =
    activeRef?.type === 'business' ? profile?.serviceCategoryId ?? null : null;
  const businessPublishingIdentity = activeRef?.type === 'business'
    ? identities.find(item => item.id === activeRef.id && identityProfileType(item) === 'business')
    : undefined;
  const canAddBusinessProduct = Boolean(
    isOwner && businessPublishingIdentity && businessPublishingIdentity.role !== 'analyst' &&
    publisher?.type === 'business' && publisher.id === activeRef?.id,
  );

  const openClips = (reelId?: string, exploreSimilar = false) => {
    if (!activeRef) return;
    if (
      exploreSimilar &&
      activeRef.type === 'business' &&
      providerCategoryId &&
      publisher
    ) {
      navigation.navigate('ProviderClips', {
        providerId: activeRef.id,
        serviceCategoryId: providerCategoryId,
        providerName: publisher.displayName,
        exploreSimilar: true,
        providerHasClips: Boolean(profile?.counts.clips),
      });
      return;
    }
    navigation.navigate('ProfileClips', {
      profileType: activeRef.type,
      profileId: activeRef.id,
      ...(reelId ? { reelId } : {}),
    });
  };

  const runFollowMutation = (
    action: 'follow' | 'unfollow',
    optimisticStatus: ProfileRelationship['followStatus'],
    previousStatus: ProfileRelationship['followStatus'],
  ) => {
    setFollowOverride(optimisticStatus);
    followMutation.mutate(action, {
      onSuccess: () => {
        setFollowOverride(null);
        if (action === 'follow' && flashOrigin) {
          track('content_engagement', { content_type: 'post', surface: flashOrigin, action: 'follow' });
        }
      },
      onError: () => {
        setFollowOverride(previousStatus);
        Alert.alert('Couldn’t update follow', 'Please try again.', [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Try again',
            onPress: () => runFollowMutation(action, optimisticStatus, previousStatus),
          },
        ]);
      },
    });
  };

  const onFollowPress = () => {
    if (!relationship?.canFollow || followMutation.isPending || !displayedFollowStatus) return;
    if (isDisplayedFollowing || isDisplayedRequested) {
      Alert.alert(isDisplayedRequested ? 'Requested' : 'Following', undefined, [
        {
          text: isDisplayedRequested ? 'Cancel request' : 'Unfollow',
          style: 'destructive',
          onPress: () => runFollowMutation('unfollow', 'not_following', displayedFollowStatus),
        },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }
    runFollowMutation(
      'follow',
      profile?.isPrivate ? 'requested' : 'following',
      displayedFollowStatus,
    );
  };

  const onMessagePress = async () => {
    if (!followerRef || !followedRef || !publisher || openingChat) return;
    if (relationship?.isBlocked) {
      Alert.alert('Conversation unavailable', 'This profile cannot be messaged.');
      return;
    }
    if (!relationship?.canMessage) {
      Alert.alert('Messaging unavailable', 'Follow this profile, or accept their follow, before messaging.');
      return;
    }
    setOpeningChat(true);
    try {
      const result = await createOrGetChannel(followedRef, followerRef);
      navigation.navigate('Thread', {
        conversationId: result.channelId,
        channelId: result.channelId,
        profile: result.profile,
      });
    } catch (error) {
      Alert.alert(
        'Couldn’t open chat',
        error instanceof Error ? error.message : 'Please try again.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Try again', onPress: () => void onMessagePress() },
        ],
      );
    } finally {
      setOpeningChat(false);
    }
  };

  const header = (
    <View style={styles.header}>
      {showSwitcher ? (
        <FilterPills
          activeId={activeRef?.id ?? ''}
          onChange={id => {
            const selected = identities.find(item => item.id === id);
            if (selected && identityProfileType(selected) === 'business') {
              navigateToProfile(navigation, { type: 'business', id: selected.id });
            } else setOwnSelectedId(id);
          }}
          pills={identities.map(item => ({
            id: item.id,
            label:
              identityProfileType(item) === 'personal'
                ? `${item.name} (Personal)`
                : item.name,
          }))}
        />
      ) : null}
      <View style={styles.statsRow}>
        <ProfileAvatar
          plain
          name={publisher?.displayName ?? ''}
          uri={publisher?.avatarUrl}
          size={86}
          business={publisher?.type === 'business'}
          onImageError={() => void profileQuery.refetch()}
          onPhotoPress={publisher ? () => setPhotoProfileId(publisher.id) : undefined}
        />
        <View style={styles.stats}>
          {(
            [
              ['posts', profile?.counts.posts ?? 0],
              ['followers', profile?.socialCounts?.followers ?? 0],
              ['following', profile?.socialCounts?.following ?? 0],
            ] as const
          ).map(([label, value]) => (
            <PressableScale key={label} style={styles.statItem}
              accessibilityLabel={label === 'posts' ? 'Posts count' : `View ${label}`}
              disabled={label === 'posts' || !publisher}
              onPress={() => publisher && label !== 'posts' && navigation.navigate('ProfileConnections', {
                profileId: publisher.id, profileType: publisher.type, direction: label, displayName: publisher.displayName,
              })}>
              <Text style={[styles.statNumber, { color: theme.colors.textPrimary }]}>
                {formatProfileCount(value)}
              </Text>
              <Text style={[styles.statLabel, { color: theme.colors.textPrimary }]}>{label}</Text>
            </PressableScale>
          ))}
        </View>
      </View>
      <View style={styles.identity}>
        {liveSession ? <OpenLiveBadge session={liveSession} viewer={followerRef} /> : null}
        <View style={styles.nameRow}>
          <Text style={[styles.displayName, { color: theme.colors.textPrimary }]}>
            {publisher?.displayName ?? (profileQuery.isError ? 'Profile unavailable' : 'Loading…')}
          </Text>
          {publisher?.verified ? (
            <AppIcon name="verified" size={14} color={theme.colors.primary} strokeWidth={2} />
          ) : null}
        </View>
        {publisher ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {publisher.type === 'business'
              ? `Business${publisher.businessCategory ? ` · ${publisher.businessCategory}` : ''}`
              : 'Personal profile'}
            {publisher.handle ? `  @${publisher.handle}` : ''}
          </Text>
        ) : null}
      </View>
      {profile?.details?.location ? (
        <View style={styles.detailRow}>
          <AppIcon name="location" size={13} color={theme.colors.textSecondary} />
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>{profile.details.location}</Text>
        </View>
      ) : null}
      {profile?.details?.bio ? (
        <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>{profile.details.bio}</Text>
      ) : null}
      {profile?.details?.website ? (
        <View style={styles.detailRow}>
          <AppIcon name="globe" size={13} color={theme.colors.textSecondary} />
          <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.link }]}>{profile.details.website}</Text>
        </View>
      ) : null}

      {isOwnProfile && activeRef?.type === 'personal' ? (
        <ReferralProfileTiles
          userId={activeRef.id}
          onRefer={() => navigation.navigate('Main', { screen: 'Settings', params: { screen: 'ReferEarn', initial: false } })}
          onRewards={() => navigation.navigate('Main', { screen: 'Settings', params: { screen: 'MyRewards', initial: false } })}
        />
      ) : null}

      {canAddBusinessProduct && activeRef ? (
        <View style={styles.summaryCard}>
          <GlassBackdrop variant="floating" radius={glassTokens.radius.card} />
          <PressableScale
            accessibilityLabel="Add product for this business"
            onPress={() => navigation.navigate('CreateExploreProduct', {
              publisherProfileId: activeRef.id,
              publisherProfileType: 'business',
            })}
            style={styles.addProductButton}>
            <GlassBackdrop variant="selected" radius={glassTokens.radius.control} />
            <AppIcon name="shopping-bag" size={18} color="#FFFFFF" />
            <Text style={styles.addProductLabel}>Add Product</Text>
          </PressableScale>
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            List products as this business. Public Shop listings appear after review.
          </Text>
        </View>
      ) : null}

      {showSocialActions ? (
        <View style={styles.socialActions}>
          <PressableScale
            accessibilityLabel={followLabel}
            accessibilityState={{ disabled: followDisabled, busy: followMutation.isPending, selected: followSelected }}
            onPress={onFollowPress}
            disabled={followDisabled}
            style={[
              styles.followButton,
              { opacity: relationship?.isBlocked ? 0.55 : 1 },
            ]}>
            <GlassBackdrop variant={followSelected ? 'floating' : 'selected'} radius={glassTokens.radius.control} />
            <View style={styles.socialActionIcon}>
              {followMutation.isPending ? (
                <ActivityIndicator size="small" color={followColor} />
              ) : (
                <AppIcon
                  name={isDisplayedRequested ? 'clock' : isDisplayedFollowing ? 'check' : 'follow'}
                  size={18}
                  color={followColor}
                />
              )}
            </View>
            <Text style={[styles.followButtonText, { color: followColor }]}>
              {followLabel}
            </Text>
          </PressableScale>
          <PressableScale
            accessibilityLabel="Message profile"
            accessibilityState={{ disabled: messageDisabled, busy: openingChat }}
            onPress={() => void onMessagePress()}
            disabled={messageDisabled}
            style={[styles.messageButton, { opacity: messageDisabled ? 0.55 : 1 }]}>
            <GlassBackdrop variant="floating" radius={glassTokens.radius.control} />
            <View style={styles.socialActionIcon}>
              {openingChat ? (
                <ActivityIndicator size="small" color={theme.colors.textPrimary} />
              ) : (
                <AppIcon name="message-circle" size={18} color={theme.colors.textPrimary} />
              )}
            </View>
            <Text style={[styles.messageButtonText, { color: theme.colors.textPrimary }]}>Message</Text>
          </PressableScale>
        </View>
      ) : null}
      {showSocialActions && relationship?.canMessage !== true ? (
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary, paddingHorizontal: 16 }]}>
          {messagingUnavailableReason(relationship)}
        </Text>
      ) : null}
      {showSocialActions && followedRef && relationship?.isFollowing && isDisplayedFollowing ? (
        <FollowSuggestionsSection surface="similar" anchor={followedRef} horizontalInset={16} />
      ) : null}

      {isOwner && inProgress.length > 0 ? (
        <View style={styles.summaryCard}>
          <GlassBackdrop variant="dense" radius={glassTokens.radius.card} />
          <Text style={[theme.typography.section, { color: theme.colors.textPrimary }]}>
            In progress
          </Text>
          {inProgress.slice(0, 5).map(item => (
            <View key={item.id} style={styles.progressRow}>
              <Text
                numberOfLines={1}
                style={[theme.typography.bodySmall, styles.progressCaption, { color: theme.colors.textPrimary }]}>
                {item.contentType === 'clip' ? 'Clip' : item.contentType === 'story' ? 'Story' : 'Post'}
                {item.caption ? ` · ${item.caption}` : ''}
              </Text>
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {STATUS_LABEL[item.contentStatus] ?? item.contentStatus}
              </Text>
              {DISCARDABLE.has(item.contentStatus) ? (
                <PressableScale
                  accessibilityLabel="Discard"
                  hitSlop={8}
                  onPress={() =>
                    Alert.alert('Discard this draft?', undefined, [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Discard',
                        style: 'destructive',
                        onPress: () => {
                          discardContentDraft(item.contentType, item.draftId).finally(
                            () => refetchMine(),
                          );
                        },
                      },
                    ])
                  }>
                  <AppIcon name="trash" size={18} color={theme.colors.textSecondary} />
                </PressableScale>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.tabBar}>
        <GlassBackdrop variant="floating" radius={glassTokens.radius.pill} />
        {(
          [
            { id: 'clip' as const, icon: 'reels' },
            { id: 'flash' as const, icon: 'grid' },
          ] as const
        ).map(item => {
          const active = tab === item.id;
          return (
            <PressableScale
              key={item.id}
              accessibilityLabel={item.id === 'flash' ? 'Posts' : 'Clips'}
              accessibilityState={{ selected: active }}
              onPress={() => setTab(item.id)}
              style={styles.tabItem}>
              {active ? <GlassBackdrop variant="selected" radius={glassTokens.radius.pill} /> : null}
              <AppIcon
                name={item.icon}
                size={22}
                color={active ? '#FFFFFF' : theme.colors.textSecondary}
                strokeWidth={active ? 2.25 : 1.75}
              />
            </PressableScale>
          );
        })}
      </View>
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <View
        style={[
          styles.topBar,
          { marginTop: insets.top + 4 },
        ]}>
        <GlassBackdrop variant="floating" radius={glassTokens.radius.control} />
        <IconButton name="back" onPress={() => navigation.goBack()} accessibilityLabel="Back" variant="plain" />
        <Text numberOfLines={1} style={[styles.title, { color: theme.colors.textPrimary }]}>
          {publisher?.handle ?? publisher?.displayName ?? ''}
        </Text>
        {isOwnProfile && publisher && activeRef ? (
          <IconButton name="share" accessibilityLabel="Share profile" variant="plain" onPress={() => {
            chooseKnockShare(navigation, { kind: 'profile', id: activeRef.id, profileType: activeRef.type }, async () => {
              await Share.share({ message: profileShareMessage({ id: activeRef.id, name: publisher.displayName, type: activeRef.type }) });
            });
          }} />
        ) : <View style={styles.topSpacer} />}
      </View>
      <FlatList
        data={posts}
        key={`${activeRef?.id ?? 'none'}-${tab}`}
        numColumns={3}
        keyExtractor={item => item.id}
        ListHeaderComponent={header}
        refreshing={postsQuery.isRefetching}
        onRefresh={() => {
          refetchProfile();
          refetchPosts();
          if (isOwner) refetchMine();
        }}
        columnWrapperStyle={posts.length > 0 ? styles.gridRow : undefined}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
              {postsQuery.isLoading
                ? 'Loading…'
                : relationship && !relationship.canViewContent
                  ? 'Private profile · follow to view'
                  : tab === 'clip'
                  ? activeRef?.type === 'business'
                    ? 'No clips from this provider yet.'
                    : 'No clips yet'
                  : 'No posts yet'}
            </Text>
            {!postsQuery.isLoading &&
            tab === 'clip' &&
            activeRef?.type === 'business' &&
            providerCategoryId ? (
              <PressableScale
                accessibilityLabel="Explore clips from similar providers"
                onPress={() => openClips(undefined, true)}
                style={[
                  styles.exploreClipsButton,
                  { backgroundColor: theme.colors.primary },
                ]}>
                <AppIcon name="reels" size={17} color="#FFFFFF" />
                <Text style={styles.exploreClipsLabel}>
                  Explore similar providers
                </Text>
              </PressableScale>
            ) : null}
          </View>
        }
        renderItem={({ item }) => {
          const isClip = item.format === 'clip' && item.mediaType === 'video' ||
            tab === 'clip' && item.format === 'flash' &&
            (item.mediaType === 'video' || item.mediaType === 'hybrid') &&
            Boolean(item.media?.some(media => media.kind === 'video'));
          const thumb = isClip
            ? item.posterUrl ?? item.media?.find(media => media.kind === 'video')?.posterUrl ?? null
            : thumbnailOf(item);
          return (
            <PressableScale
              disabled={!isClip}
              accessibilityLabel={isClip ? 'Open clip' : undefined}
              onPress={() => openClips(item.id)}
              style={[
                styles.cell,
                { width: cellSize, height: cellSize, backgroundColor: theme.colors.surfaceMuted },
              ]}>
              {thumb ? (
                <Image source={{ uri: thumb }} style={styles.cellImage} />
              ) : isClip ? (
                <View
                  style={[
                    styles.cellPlaceholder,
                    { backgroundColor: softFill(theme.colors.primary, 0.16) },
                  ]}>
                  <AppIcon name="reels" size={22} color={theme.colors.primary} />
                </View>
              ) : (
                <Text numberOfLines={4} style={[theme.typography.caption, styles.cellText, { color: theme.colors.textPrimary }]}>
                  {item.caption}
                </Text>
              )}
              {isClip || item.mediaType === 'video' ? (
                <View style={styles.videoBadge}>
                  <AppIcon name="play" size={16} color="#fff" strokeWidth={2} fill="#fff" />
                </View>
              ) : null}
            </PressableScale>
          );
        }}
      />
      {publisher?.avatarUrl && activeRef?.id === photoProfileId && publisher.id === photoProfileId ? (
        <PhotoViewer key={publisher.avatarUrl} url={publisher.avatarUrl} imageLabel="Profile photo" onClose={closePhoto} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
  },
  topSpacer: { width: Platform.OS === 'android' ? 48 : 44 },
  title: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '700' },
  header: { paddingHorizontal: 16, paddingTop: 12, gap: 12 },
  statsRow: { flexDirection: 'row', alignItems: 'center', gap: 28 },
  avatar: { width: 86, height: 86, borderRadius: 43 },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  stats: { flex: 1, flexDirection: 'row', justifyContent: 'space-between', paddingRight: 8 },
  statItem: { alignItems: 'center', gap: 2 },
  statNumber: { fontSize: 16, fontWeight: '700' },
  statLabel: { fontSize: 14 },
  identity: { gap: 4 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  summaryCard: { padding: 12, gap: 8 },
  addProductButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  addProductLabel: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  socialActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  followButton: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  messageButton: { minHeight: 48, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  socialActionIcon: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  messageButtonText: { fontSize: 14, fontWeight: '700' },
  followButtonText: { fontSize: 14, fontWeight: '700' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  displayName: { fontSize: 14, fontWeight: '700' },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  progressCaption: { flex: 1 },
  tabBar: { flexDirection: 'row', marginTop: 4, marginBottom: 8, padding: 3, gap: 4 },
  tabItem: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    paddingVertical: 12,
  },
  gridRow: { gap: 1, marginBottom: 1 },
  cell: { marginBottom: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  cellImage: { width: '100%', height: '100%' },
  cellPlaceholder: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellText: { padding: 8 },
  videoBadge: { position: 'absolute', top: 8, right: 8 },
  empty: { alignItems: 'center', paddingVertical: 48 },
  exploreClipsButton: {
    marginTop: 16,
    minHeight: 42,
    paddingHorizontal: 18,
    borderRadius: 21,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  exploreClipsLabel: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
