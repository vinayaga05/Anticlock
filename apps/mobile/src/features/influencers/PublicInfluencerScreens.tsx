import Clipboard from '@react-native-clipboard/clipboard';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Image } from 'react-native';
import Video from 'react-native-video';
import { ApiError } from '@/shared/api/client';
import { createAnalyticsEventId } from '@/shared/api/reelAnalytics';
import { recordContentClipView } from '@/shared/api/contentEngagement';
import { Button } from '@/shared/components/Button';
import { useAuth } from '@/shared/context/AuthProvider';
import { takePreparedPromotionReferral } from '@/shared/navigation/usePendingDeepLink';
import type { RootStackParamList } from '@/shared/navigation/types';
import { claimPromotionReferral, recordPromotionClick, usePublicInfluencer, usePublicPromotion } from './api';
import { promotionUrl } from './promotionLinks';
import { rememberPromotionReferral } from './referrals';
import { Copy, Disclosure, Notice, Page, QueryState, Section, errorMessage, influencerStyles } from './ui';

export function copyPromotionLink(promotionId: string, shareUrl?: string | null) {
  Clipboard.setString(shareUrl || promotionUrl(promotionId));
  Alert.alert('Promotion link copied');
}

export function PublicInfluencerScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'InfluencerPublic'>) {
  const focused = useIsFocused();
  const query = usePublicInfluencer(route.params.username);
  if (!query.data) {
    return <Page><QueryState loading={query.isLoading} error={query.error} reload={() => query.refetch()} /></Page>;
  }
  const { profile, promotions, reviews, score, rating, reviewCount } = query.data;
  return (
    <Page>
      <Section title={profile.displayName}>
        {profile.photoUrl ? <Image source={{ uri: profile.photoUrl }} style={influencerStyles.avatar} /> : null}
        <Copy strong>@{profile.username}</Copy>
        {profile.location ? <Copy>{profile.location}</Copy> : null}
        <Copy>{profile.bio}</Copy>
        <Copy>{profile.categories.join(' · ')}</Copy>
      </Section>
      {profile.portfolioVideoUrl ? (
        <Section title="Portfolio">
          <Video source={{ uri: profile.portfolioVideoUrl }} style={influencerStyles.media} controls paused={!focused} />
        </Section>
      ) : null}
      <Section title="Profile Score">
        <Copy strong>{score.status === 'scored' ? `${score.percent}%` : 'New influencer'}</Copy>
        <Copy>{score.sampleSize} scored collaborations across {score.sellerCount} sellers</Copy>
        {score.status === 'new' ? <Copy>The score appears after three scored collaborations across at least two sellers.</Copy> : null}
      </Section>
      <Section title="Verified seller reviews">
        <Copy>{rating === null ? 'No verified reviews yet.' : `${rating.toFixed(1)} out of 5 · ${reviewCount} reviews`}</Copy>
        {reviews.map(review => (
          <React.Fragment key={review.id}>
            <Copy strong>{review.sellerName} · {review.rating} out of 5</Copy>
            <Copy>Communication {review.communication} · Content {review.contentQuality} · Reliability {review.reliability}</Copy>
            {review.body ? <Copy>{review.body}</Copy> : null}
          </React.Fragment>
        ))}
      </Section>
      <Section title="Promotions">
        {promotions.length === 0 ? <Copy>No public promotions yet.</Copy> : null}
        {promotions.map(promotion => (
          <Button key={promotion.id} title={`Affiliate · ${promotion.productTitle}`} variant="secondary"
            onPress={() => navigation.navigate('InfluencerPromotion', { promotionId: promotion.id, browseVideo: true })} />
        ))}
      </Section>
    </Page>
  );
}

