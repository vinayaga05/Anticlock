jest.mock('@react-navigation/native', () => ({
  createNavigationContainerRef: () => ({ isReady: () => false, navigate: jest.fn() }),
}));

import { routeForNotification } from './rootNavigation';

test('opens each Shop notification in the recipient’s workspace', () => {
  const enquiryId = '11111111-1111-4111-8111-111111111111';
  const orderId = '22222222-2222-4222-8222-222222222222';
  const businessId = '33333333-3333-4333-8333-333333333333';
  expect(routeForNotification({ kind: 'shop_quote', enquiryId })).toEqual({ screen: 'ShopQuoteDetail', params: { enquiryId } });
  expect(routeForNotification({ kind: 'shop_quote', enquiryId, businessId })).toEqual({
    screen: 'ShopQuoteDetail', params: { enquiryId, providerId: businessId },
  });
  expect(routeForNotification({ kind: 'shop_order', orderId })).toEqual({ screen: 'MyOrders' });
  expect(routeForNotification({ kind: 'shop_order', orderId, businessId })).toEqual({
    screen: 'ShopManage', params: { providerId: businessId },
  });
});

test('opens My Rewards from a credit notification', () => {
  expect(routeForNotification({ type: 'status_update', kind: 'knock_rewards' })).toEqual({ screen: 'Main', params: { screen: 'Settings', params: { screen: 'MyRewards', initial: false } } });
});

test('opens an influencer approval or invitation for the correct campaign identity', () => {
  expect(routeForNotification({ feature: 'influencer', role: 'seller', collaborationId: 'campaign-1', businessId: 'business-1' })).toEqual({
    screen: 'InfluencerCollaboration', params: { collaborationId: 'campaign-1', businessId: 'business-1' },
  });
  expect(routeForNotification({ feature: 'influencer', role: 'influencer', collaborationId: 'campaign-1' })).toEqual({
    screen: 'InfluencerCollaboration', params: { collaborationId: 'campaign-1' },
  });
  expect(routeForNotification({ feature: 'influencer', payoutId: 'payout-1' })).toEqual({ screen: 'InfluencerWorkspace' });
});

test('routes the intended owner to invitations and the referrer to Businesses', () => {
  expect(routeForNotification({ type: 'status_update', kind: 'business_owner_invitation' })).toEqual({ screen: 'BusinessInvitations' });
  expect(routeForNotification({ type: 'status_update', kind: 'business_referral' })).toEqual({
    screen: 'InfluencerWorkspace', params: { initialTab: 'Businesses' },
  });
  expect(routeForNotification({ type: 'status_update', kind: 'business_referral', event: 'earning' })).toEqual({
    screen: 'InfluencerWorkspace', params: { initialTab: 'Earnings' },
  });
  const applicationId = '11111111-1111-4111-8111-111111111111';
  expect(routeForNotification({ type: 'status_update', kind: 'business_owner_update', applicationId })).toEqual({
    screen: 'ProviderApplicationStatus', params: { applicationId },
  });
});

describe('Explore notification routing', () => {
  it('opens the creator event submission from a review notification', () => {
    expect(routeForNotification({ entityType: 'event', entityId: 'event-1' })).toEqual({
      screen: 'ExploreSubmissionDetail',
      params: { itemId: 'event-1', kind: 'event' },
    });
  });

  it('opens the creator product submission from a review notification', () => {
    expect(routeForNotification({ entityType: 'product', entityId: 'product-1' })).toEqual({
      screen: 'ExploreSubmissionDetail',
      params: { itemId: 'product-1', kind: 'product' },
    });
  });
});

describe('booking notification routing', () => {
  it('opens the exact booking detail from a booking event', () => {
    expect(routeForNotification({
      kind: 'booking',
      bookingId: 'booking-1',
      screen: 'BookingDetail',
    })).toEqual({
      screen: 'BookingDetail',
      params: { bookingId: 'booking-1' },
    });
  });
});

it('opens the Stream conversation from a message', () => {
  expect(routeForNotification({ type: 'new_message', channelId: 'profile-chat' })).toEqual({
    screen: 'Thread',
    params: { conversationId: 'profile-chat', channelId: 'profile-chat' },
  });
});

it('routes a verified social comment to its business thread and drops malformed data', () => {
  const businessId = '11111111-1111-4111-8111-111111111111';
  const threadId = '22222222-2222-4222-8222-222222222222';
  const payload = { type: 'social_comment', kind: 'social-inbox-thread', businessId, threadId };
  expect(routeForNotification(payload)).toEqual({ screen: 'SocialInboxThread', params: { businessId, threadId } });
  expect(routeForNotification({ ...payload, threadId: '../../../messages' })).toBeNull();
  expect(routeForNotification({ ...payload, businessId: undefined })).toBeNull();
  expect(routeForNotification({ type: 'social_comment', kind: 'social-unavailable' })).toEqual({ screen: 'Inbox' });
});

it('routes an authenticated group notification to the exact participant profile', () => {
  const conversationId = '11111111-1111-4111-8111-111111111111';
  const viewerProfile = { id: '22222222-2222-4222-8222-222222222222', type: 'business' };
  expect(routeForNotification({ type: 'new_message', kind: 'group_message', conversationId, viewerProfile })).toEqual({
    screen: 'GroupThread', params: { conversationId, viewerProfile },
  });
  expect(routeForNotification({ type: 'new_message', kind: 'group_message', conversationId })).toBeNull();
  expect(routeForNotification({ type: 'new_message', kind: 'group_unavailable' })).toEqual({
    screen: 'Inbox',
  });
});

it('opens follow requests for the receiving profile', () => {
  expect(routeForNotification({
    type: 'follow_request', followedProfile: { type: 'business', id: 'business-id' },
  })).toEqual({
    screen: 'ProfileConnections',
    params: { profileId: 'business-id', profileType: 'business', direction: 'followers' },
  });
});

it('opens the exact liked Flash post or Clip with its recipient profile', () => {
  const postId = '11111111-1111-4111-8111-111111111111';
  const viewerProfile = { id: '22222222-2222-4222-8222-222222222222', type: 'business' };
  const data = { type: 'content_post_like', kind: 'content_post_like', postId, viewerProfile };
  expect(routeForNotification({ ...data, format: 'flash' })).toEqual({
    screen: 'SharedFlashPost', params: { postId, viewer: viewerProfile },
  });
  expect(routeForNotification({ ...data, format: 'clip' })).toEqual({
    screen: 'SharedClip', params: { clipId: postId, viewer: viewerProfile },
  });
  expect(routeForNotification({ ...data, format: 'story' })).toBeNull();
  expect(routeForNotification({ ...data, format: 'clip', viewerProfile: undefined })).toBeNull();
});

test('opens exact Live and scheduled Live sessions using the authorized notification profile', () => {
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const viewerProfile = { id: '22222222-2222-4222-8222-222222222222', type: 'business' };
  expect(routeForNotification({ kind: 'live', type: 'status_update', sessionId, viewerProfile })).toEqual({
    screen: 'LiveRoom', params: { sessionId, viewer: viewerProfile },
  });
  expect(routeForNotification({ kind: 'live_scheduled', type: 'status_update', scheduleId: sessionId, viewerProfile })).toEqual({
    screen: 'LiveSchedule', params: { scheduleId: sessionId, viewer: viewerProfile },
  });
  expect(routeForNotification({ kind: 'live', sessionId: '../../other' })).toBeNull();
});
