import 'dotenv/config';
import { usernameSetupGate } from './middleware/usernameSetupGate.js';
import { personalPlayEdition } from './lib/personal-play-edition.js';
import { serve } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { authRoutes } from './routes/auth.js';
import { adminRoutes, catalogRoutes } from './routes/admin.js';
import {
  mediaAdminRoutes,
  mediaPublicRoutes,
  stubDomainRoutes,
} from './routes/media.js';
import {
  reelsAdminRoutes,
  reelsPublicRoutes,
  streamWebhookRoutes,
} from './routes/reels.js';
import {
  providerAdminRoutes,
  providerMobileRoutes,
  marketplaceRoutes,
} from './routes/provider.js';
import { shopAdminRoutes, shopMobileRoutes } from './routes/shop.js';
import { shopQuoteAdminRoutes, shopQuoteRoutes } from './routes/shop-quotes.js';
import { adminShopDirectoryRoutes } from './routes/shop-directory.js';
import { directoryManagementRoutes } from './routes/directory-management.js';
import { shopDiscoveryRoutes } from './routes/shop-discovery.js';
import { shopOfferAdminRoutes, shopOfferRoutes } from './routes/shop-offers.js';
import { influencerAdminRoutes, influencerMobileRoutes, influencerPublicRoutes } from './routes/influencers.js';
import { startInfluencerCampaignJob } from './influencers/InfluencerService.js';
import {
  influencerCommerceAdminRoutes,
  influencerCommerceEventRoutes,
  influencerCommerceMobileRoutes,
} from './routes/influencer-commerce.js';
import { startInfluencerPayoutJob } from './influencer/commerce-payouts.js';
import { assertPayoutProviderConfiguration } from './influencer/payout-provider.js';
import { tripsAdminRoutes, tripsMobileRoutes } from './routes/trips.js';
import { bookingAdminRoutes, bookingMobileRoutes } from './routes/bookings.js';
import { startBookingReminderJob } from './booking/BookingService.js';
import { paymentAdminRoutes, paymentMobileRoutes, razorpayWebhookRoutes } from './routes/payments.js';
import { startPaymentWorker } from './payments/paymentWorker.js';
import { startAnalyticsWorker } from './analytics/analyticsOutbox.js';
import { referralAdminRoutes, referralRoutes } from './routes/referrals.js';
import { startReferralJob } from './referrals/ReferralService.js';
import { assistantRoutes } from './routes/assistant.js';
import { monitorMedia } from './discovery/mediaMetrics.js';
import { publicServiceDirectoryRoutes,adminServiceDirectoryRoutes } from './routes/service-directory.js';
import { adminDoctorRoutes } from './routes/admin-doctors.js';
import { discoveryAdminRoutes } from './routes/provider-discovery.js';
import { localDirectoryRoutes } from './routes/local-directory.js';
import { startDoctorImportWorker } from './discovery/doctorImport.js';
import { interestRoutes } from './routes/interests.js';
import { contentMobileRoutes, contentPublicRoutes } from './routes/content.js';
import { liveMobileRoutes, liveWebhookRoutes } from './routes/live.js';
import { liveAdminRoutes } from './routes/admin-live.js';
import { startLiveMaintenanceJob } from './live/liveService.js';
import { profileBlockRoutes } from './routes/blocks.js';
import { profilesRoutes } from './routes/profiles.js';
import { profileFollowRoutes } from './routes/profile-follows.js';
import { contentSafetyRoutes } from './routes/contentSafety.js';
import { moderationAdminRoutes } from './routes/moderation.js';
import { adminDashboardRoutes } from './routes/admin-dashboard.js';
import {
  notificationsMobileRoutes,
  devicesMobileRoutes,
  notificationsAdminRoutes,
} from './routes/notifications.js';
import { socialStudioRoutes } from './routes/social-studio.js';
import { studioBrowserAgentRoutes } from './routes/studio-browser-agent.js';
import { socialInboxRoutes } from './routes/social-inbox.js';
import { createMetaWebhookRoutes } from './social-studio/inbox/meta-webhook.js';
import { enqueueMetaEvents } from './social-studio/inbox/store.js';
import { startSocialInboxWorkers } from './social-studio/inbox/worker.js';
import { identityRoutes } from './social-studio/replies/identity-routes.js';
import { startSocialReplyWorker } from './social-studio/replies/worker.js';
import { startOAuthCleanup } from './social-studio/oauth/accounts.js';
import {startPublishingWorker} from './social-studio/publishing/worker.js';
import { startBrowserYouTubeProcessing } from './social-studio/browser/youtube-processing.js';
import { startStudioCleanup } from './social-studio/assets.js';
import { startStudioSuggestionCleanup } from './social-studio/suggestions/generate.js';
import { messagesRoutes } from './routes/messages.js';
import { groupChatRoutes } from './routes/group-chat.js';
import { chatLocationRoutes } from './routes/chat-location.js';
import { startChatLocationCleanupJob } from './messages/ChatLocationService.js';
import { startChatUploadCleanupJob } from './messages/chatAttachments.js';
import { chatSharingRoutes } from './routes/chat-sharing.js';
import { chatPollRoutes } from './routes/chat-polls.js';
import { startGroupMessagePushJob } from './notifications/groupMessagePush.js';
import { startLivePushJob } from './live/livePush.js';
import { startLiveRecordingJob } from './live/liveRecordings.js';
import { liveProgrammingRoutes } from './routes/live-programming.js';
import { streamChatNotificationRoutes } from './routes/stream-chat-notifications.js';
import { communitiesMobileRoutes, communitiesAdminRoutes } from './routes/communities.js';
import { exploreMobileRoutes, exploreAdminRoutes } from './routes/explore.js';
import { challengeMobileRoutes, challengeAdminRoutes } from './routes/challenges.js';
import { coursesMobileRoutes, coursesAdminRoutes } from './routes/courses.js';
import { eventRegistrationRoutes } from './routes/event-registration.js';
import { complaintsMobileRoutes } from './routes/complaints.js';
import { businessProfileRoutes } from './routes/business-profiles.js';
import { businessEarningAdminRoutes, businessOwnerInvitationRoutes, businessReviewAdminRoutes, influencerBusinessRoutes } from './routes/business-referrals.js';
import { fitnessMobileRoutes } from './routes/fitness.js';
import { fitnessExpertRoutes } from './routes/fitness-experts.js';
import { fitnessMediaRoutes } from './routes/fitness-media.js';
import { fitnessService } from './fitness/FitnessService.js';
import { fitnessMediaService, startFitnessMediaCleanupJob } from './fitness/FitnessMediaService.js';
import { assertFitnessPrivacyConfigured } from './fitness/privacy.js';
import { startFitnessReminderJob } from './fitness/FitnessReminderService.js';
import { startAssistantLifecycleJob } from './assistant/PrivacyService.js';
import { redisHealthCheck } from './lib/redis.js';
import {
  loadAiProviderConfig,
  logAiProviderStartup,
} from './config/ai-provider.config.js';
import { assertProductionOtpConfiguration } from './lib/otp/index.js';
import { httpError } from './lib/httpError.js';
import { mediaService } from './media/MediaService.js';
import { requireAdminSession, requireAuth } from './middleware/auth.js';
import { subscribeBookingEvents } from './realtime/bookingEvents.js';

