import { useEffect } from 'react';
import { Linking } from 'react-native';
import { rootNavigationRef } from './rootNavigation';
import { createMMKV } from 'react-native-mmkv';
import { CommonActions } from '@react-navigation/native';
import { isApiEnabled } from '@/shared/api/config';
import { scopedStorageId } from '@/shared/config/runtimeEnvironment';
import { recordPromotionClick } from '@/features/influencers/api';
import { parsePromotionLink, promotionAppUrl } from '@/features/influencers/promotionLinks';

const storage = createMMKV({ id: scopedStorageId('deep-link-storage') });
const PENDING_LINK_KEY = 'pending_deep_link';
let preparedReferral: {
  url: string;
  promotionId: string;
  token: Promise<string | undefined>;
} | undefined;

/**
 * Store a deep link URL when the user is not authenticated.
 * This link will be navigated to after successful login.
 */
export function storePendingDeepLink(url: string): void {
  storage.set(PENDING_LINK_KEY, url);
}

/** Preserve a native shared-link click while the buyer completes sign-in. */
export function capturePendingDeepLink(url: string): void {
  const link = parsePromotionLink(url);
  const stored = storage.getString(PENDING_LINK_KEY);
  const deferred = stored ? parsePromotionLink(stored) : null;
  if (isApiEnabled && link && !link.referralToken) {
    if (deferred && deferred.promotionId === link.promotionId &&
      (deferred.referralToken || preparedReferral?.url === url)) return;
    const token = recordPromotionClick(link.promotionId, 'shared_link').then(referral => {
      if (storage.getString(PENDING_LINK_KEY) === url) {
        storePendingDeepLink(promotionAppUrl(link.promotionId, referral.referralToken));
      }
      return referral.referralToken;
    }).catch(() => undefined);
    preparedReferral = { url, promotionId: link.promotionId, token };
  }
  storePendingDeepLink(url);
}

export function takePreparedPromotionReferral(promotionId: string) {
  if (preparedReferral?.promotionId !== promotionId) return undefined;
  const { token } = preparedReferral;
  preparedReferral = undefined;
  return token;
}

/**
 * Retrieve and clear the pending deep link.
 */
export function consumePendingDeepLink(): string | undefined {
  const url = storage.getString(PENDING_LINK_KEY);
  if (url) {
    storage.remove(PENDING_LINK_KEY);
  }
  return url;
}

/**
 * Clear any pending deep link without consuming it.
 */
export function clearPendingDeepLink(): void {
  preparedReferral = undefined;
  storage.remove(PENDING_LINK_KEY);
}

export function openPendingDeepLink() {
  if (!rootNavigationRef.isReady()) return;
  const url = consumePendingDeepLink();
  if (!url) return;

  const promotion = parsePromotionLink(url);
  if (promotion) {
    const current = rootNavigationRef.getCurrentRoute();
    if (current?.name === 'InfluencerPromotion' && current.params &&
      'promotionId' in current.params && current.params.promotionId === promotion.promotionId) {
      if (promotion.referralToken) rootNavigationRef.dispatch(CommonActions.setParams(promotion));
      return;
    }
    rootNavigationRef.navigate('InfluencerPromotion', promotion);
    return;
  }
  Linking.openURL(url).catch(() => storePendingDeepLink(url));
}

/**
 * Hook to handle pending deep links after authentication.
 * Call this in your authenticated app root to process any
 * stored deep links after login.
 */
export function usePendingDeepLink(isAuthenticated: boolean): void {
  useEffect(() => {
    if (!isAuthenticated) return;
    openPendingDeepLink();
    const unsubscribe = rootNavigationRef.addListener('state', openPendingDeepLink);
    return unsubscribe;
  }, [isAuthenticated]);
}
