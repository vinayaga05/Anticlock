import type { DirectoryListing } from '@/shared/api/localDirectory';
import type { JobListing } from '@/features/jobs/jobsApi';
import type { ReelItem } from '@/shared/types';
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { ChatRichPayload, FollowSuggestionsSurface, GroupProfile } from '@anticlock/contracts';

export type FlashOrigin = import('@/shared/analytics/events').EventParams<'content_engagement'>['surface'];

type GroupViewer = Pick<GroupProfile, 'id' | 'type'>;
export type KnockShareDraft = {
  sharePayload?: ChatRichPayload;
  shareCaption?: string;
};

export type StoryTrayAnchor = { x: number; y: number; width: number; height: number };

export type MainTabParamList = {
  ClipUpload: undefined;
  Flash: undefined;
  PlayFeed:
    | {
        reelId?: string;
        q?: string;
        /** When launched from a profile, play only that profile's Clips. */
        profileType?: 'personal' | 'business';
        profileId?: string;
      }
    | undefined;
  Needs: undefined;
  Community: { exploreFilter?: 'news'; newsSubmissionStatus?: 'published' | 'pending_review'; submissionId?: string } | undefined;
  Knock: undefined;
  Shop: { q?: string; categoryId?: string } | undefined;
  Settings: NavigatorScreenParams<SettingsStackParamList> | undefined;
};

