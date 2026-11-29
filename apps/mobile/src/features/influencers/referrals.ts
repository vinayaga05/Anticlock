import { storage } from '@/shared/services/storage';
import type { Referral } from './api';

const keyFor = (userId: string, productId: string) =>
  `promotion-referral.${userId}.${productId}`;

export function rememberPromotionReferral(userId: string, referral: Referral) {
  storage.set(keyFor(userId, referral.productId), JSON.stringify(referral));
}

export function checkoutReferralTokens(userId: string | undefined, productIds: string[]) {
  if (!userId) return [];
  const tokens: string[] = [];
  for (const productId of new Set(productIds)) {
    const key = keyFor(userId, productId);
    const value = storage.getString(key);
    if (!value) continue;
    try {
      const referral = JSON.parse(value) as Referral;
      if (referral.productId === productId &&
        typeof referral.referralToken === 'string' &&
        Date.parse(referral.expiresAt) > Date.now()) {
        tokens.push(referral.referralToken);
        continue;
      }
    } catch {
      // Discard older or corrupted values.
    }
    storage.remove(key);
  }
  return tokens;
}
