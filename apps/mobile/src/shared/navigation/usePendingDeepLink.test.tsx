import React from 'react';
import Renderer from 'react-test-renderer';
import { Linking } from 'react-native';
import { capturePendingDeepLink, storePendingDeepLink, takePreparedPromotionReferral, usePendingDeepLink } from './usePendingDeepLink';
import { recordPromotionClick } from '@/features/influencers/api';

const mockStorage = new Map<string, string>();
let mockReady = true;
let mockStateListener: (() => void) | undefined;
const mockNavigate = jest.fn();
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ set: (key: string, value: string) => mockStorage.set(key, value), getString: (key: string) => mockStorage.get(key), remove: (key: string) => mockStorage.delete(key) }) }));
jest.mock('./rootNavigation', () => ({ rootNavigationRef: {
  isReady: () => mockReady,
  getCurrentRoute: () => undefined,
  navigate: (...args: unknown[]) => mockNavigate(...args),
  addListener: (_event: string, listener: () => void) => { mockStateListener = listener; return () => { mockStateListener = undefined; }; },
} }));
jest.mock('@/shared/api/config', () => ({ isApiEnabled: true }));
jest.mock('@/features/influencers/api', () => ({ recordPromotionClick: jest.fn() }));
function Probe({ completed }: { completed: boolean }) { usePendingDeepLink(completed); return null; }
beforeEach(() => { jest.clearAllMocks(); mockStorage.clear(); mockReady = true; mockStateListener = undefined; jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined); });
afterEach(() => jest.restoreAllMocks());

test('holds an ID-based profile link throughout setup and opens it once after completion', async () => {
  const url = 'anticlock://profile/immutable-user-id';
  storePendingDeepLink(url);
  let tree!: Renderer.ReactTestRenderer;
  await Renderer.act(async () => { tree = Renderer.create(<Probe completed={false} />); });
  expect(Linking.openURL).not.toHaveBeenCalled();
  await Renderer.act(async () => tree.update(<Probe completed />));
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  expect(Linking.openURL).toHaveBeenCalledWith(url);
  await Renderer.act(async () => mockStateListener?.());
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  Renderer.act(() => tree.unmount());
});
test('waits for the navigator instead of dropping a cold-start link', async () => {
  mockReady = false;
  storePendingDeepLink('anticlock://profile/id');
  let tree!: Renderer.ReactTestRenderer;
  await Renderer.act(async () => { tree = Renderer.create(<Probe completed />); });
  expect(Linking.openURL).not.toHaveBeenCalled();
  mockReady = true;
  await Renderer.act(async () => mockStateListener?.());
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  Renderer.act(() => tree.unmount());
});

const promotionId = 'ed3b2a59-3ab7-49bd-b557-d74294a01ed4';

test('records a direct native shared click once before OTP and preserves its token for checkout', async () => {
  const url = `https://site.anticlock.online/promotions/${promotionId}`;
  jest.mocked(recordPromotionClick).mockResolvedValueOnce({
    referralToken: 'native-referral',
    productId: 'product-1',
    expiresAt: '2026-11-30T12:00:00Z',
  });
  capturePendingDeepLink(url);
  capturePendingDeepLink(url);
  expect(recordPromotionClick).toHaveBeenCalledTimes(1);
  expect(recordPromotionClick).toHaveBeenCalledWith(promotionId, 'shared_link');
  const token = await takePreparedPromotionReferral(promotionId);
  expect(token).toBe('native-referral');

  let tree!: Renderer.ReactTestRenderer;
  await Renderer.act(async () => { tree = Renderer.create(<Probe completed={false} />); });
  expect(mockNavigate).not.toHaveBeenCalled();
  await Renderer.act(async () => tree.update(<Probe completed />));
  expect(mockNavigate).toHaveBeenCalledWith('InfluencerPromotion', { promotionId, referralToken: token });
  expect(Linking.openURL).not.toHaveBeenCalled();
  await Renderer.act(async () => tree.unmount());
});

test('preserves a browser-issued token without recording the same click again', async () => {
  capturePendingDeepLink(`anticlock://promotions/${promotionId}?referralToken=browser-token`);
  let tree!: Renderer.ReactTestRenderer;
  await Renderer.act(async () => { tree = Renderer.create(<Probe completed />); });
  expect(recordPromotionClick).not.toHaveBeenCalled();
  expect(mockNavigate).toHaveBeenCalledWith('InfluencerPromotion', { promotionId, referralToken: 'browser-token' });
  await Renderer.act(async () => tree.unmount());
});