const isProduction = process.env.NODE_ENV === 'production';

function assertProductionConfiguration() {
  if (!isProduction) return;

  const required = ['DATABASE_URL', 'JWT_SECRET', 'ADMIN_ORIGIN', 'API_PUBLIC_URL'];
  const missing = required.filter(name => !process.env[name]?.trim());
  if (missing.length) {
    throw new Error(
      `Missing required production configuration: ${missing.join(', ')}`,
    );
  }

  if ((process.env.JWT_SECRET?.trim().length ?? 0) < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }
}

function corsOrigins() {
  const adminOrigin = process.env.ADMIN_ORIGIN ?? 'http://localhost:3000';
  const configured = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
  const productionDefaults = [
    adminOrigin,
    'https://knock.org.in',
    'https://www.knock.org.in',
  ];
  const developmentDefaults = [
    adminOrigin,
    'http://localhost:3001',
    'http://127.0.0.1:3000',
    'http://localhost:5500',
  ];
  return [
    ...new Set([
      ...(isProduction ? productionDefaults : developmentDefaults),
      ...configured,
    ]),
  ];
}

assertProductionConfiguration();
assertProductionOtpConfiguration();
assertPayoutProviderConfiguration();
assertFitnessPrivacyConfigured();
fitnessService.setMediaPurger((userId, tx) => fitnessMediaService.purge(userId, tx));