export function PublicPromotionScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'InfluencerPromotion'>) {
  const { promotionId, referralToken, browseVideo, source = 'shared_link' } = route.params;
  const focused = useIsFocused();
  const { user } = useAuth();
  const query = usePublicPromotion(promotionId);
  const promotion = query.data;
  const openedRef = useRef(false);
  const clickPending = useRef(false);
  const capturedView = useRef(false);
  const [buying, setBuying] = useState(false);
  const [error, setError] = useState<string>();

  const openShop = useCallback(async (path: 'shared_link' | 'shop_button') => {
    if (!promotion || clickPending.current) return;
    clickPending.current = true;
    setBuying(true);
    setError(undefined);
    try {
      if (user && user.id !== 'temporary-guest') {
        const token = path === 'shared_link'
          ? referralToken ?? await takePreparedPromotionReferral(promotion.id)
          : undefined;
        let referral;
        try {
          if (token) {
            referral = await claimPromotionReferral(token, promotion.id);
          } else if (promotion.active) {
            referral = await recordPromotionClick(promotion.id, path);
          }
        } catch (cause) {
          // A stale campaign or referral still opens the normal product page.
          if (!(cause instanceof ApiError) || ![400, 403, 404, 409, 410].includes(cause.status)) {
            throw cause;
          }
          if (token && promotion.active) {
            try {
              referral = await recordPromotionClick(promotion.id, path);
            } catch (retryError) {
              if (!(retryError instanceof ApiError) ||
                ![400, 403, 404, 409, 410].includes(retryError.status)) throw retryError;
            }
          }
        }
        if (referral?.productId === promotion.productId) {
          rememberPromotionReferral(user.id, referral);
        }
      }
      navigation.navigate('ProductDetail', { productId: promotion.productId, promotionId: promotion.id });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      clickPending.current = false;
      setBuying(false);
    }
  }, [navigation, promotion, referralToken, user]);

  useEffect(() => {
    openedRef.current = false;
    capturedView.current = false;
  }, [promotionId]);
  useEffect(() => {
    if (!focused || browseVideo || promotion?.id !== promotionId || openedRef.current) return;
    openedRef.current = true;
    openShop(source);
  }, [browseVideo, focused, openShop, promotion, promotionId, source]);

  function trackView(seconds: number, completed = false) {
    const watchedMs = Math.round(seconds * 1000);
    if (!promotion?.clipId || capturedView.current || !Number.isFinite(watchedMs) ||
      (watchedMs < 2000 && !completed)) return;
    capturedView.current = true;
    recordContentClipView(promotion.clipId, {
      eventId: createAnalyticsEventId(),
      watchedMs: Math.max(watchedMs, 2000),
    }).catch(() => undefined);
  }

  if (!promotion) {
    return <Page><QueryState loading={query.isLoading} error={query.error} reload={() => query.refetch()} /></Page>;
  }
  return (
    <Page>
      <Disclosure detail={promotion.disclosure} />
      <Section title={promotion.productTitle}>
        {promotion.videoUrl ? (
          <Video source={{ uri: promotion.videoUrl }} style={influencerStyles.media}
            controls paused={!focused || buying}
            onProgress={({ currentTime }) => trackView(currentTime)}
            onEnd={() => trackView(0, true)} />
        ) : null}
        <Copy>{promotion.caption}</Copy>
        <Button title={`${promotion.displayName} · @${promotion.username}`} variant="ghost"
          onPress={() => navigation.navigate('InfluencerPublic', { username: promotion.username })} />
        {error ? <Notice message={error} /> : null}
        {!promotion.productAvailable ? <Copy strong>Product currently unavailable</Copy> : null}
        <Button title={promotion.active ? 'Shop' : 'View product'} loading={buying} icon="shopping-bag"
          onPress={() => openShop(error && !browseVideo ? source : 'shop_button')} />
        {promotion.active ? <Button title="Copy promotion link" variant="secondary" icon="share" onPress={() => copyPromotionLink(promotion.id, promotion.shareUrl)} /> : null}
        {!navigation.canGoBack() ? <Button title="Browse Knock Shop" variant="secondary"
          onPress={() => navigation.navigate('Main', { screen: 'Shop' })} /> : null}
      </Section>
    </Page>
  );
}