export type RootStackParamList = SharedSettingsRoutes & {
  Login: undefined;
  NameOnboarding: undefined;
  UsernameOnboarding: undefined;
  InterestOnboarding: undefined;
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  Search: undefined;
  LocalDirectory: undefined;
  DirectoryServiceProfile: { id: string };
  DirectoryDoctorProfile: { listing: DirectoryListing; distanceKm?: number };
  FollowSuggestions: { surface: FollowSuggestionsSurface; anchor?: { id: string; type: 'personal' | 'business' } };
  BusinessBooking: { providerId: string; categoryId?: string; discoverySurface?: 'needs' | 'search' | 'profile' };
  BusinessManage: { providerId: string; section?: 'profile' | 'services' | 'analytics' };
  ShopManage: { providerId: string };
  ShopMerchantQuotes: { providerId: string };
  ShopQuoteRequest: { area?: string; search?: string; categoryId?: string; providerId?: string };
  ShopQuotes: undefined;
  ShopQuoteDetail: { enquiryId: string; providerId?: string };
  ShopOfferDetail: { offerId: string };
  Doctors: undefined;
  DoctorProfile: { doctorId: string };
  DiagnosticsHub: undefined;
  LabList: { testId?: string };
  LabDetail: { labId: string; testId?: string };
  PhysioHub: undefined;
  FitnessFeed: { treeId: 'fitness' } | undefined;
  ClassDetail: { classId: string };
  Schedule: {
    kind: 'doctor' | 'lab' | 'fitness' | 'appointment' | 'class';
    id: string;
    title: string;
    fee: number;
    /** Approved marketplace business: creates a real booking via the API. */
    providerId?: string;
    categoryId?: string;
  };
  BookingConfirm: {
    kind: 'doctor' | 'lab' | 'fitness' | 'appointment' | 'class';
    title: string;
    subtitle: string;
    when: string;
    place: string;
    fee: number;
    patientName?: string;
  };
  Communities: undefined;
  Inbox: KnockShareDraft | undefined;
  SocialInbox: { businessId?: string } | undefined;
  SocialInboxThread: { businessId: string; threadId: string };
  NewGroup: ({ recentProfiles?: GroupProfile[]; selectedProfile?: GroupProfile; viewerProfile?: GroupViewer } & KnockShareDraft) | undefined;
  GroupRequests: { viewerProfile?: GroupViewer } | undefined;
  GroupThread: { conversationId: string; viewerProfile?: GroupViewer } & KnockShareDraft;
  GroupDetails: { conversationId: string; viewerProfile?: GroupViewer };
  ChatSharedMedia: { type: 'direct' | 'group'; conversationId: string; viewerProfile: GroupViewer; photosOnly?: boolean };
  Call: {
    mode: 'audio' | 'video';
    name: string;
    avatarUrl?: string | null;
    targetProfile?: { id: string; type: 'personal' | 'business' };
    viewerProfile?: { id: string; type: 'personal' | 'business' };
    callId?: string;
    callType?: 'default';
    incoming?: boolean;
    bookingId?: string;
  };
  Thread: KnockShareDraft & {
    conversationId: string;
    channelId?: string;
    channelType?: string;
    profile?: {
      id: string;
      type: 'personal' | 'business';
      displayName: string;
      avatarUrl: string | null;
      verified: boolean;
    };
  };
  ServiceTree: { treeId: string; q?: string };
  ServiceCategory: {
    treeId: string;
    categoryId: string;
    q?: string;
    areaLabel?: string;
    sort?: string;
    showRecruitmentDirectory?: boolean;
  };
  JobsExplorer: undefined;
  JobDetails: { job: JobListing };
  JobApplications: undefined;
  UniversalDetail: {
    entityType: 'provider' | 'event' | 'course' | 'product';
    entityId: string;
    categoryId: string;
  };
  ServiceRequest: { categoryId: string; providerId?: string };
  CourseDetail: { courseId: string };
  EventDetail: { eventId: string };
  ProductDetail: { productId: string; promotionId?: string; shopArea?: string };
  ShopStorefront: { providerId: string; source?: 'search' };
  ShopSaved: undefined;
  InfluencerPublic: { username: string };
  InfluencerPromotion: {
    promotionId: string;
    referralToken?: string;
    source?: 'shared_link' | 'shop_button';
    browseVideo?: boolean;
    visitId?: string;
  };
  InfluencerSeller: { businessId: string };
  InfluencerOffer: { offerId: string };
  InfluencerCollaboration: { collaborationId: string; businessId?: string };
  InfluencerPromotionMetrics: { promotionId: string };
  Checkout: { quote: { recipientId: string; productId: string; pricePaise: number; name: string } } | undefined;
  PaymentCheckout: { checkoutId: string; reviewedPaise?: number; cartSnapshot?: string; autoOpen?: boolean };
  FlashComposer: { publisherProfileId?: string; publisherProfileType?: 'personal' | 'business'; initialMedia?: 'photo' | 'video' } | undefined;
  FlashProfileSearch: undefined;
  LiveSetup: { scheduleId?: string; scheduleViewer?: GroupViewer } | undefined;
  LiveRoom: { sessionId: string; viewer?: GroupViewer; setup?: { start: boolean; position: 'front' | 'back'; muted: boolean } };
  LiveSchedule: { scheduleId?: string; viewer?: GroupViewer } | undefined;
  ClipComposer: { publisherProfileId?: string; publisherProfileType?: 'personal' | 'business' } | undefined;
  ProfileClips: { profileType: 'personal' | 'business'; profileId: string; reelId?: string };
  ProviderVideos: {
    videos: { id: string; name: string; url: string; poster?: string }[];
    initialIndex: number;
  };
  ProviderClips: {
    providerId: string;
    serviceCategoryId: string;
    providerName: string;
    reelId?: string;
    /** True when the provider has no own Clips and the user chose peers. */
    exploreSimilar?: boolean;
    /** Lets the viewer show an explicit provider-empty step before peer Clips. */
    providerHasClips?: boolean;
  };
  FlashComments: { postId: string };
  FlashVideos: { reels: ReelItem[]; initialIndex: number; viewer?: GroupViewer; handoffId?: string };
  SearchVideos: {
    postId: string;
    format: 'clip' | 'flash';
    term: string;
    viewer: GroupViewer;
    excludedPostIds?: string[];
  };
  SharedClip: { clipId: string; viewer?: GroupViewer; backLabel?: string };
  SharedFlashPost: { postId: string; viewer?: GroupViewer; flashOrigin?: FlashOrigin };
  StoryViewer: { authorId: string; trayAnchor?: StoryTrayAnchor };
  StoryCreator: { publisherProfileId?: string; publisherProfileType?: 'personal' | 'business' } | undefined;
  ExploreCreate: undefined;
  CreateNews: undefined;
  CreateComplaint: undefined;
  CreateExploreEvent: { challengeId?: string; itemId?: string; publisherProfileId?: string; publisherProfileType?: 'personal' | 'business' } | undefined;
  CreateExploreProduct:
    | {
        itemId?: string;
        shopProviderId?: string;
        /** Preserve the business shown at the Add Product entry point. */
        publisherProfileId?: string;
        publisherProfileType?: 'personal' | 'business';
      }
    | undefined;
  ExploreSubmissionDetail: { itemId: string; kind: 'event' | 'product' };
  TeamDetail: { teamId: string };
  TeamRoster: { teamId: string };
  TeamPlayerForm: { teamId: string; playerId?: string };
  CreateTeam: undefined;
  TeamJoinRequests: { teamId: string };
  ChallengeDetail: { challengeId: string };
  ChallengeParticipate: { challengeId: string };
  ProviderApplicationIntro: undefined;
  ProviderDashboard: { providerId?: string } | undefined;
};

