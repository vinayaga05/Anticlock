import React from 'react';
import { Platform, Share } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import type { GroupProfileRef } from '@anticlock/contracts';
import { KnockShareSheet } from '@/features/messages/components/KnockShareSheet';
import { useContentProfileQuery } from '@/shared/api/storyHooks';
import type { FlashPost } from '@/shared/data/flash/types';
import { useEngagementStore } from '@/shared/services/engagementRepository';
import { track } from '@/shared/analytics';
import type { EventParams } from '@/shared/analytics/events';

type Props = {
  post: FlashPost;
  engagementSurface?: EventParams<'content_engagement'>['surface'];
  viewerProfile?: GroupProfileRef;
  onClose: () => void;
};

export function FlashShareSheet({ post, engagementSurface = 'flash', viewerProfile, onClose }: Props) {
  const shareContent = useEngagementStore(state => state.shareContent);
  const postId = post.id;
  const publicPost = post.source === 'api' && post.visibility === 'public';
  const publisherType = post.publisherProfileType ?? post.author.profileType;
  const publisherId = post.publisherProfileId ?? post.author.id;
  const publisher = useContentProfileQuery(
    publicPost ? publisherType : undefined,
    publicPost ? publisherId : undefined,
    viewerProfile,
  );
  const link = publicPost && !publisher.isError && publisher.data?.isPrivate === false
    ? `https://anticlock.online/flash/${encodeURIComponent(postId)}`
    : undefined;

  return (
    <KnockShareSheet
      item={{ kind: 'flash', id: postId }}
      engagementSurface={engagementSurface}
      viewerProfile={viewerProfile}
      onClose={onClose}
      onShared={() => shareContent(postId)}
      shareLink={link}
      onCopyLink={link ? () => Clipboard.setString(link) : undefined}
      onShareExternally={link ? async caption => {
        const result = await Share.share({
          message: caption.trim() ? `${caption.trim()}\n${link}` : link,
        });
        if (result.action === Share.sharedAction) {
          shareContent(postId);
          if (Platform.OS === 'ios') {
            track('content_engagement', { surface: engagementSurface, content_type: 'post', action: 'share' });
          }
        }
      } : undefined}
    />
  );
}
