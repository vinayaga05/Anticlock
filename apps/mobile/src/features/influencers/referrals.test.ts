import { checkoutReferralTokens, rememberPromotionReferral } from './referrals';

const mockValues = new Map<string, string>();
jest.mock('@/shared/services/storage', () => ({ storage: {
  set: (key: string, value: string) => mockValues.set(key, value),
  getString: (key: string) => mockValues.get(key),
  remove: (key: string) => mockValues.delete(key),
} }));

beforeEach(() => mockValues.clear());

test('passes the latest token only for products in this account’s checkout', () => {
  const expiresAt = '2099-06-01T00:00:00Z';
  rememberPromotionReferral('buyer-a', { productId: 'common', referralToken: 'older', expiresAt });
  rememberPromotionReferral('buyer-b', { productId: 'common', referralToken: 'another-buyer', expiresAt });
  rememberPromotionReferral('buyer-a', { productId: 'common', referralToken: 'newer', expiresAt });
  rememberPromotionReferral('buyer-a', { productId: 'not-in-cart', referralToken: 'other-product', expiresAt });
  expect(checkoutReferralTokens('buyer-a', ['common', 'unrelated', 'common'])).toEqual(['newer']);
  expect(checkoutReferralTokens('buyer-b', ['common'])).toEqual(['another-buyer']);
  expect(checkoutReferralTokens(undefined, ['common'])).toEqual([]);
});

test('drops expired or invalid referral records without blocking checkout', () => {
  rememberPromotionReferral('buyer-a', { productId: 'expired', referralToken: 'old', expiresAt: '2001-06-01T00:00:00Z' });
  mockValues.set('promotion-referral.buyer-a.invalid', 'unable to parse');
  expect(checkoutReferralTokens('buyer-a', ['expired', 'invalid'])).toEqual([]);
  expect(mockValues.size).toBe(0);
});