const aiConfig = loadAiProviderConfig();
logAiProviderStartup(aiConfig);

const app = new Hono();
const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });

app.use(
  '*',
  cors({
    origin: corsOrigins(),
    allowHeaders: ['X-Knock-Edition', 'Content-Type', 'Authorization', 'Idempotency-Key', 'X-Anticlock-Context-Type', 'X-Anticlock-Context-ID'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  }),
);

app.use('*', monitorMedia);
app.use('/v1/*', personalPlayEdition);
// Apply before HTTP and WebSocket routes, including deep-link targets.
app.use('*', usernameSetupGate);

app.get('/health', async c =>
  c.json({
    ok: true,
    service: 'anticlock-api',
    version: '0.1.0',
    redis: await redisHealthCheck(),
  }),
);

app.get(
  '/v1/bookings/stream',
  requireAuth,
  upgradeWebSocket(c => {
    const auth = c.get('auth');
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    return {
      onOpen(_event, ws) {
        if (auth.kind !== 'mobile') {
          ws.close(1008, 'Mobile session required');
          return;
        }
        ws.send(JSON.stringify({ type: 'ready', at: new Date().toISOString() }));
        unsubscribe = subscribeBookingEvents(event => {
          if (event.userIds.includes(auth.sub)) ws.send(JSON.stringify(event));
        });
        heartbeat = setInterval(() => {
          ws.send(JSON.stringify({ type: 'ping', at: new Date().toISOString() }));
        }, 25_000);
      },
      onClose() {
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
        unsubscribe?.();
        unsubscribe = null;
      },
      onError() {
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
        unsubscribe?.();
        unsubscribe = null;
      },
    };
  }),
);

app.route('/auth', authRoutes);
app.route('/v1/catalog', catalogRoutes);
app.route('/v1/media', mediaPublicRoutes);
app.route('/v1/reels', reelsPublicRoutes);
app.route('/v1/provider', providerMobileRoutes);
app.route('/v1/provider/business-invitations', businessOwnerInvitationRoutes);
app.route('/v1/marketplace', marketplaceRoutes);
app.route('/v1/local-directory', localDirectoryRoutes);
app.route('/v1/shop/quotes', shopQuoteRoutes);
app.route('/v1/shop/offers', shopOfferRoutes);
app.route('/v1/shop', shopDiscoveryRoutes);
app.route('/v1/shop', shopMobileRoutes);
app.route('/v1/influencers', influencerPublicRoutes);
app.route('/v1/influencers', influencerMobileRoutes);
app.route('/v1/influencers', influencerCommerceMobileRoutes);
app.route('/v1/influencers', influencerBusinessRoutes);
app.route('/v1/trips', tripsMobileRoutes);
app.route('/v1/bookings', bookingMobileRoutes);
app.route('/v1/payments', paymentMobileRoutes);
app.route('/v1/referrals', referralRoutes);
app.route('/v1/assistant', assistantRoutes);
app.route('/v1/interests', interestRoutes);
app.route('/v1/content', contentMobileRoutes);
app.route('/v1/content', contentPublicRoutes);
app.route('/v1/content', contentSafetyRoutes);
app.route('/v1/live', liveMobileRoutes);
app.route('/v1/blocks', profileBlockRoutes);
app.route('/v1/profile-follows', profileFollowRoutes);
app.route('/v1/profiles', profilesRoutes);
app.route('/v1/notifications', notificationsMobileRoutes);
app.route('/v1/devices', devicesMobileRoutes);
app.route('/v1/social-studio', socialStudioRoutes);
app.route('/v1/studio-browser-agent', studioBrowserAgentRoutes);
app.route('/v1/social-inbox', socialInboxRoutes);
app.route('/v1/social-contact', identityRoutes);
app.route('/v1/messages', messagesRoutes);
app.route('/v1/messages/groups', groupChatRoutes);
app.route('/v1/messages/sharing', chatSharingRoutes);
app.route('/v1/messages/polls', chatPollRoutes);
app.route('/v1/live-programming', liveProgrammingRoutes);
app.route('/v1/messages/locations', chatLocationRoutes);
app.route('/v1/communities', communitiesMobileRoutes);
app.route('/v1/explore', exploreMobileRoutes);
app.route('/v1/challenges', challengeMobileRoutes);
app.route('/v1/event-registration', eventRegistrationRoutes);
app.route('/v1/complaints', complaintsMobileRoutes);
app.route('/v1/business-profiles', businessProfileRoutes);
app.route('/v1/fitness', fitnessMediaRoutes);
app.route('/v1/fitness', fitnessExpertRoutes);
app.route('/v1/fitness', fitnessMobileRoutes);
app.route('/v1/courses', coursesMobileRoutes);
app.route('/admin/directory-management', directoryManagementRoutes);
app.use('/admin/*', requireAuth, requireAdminSession);
app.route('/admin', adminRoutes);
app.route('/admin/dashboard', adminDashboardRoutes);
app.route('/admin/courses', coursesAdminRoutes);
app.route('/admin/provider', providerAdminRoutes);
app.route('/admin/provider-discovery', discoveryAdminRoutes);
app.route('/admin/doctors', adminDoctorRoutes);
app.route('/v1/service-directory', publicServiceDirectoryRoutes);
app.route('/admin/service-directory', adminServiceDirectoryRoutes);
app.route('/admin/shop/directory', adminShopDirectoryRoutes);
app.route('/admin/business-review', businessReviewAdminRoutes);
app.route('/admin/business-referral-earnings', businessEarningAdminRoutes);
app.route('/admin/shop', shopAdminRoutes);
app.route('/admin/shop/offers', shopOfferAdminRoutes);
app.route('/admin/shop/quotes', shopQuoteAdminRoutes);
app.route('/admin/influencers', influencerAdminRoutes);
app.route('/admin/influencers', influencerCommerceAdminRoutes);
app.route('/admin/trips', tripsAdminRoutes);
app.route('/admin/bookings', bookingAdminRoutes);
app.route('/admin/payments', paymentAdminRoutes);
app.route('/admin/referrals', referralAdminRoutes);
app.route('/admin/media', mediaAdminRoutes);
app.route('/admin/stubs', stubDomainRoutes);
app.route('/admin/reels', reelsAdminRoutes);
app.route('/admin/moderation', moderationAdminRoutes);
app.route('/admin/live', liveAdminRoutes);
app.route('/admin/notifications', notificationsAdminRoutes);
app.route('/admin/communities', communitiesAdminRoutes);
app.route('/admin/explore', exploreAdminRoutes);
app.route('/admin/challenges', challengeAdminRoutes);
app.route('/webhooks/cloudflare/stream', streamWebhookRoutes);
app.route('/webhooks/stream/chat', streamChatNotificationRoutes);
app.route('/webhooks/studio/meta', createMetaWebhookRoutes(enqueueMetaEvents));
app.route('/webhooks/stream/video', liveWebhookRoutes);
app.route('/webhooks/shop', influencerCommerceEventRoutes);
app.route('/webhooks/razorpay', razorpayWebhookRoutes);

app.onError((err, c) => {
  const { status, body } = httpError(err, 'unhandled');
  return c.json(body, status);
});

const port = Number(process.env.API_PORT ?? 4000);
const hostname = process.env.API_HOST ?? '0.0.0.0';
const server = serve({ fetch: app.fetch, port, hostname }, info => {
  console.log(`Knock API listening on http://${hostname}:${info.port}`);
  startAssistantLifecycleJob();
  startBookingReminderJob();
  startPaymentWorker();
  startAnalyticsWorker();
  startReferralJob();
  startFitnessReminderJob();
  startFitnessMediaCleanupJob();
  startInfluencerCampaignJob();
  startInfluencerPayoutJob();
  startGroupMessagePushJob();
  startLivePushJob();
  startLiveRecordingJob();
  startStudioCleanup();
  startStudioSuggestionCleanup();
  startOAuthCleanup();
  startPublishingWorker();
  startBrowserYouTubeProcessing();
  startSocialInboxWorkers();
  startSocialReplyWorker();
  startChatUploadCleanupJob();
  startChatLocationCleanupJob();
  startLiveMaintenanceJob();
  startDoctorImportWorker();
  void mediaService.ensureStorageReady();
});
injectWebSocket(server);

export default app;
