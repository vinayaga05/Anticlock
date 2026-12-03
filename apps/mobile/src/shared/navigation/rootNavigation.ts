import { healthFeaturesEnabled } from '@/shared/config/releaseFeatures';
import { createNavigationContainerRef } from '@react-navigation/native';
import { Alert } from 'react-native';

/** Navigation ref for code that runs outside screens (push taps). */
export const rootNavigationRef = createNavigationContainerRef<any>();

export type NotificationRoute = {
  screen: string;
  params?: Record<string, unknown>;
};

/**
 * Maps a notification `data` payload (in-app record or FCM data, where every
 * value is a string) to a screen. Unknown payloads return null.
 */
export function routeForNotification(
  data: Record<string, unknown> | null | undefined,
): NotificationRoute | null {
  if (!data) return null;
  if (data.kind === 'knock_rewards') return { screen: 'Main', params: { screen: 'Settings', params: { screen: 'MyRewards', initial: false } } };
  if (data.type === 'new_message' && data.kind === 'group_unavailable') {
    return { screen: 'Inbox' };
  }
  if (data.type === 'new_message' && data.kind === 'group_message') {
    const profile = data.viewerProfile as { id?: unknown; type?: unknown } | undefined;
    if (fitnessUuid(data.conversationId) && fitnessUuid(profile?.id) && (profile.type === 'personal' || profile.type === 'business')) {
      return { screen: 'GroupThread', params: { conversationId: data.conversationId, viewerProfile: { id: profile.id, type: profile.type } } };
    }
    return null;
  }
  if (data.type === 'new_message' && typeof data.channelId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(data.channelId)) {
    return { screen: 'Thread', params: { conversationId: data.channelId, channelId: data.channelId } };
  }
  if (data.type === 'follow_request' || data.type === 'new_follower' || data.type === 'follow_accepted') {
    const profile = (data.type === 'new_follower' ? data.followerProfile : data.followedProfile) as
      { id?: unknown; type?: unknown } | undefined;
    if (typeof profile?.id === 'string' && (profile.type === 'personal' || profile.type === 'business')) {
      return data.type === 'follow_request'
        ? { screen: 'ProfileConnections', params: { profileId: profile.id, profileType: profile.type, direction: 'followers' } }
        : { screen: 'Profile', params: { profileId: profile.id, profileType: profile.type } };
    }
  }
  if (data.feature === 'influencer') {
    const collaborationId = typeof data.collaborationId === 'string' ? data.collaborationId : undefined;
    const businessId = typeof data.businessId === 'string' ? data.businessId : undefined;
    if (collaborationId && (data.role !== 'seller' || businessId)) {
      return { screen: 'InfluencerCollaboration', params: { collaborationId, ...(businessId ? { businessId } : {}) } };
    }
    return { screen: 'InfluencerWorkspace' };
  }
  if (data.kind === 'fitness') return healthFeaturesEnabled ? routeForFitnessNotification(data) : null;
  const applicationId =
    typeof data.applicationId === 'string' ? data.applicationId : null;
  if (data.kind === 'provider_application' && applicationId) {
    return { screen: 'ProviderApplicationStatus', params: { applicationId } };
  }
  const bookingId = typeof data.bookingId === 'string' ? data.bookingId : null;
  const providerId = typeof data.providerId === 'string' ? data.providerId : null;
  if (data.kind === 'booking' && bookingId) {
    if (data.screen === 'ProviderDashboard' && providerId) {
      return { screen: 'ProviderDashboard', params: { providerId } };
    }
    return data.screen === 'MyBookings'
      ? { screen: 'MyBookings' }
      : { screen: 'BookingDetail', params: { bookingId } };
  }
  const entityId = typeof data.entityId === 'string' ? data.entityId : null;
  if (entityId && data.entityType === 'provider') {
    return { screen: 'BusinessProfile', params: { providerId: entityId } };
  }
  if (data.kind === 'business' && providerId) {
    return { screen: 'BusinessProfile', params: { providerId } };
  }
  if (entityId && (data.entityType === 'event' || data.entityType === 'product')) {
    return {
      screen: 'ExploreSubmissionDetail',
      params: { itemId: entityId, kind: data.entityType },
    };
  }
  return null;
}

const fitnessUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const fitnessDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(new Date(`${value}T12:00:00Z`).getTime()) && new Date(`${value}T12:00:00Z`).toISOString().slice(0,10) === value;
function routeForFitnessNotification(data: Record<string, unknown>): NotificationRoute | null {
  const screen = data.screen;
  if (screen === 'FitnessHome') return { screen };
  if (screen === 'FitnessPlan' && fitnessUuid(data.planId)) {
    const version = Number(data.version);
    return { screen, params: { planId: data.planId, ...(Number.isSafeInteger(version) && version > 0 ? { version } : {}) } };
  }
  if (screen === 'FitnessWorkspace' && fitnessUuid(data.clientId) && fitnessUuid(data.providerId)) return { screen, params: { clientId: data.clientId, providerId: data.providerId, ...(fitnessUuid(data.resourceId) ? { resourceId: data.resourceId } : {}) } };
  if (screen === 'FitnessWorkout') {
    if (fitnessUuid(data.workoutId)) return { screen, params: { workoutId: data.workoutId } };
    const day = Number(data.day);
    if (fitnessUuid(data.planId) && Number.isInteger(day) && day >= 0 && day <= 6 && fitnessDate(data.date)) return { screen, params: { planId: data.planId, day, date: data.date } };
  }
  if (screen === 'FitnessMeals' && fitnessDate(data.date)) return { screen, params: { date: data.date, ...(fitnessUuid(data.logId) ? { logId: data.logId } : {}) } };
  if (screen === 'FitnessLog' && ['water','weight','sleep','steps','habit'].includes(String(data.logKind)) && fitnessDate(data.date)) return { screen, params: { kind: data.logKind, date: data.date, ...(fitnessUuid(data.logId) ? { logId: data.logId } : {}) } };
  if (screen === 'FitnessProgress' && fitnessDate(data.from) && fitnessDate(data.to)) return { screen, params: { from: data.from, to: data.to } };
  if (screen === 'BookingDetail' && fitnessUuid(data.bookingId)) return { screen, params: { bookingId: data.bookingId } };
  return null;
}

export function navigateFromNotification(
  data: Record<string, unknown> | null | undefined,
  openNotifications = false,
) {
  const route = routeForNotification(data) ?? (openNotifications
    ? { screen: 'Notifications' }
    : null);
  if (!route || !rootNavigationRef.isReady()) return false;
  rootNavigationRef.navigate(route.screen, route.params);
  if (data?.type === 'new_message' && data.kind === 'group_unavailable') Alert.alert('This group is no longer available');
  return true;
}