export type InfluencerTabParamList = {
  Businesses: undefined;
  Earnings: undefined;
  InfluencerSettings: undefined;
};

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}

type SharedSettingsRoutes = {
  InterestPreferences: undefined;
  Profile:
    | {
        userId?: string;
        /** Publisher profile (API): content published AS this profile. */
        profileType?: 'personal' | 'business';
        profileId?: string;
        flashOrigin?: FlashOrigin;
      }
    | undefined;
  ProfileConnections: { profileId: string; profileType: 'personal' | 'business'; direction: 'followers' | 'following'; displayName?: string };
  BusinessProfile: { providerId: string; categoryId?: string; discoverySurface?: 'needs' | 'search'; flashOrigin?: FlashOrigin };
  EditProfile: undefined;
  FitnessHome: undefined;
  FitnessAssessment: undefined;
  FitnessPlan: { planId?: string; version?: number } | undefined;
  FitnessWorkout: { workoutId?: string; planId?: string; day?: number; date?: string } | undefined;
  FitnessMeals: { date?: string; logId?: string } | undefined;
  FitnessLog: { kind: 'water' | 'weight' | 'sleep' | 'steps' | 'habit'; date?: string; logId?: string };
  FitnessProgress: { from?: string; to?: string } | undefined;
  FitnessPrivacy: undefined;
  FitnessHistory: undefined;
  FitnessExperts: { kind?: 'trainer' | 'nutritionist' } | undefined;
  FitnessWorkspace: { clientId?: string; providerId?: string; resourceId?: string } | undefined;
  FitnessSharing: { providerId?: string; providerName?: string; resourceType?: 'profile' | 'workout' | 'meal' | 'progress' | 'media'; resourceId?: string } | undefined;
  MyBookings: undefined;
  BookingDetail: { bookingId: string };
  Notifications: undefined;
  InfluencerBusinessList: undefined;
  InfluencerWorkspace: { initialTab?: 'Businesses' | 'Earnings' | 'Settings' } | undefined;
  InfluencerCommerce: { section: 'profile' | 'campaigns' | 'earnings' };
  BusinessInvitations: undefined;
  MyLearning: undefined;
  MyTrips: undefined;
  MyServiceRequests: undefined;
  MyOrders: { focusOrderId?: string } | undefined;
  ComingSoon: { title: string };
  SavedHub: undefined;
  ProviderApplicationStart: { applicationId?: string; source?: 'influencer'; businessType?: import('@anticlock/contracts').BusinessType; resumeExisting?: boolean } | undefined;
  BusinessPlans: { applicationId: string; businessName: string };
  ShopApplicationDraft: { applicationId: string };
  ProviderApplicationServices: { applicationId: string };
  ProviderApplicationForm: { applicationId: string; focusField?: string };
  ProviderApplicationReview: { applicationId: string };
  ProviderApplicationStatus: { applicationId: string };
  ProviderBusinesses: undefined;
};

export type SettingsStackParamList = SharedSettingsRoutes & {
  AccountSettings: undefined;
  ReferEarn: { openInvite?: boolean } | undefined;
  MyRewards: undefined;
};
