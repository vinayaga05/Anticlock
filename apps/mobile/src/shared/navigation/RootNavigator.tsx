import { useNotificationSetup } from '@/shared/hooks/useNotificationSetup';
import { GroupMessageBanner } from '@/features/messages/components/GroupMessageBanner';
import { needsUsernameSetup } from '@/shared/services/auth/types';
import { UsernameOnboardingScreen } from '@/features/auth/screens/UsernameOnboardingScreen';
import { useQueryClient } from '@tanstack/react-query';
import { ReleaseRouteGuard } from './ReleaseRouteGuard';
import React, { useEffect } from 'react';
import {
  NavigationContainer,
  getFocusedRouteNameFromRoute,
  DarkTheme,
  DefaultTheme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AssistantBottomSheetHost } from '@/features/assistant/components/AssistantBottomSheet';
import { FloatingAssistantButton } from '@/features/assistant/components/FloatingAssistantButton';
import { PinchZoomOverlayProvider } from '@/shared/components/PinchZoomOverlay';
import { videoViewerScreenOptions } from './videoViewerNavigation';
import { useGenieSearch } from '@/features/assistant/search/searchState';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { linking } from '@/shared/navigation/linking';
import { rootNavigationRef } from '@/shared/navigation/rootNavigation';
import { 
  openPendingDeepLink,
  capturePendingDeepLink,
  usePendingDeepLink 
} from '@/shared/navigation/usePendingDeepLink';
import { useAssistantStore } from '@/features/assistant/store/assistantStore';
import { MainNavigator } from '@/shared/navigation/MainNavigator';
import { RootStackParamList } from '@/shared/navigation/types';
import { useTheme } from '@/shared/hooks/useTheme';
import { useAuth } from '@/shared/context/AuthProvider';
import {
  AuthLoadingScreen,
  LoginScreen,
} from '@/features/auth/screens/LoginScreen';
import { NameOnboardingScreen } from '@/features/auth/screens/NameOnboardingScreen';
import { needsDisplayName } from '@/features/auth/utils/needsDisplayName';
import { isApiEnabled } from '@/shared/api/config';
import { useMyInterestsQuery } from '@/features/interests/hooks/useInterestPreferences';
import { InterestSelectionScreen } from '@/features/interests/screens/InterestSelectionScreen';
import { SearchScreen } from '@/features/booking/screens/SearchScreen';
import { DirectoryServiceProfileScreen } from '@/features/needs/screens/DirectoryServiceProfileScreen';
import { DirectoryDoctorProfileScreen } from '@/features/needs/screens/DirectoryDoctorProfileScreen';
import { LocalDirectoryScreen } from '@/features/needs/screens/LocalDirectoryScreen';
import { ProfileConnectionsScreen } from '@/features/profile/screens/ProfileConnectionsScreen';
import { useIncomingReferralLinks } from '@/features/referrals/incomingReferral';
import { referralCodeFromUrl } from '@/features/referrals/referralCode';
import { FollowSuggestionsScreen } from '@/features/profile/screens/FollowSuggestionsScreen';
import { followSuggestionsScreenTitle } from '@/features/profile/components/FollowSuggestionsSection';
import { ProfileRouteScreen, UniversalDetailRouteScreen } from '@/shared/navigation/businessRouteScreens';
import { BusinessProfileScreen } from '@/features/business-profile/screens/BusinessProfileScreen';
import { BusinessBookingScreen } from '@/features/business-profile/screens/BusinessBookingScreen';
import { BusinessManageScreen } from '@/features/business-profile/screens/BusinessManageScreen';
import { ShopManageScreen } from '@/features/shop/local/ShopManage';
import { ShopOfferDetailScreen } from '@/features/shop/local/ShopOffers';
import { ShopMerchantQuotesScreen, ShopQuoteDetailScreen, ShopQuoteRequestScreen, ShopQuotesScreen } from '@/features/shop/local/ShopQuotes';
import { EditProfileScreen } from '@/features/profile/screens/EditProfileScreen';
import { DoctorsScreen } from '@/features/booking/screens/DoctorsScreen';
import { DoctorProfileScreen } from '@/features/booking/screens/DoctorProfileScreen';
import { DiagnosticsHubScreen } from '@/features/booking/screens/DiagnosticsHubScreen';
import { LabListScreen } from '@/features/booking/screens/LabListScreen';
import { LabDetailScreen } from '@/features/booking/screens/LabDetailScreen';
import { PhysioHubScreen } from '@/features/booking/screens/PhysioHubScreen';
import { FitnessHomeRoute, FitnessAssessmentRoute, FitnessPlanRoute, FitnessWorkoutRoute, FitnessMealsRoute, FitnessLogRoute, FitnessProgressRoute, FitnessPrivacyRoute, FitnessHistoryRoute, FitnessExpertsRoute, FitnessWorkspaceRoute, FitnessSharingRoute } from '@/shared/navigation/fitnessRouteScreens';
import { ClassDetailScreen } from '@/features/booking/screens/ClassDetailScreen';
import { ScheduleScreen } from '@/features/booking/screens/ScheduleScreen';
import { BookingConfirmScreen } from '@/features/booking/screens/BookingConfirmScreen';
import { MyBookingsScreen } from '@/features/booking/screens/MyBookingsScreen';
import { BookingDetailScreen } from '@/features/booking/screens/BookingDetailScreen';
import { CommunitiesScreen } from '@/features/community/screens/CommunitiesScreen';
import { CreateNewsScreen } from '@/features/community/screens/CreateNewsScreen';
import { ExploreCreateScreen } from '@/features/community/screens/ExploreCreateScreen';
import { CreateComplaintScreen } from '@/features/community/screens/CreateComplaintScreen';
import {
  CreateExploreEventScreen,
  CreateExploreProductScreen,
} from '@/features/community/screens/ExploreComposeScreen';
import { ExploreSubmissionDetailScreen } from '@/features/community/screens/ExploreSubmissionDetailScreen';
import { ClubDetailScreen } from '@/features/community/screens/ClubDetailScreen';
import { ClubRosterScreen } from '@/features/community/screens/ClubRosterScreen';
import { ClubPlayerFormScreen } from '@/features/community/screens/ClubPlayerFormScreen';
import { CreateClubScreen } from '@/features/community/screens/CreateClubScreen';
import { ClubJoinRequestsScreen } from '@/features/community/screens/ClubJoinRequestsScreen';
import { ChallengeDetailScreen } from '@/features/community/screens/ChallengeDetailScreen';
import { ChallengeParticipateScreen } from '@/features/community/screens/ChallengeParticipateScreen';
import { InboxScreen } from '@/features/messages/screens/InboxScreen';
import { SocialInboxScreen } from '@/features/messages/screens/SocialInboxScreen';
import { SocialInboxThreadScreen } from '@/features/messages/screens/SocialInboxThreadScreen';
import { NotificationsScreen } from '@/features/messages/screens/NotificationsScreen';
import { ThreadScreen } from '@/features/messages/screens/ThreadScreen';
import { NewGroupScreen } from '@/features/messages/screens/NewGroupScreen';
import { GroupRequestsScreen } from '@/features/messages/screens/GroupRequestsScreen';
import { GroupThreadScreen } from '@/features/messages/screens/GroupThreadScreen';
import { GroupDetailsScreen } from '@/features/messages/screens/GroupDetailsScreen';
import { ChatSharedMediaScreen } from '@/features/messages/screens/ChatSharedMediaScreen';
import { CallScreen } from '@/features/calls/screens/CallScreen';
import { ServiceTreeScreen } from '@/features/services/screens/ServiceTreeScreen';
import { ServiceCategoryScreen } from '@/features/services/screens/ServiceCategoryScreen';
import { JobsExplorerRoute } from '@/features/jobs/JobsRoutes';
import { JobDetailsScreen } from '@/features/jobs/screens/JobDetailsScreen';
import { JobApplicationsScreen } from '@/features/jobs/screens/JobApplicationsScreen';
import { ServiceRequestScreen } from '@/features/services/screens/ServiceRequestScreen';
import { CourseDetailScreen } from '@/features/services/screens/CourseDetailScreen';
import { EventDetailScreen } from '@/features/services/screens/EventDetailScreen';
import { ProductDetailScreen } from '@/features/services/screens/ProductDetailScreen';
import { ShopSavedScreen } from '@/features/shop/screens/ShopSavedScreen';
import { ShopStorefrontScreen } from '@/features/shop/screens/ShopStorefrontScreen';
import { CheckoutScreen } from '@/features/services/screens/CheckoutScreen';
import { PaymentCheckoutScreen } from '@/features/payments/PaymentCheckoutScreen';
import { MyLearningScreen } from '@/features/services/screens/MyLearningScreen';
import { MyTripsScreen } from '@/features/services/screens/MyTripsScreen';
import { MyServiceRequestsScreen } from '@/features/services/screens/MyServiceRequestsScreen';
import { MyOrdersScreen } from '@/features/services/screens/MyOrdersScreen';
import { ComingSoonScreen } from '@/features/services/screens/ComingSoonScreen';
import { FlashComposerScreen } from '@/features/flash/screens/FlashComposerScreen';
import { FlashProfileSearchScreen } from '@/features/flash/screens/FlashProfileSearchScreen';
import { ClipComposerScreen } from '@/features/reels/screens/ClipComposerScreen';
import { FlashVideosScreen, ProfileClipsScreen, ProviderClipsScreen, ProviderVideosScreen, SearchVideosScreen } from '@/features/reels/screens/ReelViewerScreens';
import { SharedClipScreen } from '@/features/reels/screens/SharedClipScreen';
import { FlashCommentsScreen } from '@/features/flash/screens/FlashCommentsScreen';
import { SharedFlashPostScreen } from '@/features/flash/screens/SharedFlashPostScreen';
import { StoryViewerScreen } from '@/features/flash/screens/StoryViewerScreen';
import { LiveSetupScreen } from '@/features/live/LiveSetupScreen';
import { LiveScheduleScreen } from '@/features/live/LiveScheduleScreen';
import { LiveRoomScreen } from '@/features/live/LiveRoomScreen';
import { StoryCreatorScreen } from '@/features/flash/screens/StoryCreatorScreen';
import { SavedHubScreen } from '@/features/flash/screens/SavedHubScreen';
import { BusinessPlansScreen } from '@/features/provider-onboarding/screens/BusinessPlansScreen';
import { ProviderApplicationIntroScreen } from '@/features/provider-onboarding/screens/ProviderApplicationIntroScreen';
import { ProviderApplicationStartScreen } from '@/features/provider-onboarding/screens/ProviderApplicationStartScreen';
import { ShopApplicationDraftScreen } from '@/features/provider-onboarding/screens/ShopApplicationDraftScreen';
import { ProviderApplicationServiceSelectScreen } from '@/features/provider-onboarding/screens/ProviderApplicationServiceSelectScreen';
import { ProviderApplicationFormScreen } from '@/features/provider-onboarding/screens/ProviderApplicationFormScreen';
import { ProviderApplicationReviewScreen } from '@/features/provider-onboarding/screens/ProviderApplicationReviewScreen';
import { ProviderApplicationStatusScreen } from '@/features/provider-onboarding/screens/ProviderApplicationStatusScreen';
import { ProviderBusinessesScreen } from '@/features/provider-onboarding/screens/ProviderBusinessesScreen';
import { ProviderDashboardScreen } from '@/features/provider-onboarding/screens/ProviderDashboardScreen';
import { InfluencerBusinessList } from '@/features/influencers/BusinessReferrals';
import { InfluencerCommerceScreen, InfluencerWorkspace } from '@/features/influencers/InfluencerWorkspace';
import { BusinessInvitationsScreen } from '@/features/influencers/BusinessReferrals';
import { PublicInfluencerScreen, PublicPromotionScreen } from '@/features/influencers/PublicInfluencerScreens';
import { InfluencerCollaborationScreen, InfluencerOfferScreen, InfluencerSellerScreen } from '@/features/influencers/CampaignScreens';
import { InfluencerPromotionMetricsScreen } from '@/features/influencers/InfluencerDashboard';
import { setVisibleTelemetryScreen } from '@/shared/analytics';

const Stack = createNativeStackNavigator<RootStackParamList>();

function syncGenieRoute() {
  const route = rootNavigationRef.getCurrentRoute();
  useAssistantStore.getState().setCurrentScreen(route?.name ?? null, route?.key);
  if (route) setVisibleTelemetryScreen(route.name, route.key);
}

export function RootNavigator() {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const { user, loading } = useAuth();
  useIncomingReferralLinks(loading, Boolean(user && user.id !== 'temporary-guest'));
  useEffect(() => {
    useGenieSearch.getState().reset();
    useAssistantStore.getState().clearMessages();
    useAssistantStore.getState().closeAssistant();
  }, [user?.id]);
  const needsUsername = Boolean(user && user.id !== 'temporary-guest' && needsUsernameSetup(user));
  useEffect(() => { if (user?.handle) void queryClient.invalidateQueries(); }, [user?.handle, queryClient]);
  const shouldLoadInterests = Boolean(
    user && !needsUsername && user.id !== 'temporary-guest' && isApiEnabled,
  );
  const { data: interests, isLoading: interestsLoading } =
    useMyInterestsQuery(shouldLoadInterests);

  const needsNameOnboarding = needsDisplayName(user);
  const needsInterestOnboarding = interests?.needsOnboarding === true;
  // Hold links until all onboarding steps are complete.
  const isAuthenticated = Boolean(user && !loading && !needsUsername && !needsNameOnboarding && !needsInterestOnboarding &&
    !(shouldLoadInterests && interestsLoading));
  usePendingDeepLink(isAuthenticated);
  const notificationUserId = !needsUsername && user?.id !== 'temporary-guest' ? user?.id : undefined;
  const foregroundGroupMessage = useNotificationSetup(notificationUserId, isAuthenticated);

  // Store deep links when unauthenticated
  useEffect(() => {
    if (!isAuthenticated) {
      let active = true;
      let receivedWarmLink = false;
      const handleUrl = ({ url }: { url: string }) => {
        if (referralCodeFromUrl(url)) return;
        receivedWarmLink = true;
        capturePendingDeepLink(url);
      };

      // Handle initial URL (cold start)
      Linking.getInitialURL().then(url => {
        if (url && active && !receivedWarmLink && !referralCodeFromUrl(url)) {
          capturePendingDeepLink(url);
        }
      });

      // Handle incoming URLs (warm start)
      const subscription = Linking.addEventListener('url', handleUrl);
      return () => {
        active = false;
        subscription.remove();
      };
    }
  }, [isAuthenticated]);

  // AppShell owns the iOS status bar for service screens.
  const serviceStatusBarStyle = Platform.OS === 'android'
    ? (theme.mode === 'dark' ? 'light' : 'dark')
    : undefined;
  const navigationTheme =
    theme.mode === 'dark'
      ? {
          ...DarkTheme,
          colors: {
            ...DarkTheme.colors,
            background: theme.colors.background,
            card: theme.colors.backgroundElevated,
            text: theme.colors.textPrimary,
            border: theme.colors.border,
            primary: theme.colors.primary,
          },
        }
      : {
          ...DefaultTheme,
          colors: {
            ...DefaultTheme.colors,
            background: theme.colors.background,
            card: theme.colors.backgroundElevated,
            text: theme.colors.textPrimary,
            border: theme.colors.border,
            primary: theme.colors.primary,
          },
        };

  if (loading) {
    return <AuthLoadingScreen />;
  }

  if (user && shouldLoadInterests && interestsLoading) {
    return <AuthLoadingScreen />;
  }

  return (
    <PinchZoomOverlayProvider>
    <NavigationContainer
      ref={rootNavigationRef}
      theme={navigationTheme}
      linking={isAuthenticated ? linking : undefined}
      onReady={() => {
        syncGenieRoute();
        if (isAuthenticated) openPendingDeepLink();
      }}
      onStateChange={syncGenieRoute}
    >
      <Stack.Navigator
        screenLayout={({ route, children }) => <ReleaseRouteGuard route={route}>{children}</ReleaseRouteGuard>}
        screenOptions={{
          headerStyle: { backgroundColor: theme.colors.background },
          headerTintColor: theme.colors.textPrimary,
          headerShadowVisible: false,
          headerTitleStyle: { fontWeight: '600', fontSize: 16 },
          headerBackButtonDisplayMode: 'minimal',
          headerBackTitle: '',
          contentStyle: { backgroundColor: theme.colors.background },
        }}
      >
        {!user ? (
          <Stack.Screen
            name="Login"
            component={LoginScreen}
            options={{ headerShown: false }}
          />
        ) : needsUsername ? (
          <Stack.Screen name="UsernameOnboarding" component={UsernameOnboardingScreen} options={{ headerShown: false, gestureEnabled: false }} />
        ) : needsNameOnboarding ? (
          <Stack.Screen
            name="NameOnboarding"
            component={NameOnboardingScreen}
            options={{ headerShown: false, gestureEnabled: false }}
          />
        ) : needsInterestOnboarding ? (
          <Stack.Screen
            name="InterestOnboarding"
            options={{ headerShown: false, gestureEnabled: false }}
          >
            {() => <InterestSelectionScreen mode="onboarding" />}
          </Stack.Screen>
        ) : (
          <>
            <Stack.Screen
              name="Main"
              component={MainNavigator}
              options={({ route }) => {
                if (Platform.OS !== 'android') return { headerShown: false };
                const tab = getFocusedRouteNameFromRoute(route) ?? 'PlayFeed';
                const lightStatusBar = theme.mode === 'dark' || tab === 'PlayFeed' || tab === 'ClipUpload';
                return { headerShown: false, statusBarStyle: lightStatusBar ? 'light' : 'dark' };
              }}
            />
            <Stack.Screen
              name="Search"
              component={SearchScreen}
              options={{ headerShown: false }}
            />
            <Stack.Screen
              name="LocalDirectory"
              component={LocalDirectoryScreen}
              options={{ title: 'Local directory', statusBarStyle: serviceStatusBarStyle }}
            />
            <Stack.Screen
              name="Profile"
              component={ProfileRouteScreen}
              options={{ headerShown: false }}
            />
            <Stack.Screen
              name="DirectoryDoctorProfile"
              component={DirectoryDoctorProfileScreen}
              options={{ headerShown: false }}
            />
            <Stack.Screen name="DirectoryServiceProfile" component={DirectoryServiceProfileScreen} options={{ headerShown: false }} />
            <Stack.Screen name="BusinessProfile" component={BusinessProfileScreen} options={{ headerShown: false }} />
            <Stack.Screen name="ProfileConnections" component={ProfileConnectionsScreen} options={{ headerShown: false }} />
            <Stack.Screen name="FollowSuggestions" component={FollowSuggestionsScreen} options={({ route }) => ({ title: followSuggestionsScreenTitle(route.params.surface) })} />
            <Stack.Screen name="BusinessBooking" component={BusinessBookingScreen} options={{ headerShown: false }} />
            <Stack.Screen name="BusinessManage" component={BusinessManageScreen} options={{ headerShown: false }} />
            <Stack.Screen name="ShopManage" component={ShopManageScreen} options={{ headerShown: false }} />
            <Stack.Screen name="ShopOfferDetail" component={ShopOfferDetailScreen} options={{ headerShown: false }} />
            <Stack.Screen name="ShopQuoteRequest" component={ShopQuoteRequestScreen} options={{ headerShown: false }} />
            <Stack.Screen name="ShopQuotes" component={ShopQuotesScreen} options={{ headerShown: false }} />
            <Stack.Screen name="ShopQuoteDetail" component={ShopQuoteDetailScreen} options={{ headerShown: false }} />
            <Stack.Screen name="ShopMerchantQuotes" component={ShopMerchantQuotesScreen} options={{ headerShown: false }} />
            <Stack.Screen
              name="EditProfile"
              component={EditProfileScreen}
              options={{ headerShown: false }}
            />
            <Stack.Screen
              name="InterestPreferences"
              options={{ headerShown: false }}
            >
              {() => <InterestSelectionScreen mode="settings" />}
            </Stack.Screen>
            <Stack.Screen
              name="Doctors"
              component={DoctorsScreen}
              options={{ title: 'Doctors' }}
            />
            <Stack.Screen
              name="DoctorProfile"
              component={DoctorProfileScreen}
              options={{ title: 'Doctor' }}
            />
            <Stack.Screen
              name="DiagnosticsHub"
              component={DiagnosticsHubScreen}
              options={{ title: 'Diagnostics' }}
            />
            <Stack.Screen
              name="LabList"
              component={LabListScreen}
              options={{ title: 'Lab Tests' }}
            />
            <Stack.Screen
              name="LabDetail"
              component={LabDetailScreen}
              options={{ title: 'Lab' }}
            />
            <Stack.Screen
              name="PhysioHub"
              component={PhysioHubScreen}
              options={{ title: 'Physiotherapy' }}
            />
            <Stack.Screen
              name="FitnessFeed"
              component={ServiceTreeScreen}
              initialParams={{treeId: 'fitness'}}
              options={{ title: 'Fitness' }}
            />
            <Stack.Screen name="FitnessHome" component={FitnessHomeRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessAssessment" component={FitnessAssessmentRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessPlan" component={FitnessPlanRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessWorkout" component={FitnessWorkoutRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessMeals" component={FitnessMealsRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessLog" component={FitnessLogRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessProgress" component={FitnessProgressRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessPrivacy" component={FitnessPrivacyRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessHistory" component={FitnessHistoryRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessExperts" component={FitnessExpertsRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessWorkspace" component={FitnessWorkspaceRoute} options={{ headerShown: false }} />
            <Stack.Screen name="FitnessSharing" component={FitnessSharingRoute} options={{ headerShown: false }} />
            <Stack.Screen
              name="ClassDetail"
              component={ClassDetailScreen}
              options={{ title: 'Class' }}
            />
            <Stack.Screen
              name="Schedule"
              component={ScheduleScreen}
              options={{ title: 'Schedule', statusBarStyle: serviceStatusBarStyle }}
            />
            <Stack.Screen
              name="BookingConfirm"
              component={BookingConfirmScreen}
              options={{ title: 'Confirmed', headerBackVisible: false }}
            />
            <Stack.Screen
              name="MyBookings"
              component={MyBookingsScreen}
              options={{ title: 'My Bookings', headerBackTitle: 'Back' }}
            />
            <Stack.Screen
              name="BookingDetail"
              component={BookingDetailScreen}
              options={{ title: 'Booking details' }}
            />
            <Stack.Screen
              name="Communities"
              component={CommunitiesScreen}
              options={{ title: 'Communities', headerShown: false }}
            />
            <Stack.Screen
              name="Inbox"
              component={InboxScreen}
              options={{ title: 'Knock', headerShown: false }}
            />
            <Stack.Screen name="Notifications" component={NotificationsScreen} options={{ title: 'Notifications', headerBackTitle: 'Back' }} />
            <Stack.Screen name="SocialInbox" component={SocialInboxScreen} options={{ title: 'Social Inbox' }} />
            <Stack.Screen name="SocialInboxThread" component={SocialInboxThreadScreen} options={{ title: 'Comment thread' }} />
            <Stack.Screen
              name="Thread"
              component={ThreadScreen}
              options={{ headerShown: false, statusBarStyle: serviceStatusBarStyle }}
            />
            <Stack.Screen name="NewGroup" component={NewGroupScreen} options={{ headerShown: false }} />
            <Stack.Screen name="GroupRequests" component={GroupRequestsScreen} options={{ headerShown: false }} />
            <Stack.Screen name="GroupThread" component={GroupThreadScreen} options={{ headerShown: false, statusBarStyle: serviceStatusBarStyle }} />
            <Stack.Screen name="GroupDetails" component={GroupDetailsScreen} options={{ headerShown: false }} />
            <Stack.Screen name="ChatSharedMedia" component={ChatSharedMediaScreen} options={{ headerShown: false }} />
            <Stack.Screen
              name="Call"
              component={CallScreen}
              options={{ headerShown: false, presentation: 'fullScreenModal' }}
            />
            <Stack.Screen
              name="ServiceTree"
              component={ServiceTreeScreen}
              options={{ title: 'Services', statusBarStyle: serviceStatusBarStyle }}
            />
            <Stack.Screen
              name="ServiceCategory"
              component={ServiceCategoryScreen}
              options={({ route }) => ({
                title: 'Category',
                headerShown: route.params.categoryId !== 'home.jobs' || Boolean(route.params.showRecruitmentDirectory),
                statusBarStyle: serviceStatusBarStyle,
              })}
            />
            <Stack.Screen name="JobsExplorer" component={JobsExplorerRoute} options={{ headerShown: false, statusBarStyle: 'light' }} />
            <Stack.Screen name="JobDetails" component={JobDetailsScreen} options={{ headerShown: false, statusBarStyle: serviceStatusBarStyle }} />
            <Stack.Screen name="JobApplications" component={JobApplicationsScreen} options={{ title: 'Applications' }} />
            <Stack.Screen
              name="UniversalDetail"
              component={UniversalDetailRouteScreen}
              options={{ title: 'Details' }}
            />
            <Stack.Screen
              name="ServiceRequest"
              component={ServiceRequestScreen}
              options={{ title: 'Request service' }}
            />
            <Stack.Screen
              name="CourseDetail"
              component={CourseDetailScreen}
              options={{ title: 'Course' }}
            />
            <Stack.Screen
              name="EventDetail"
              component={EventDetailScreen}
              options={{ title: 'Event', statusBarStyle: theme.mode === 'dark' ? 'light' : 'dark' }}
            />
            <Stack.Screen
              name="ProductDetail"
              component={ProductDetailScreen}
              options={{ headerShown: false }}
            />
            <Stack.Screen name="ShopStorefront" component={ShopStorefrontScreen} options={{ title: 'Storefront' }} />
            <Stack.Screen name="ShopSaved" component={ShopSavedScreen} options={{ title: 'Saved' }} />
            <Stack.Screen name="InfluencerBusinessList" component={InfluencerBusinessList} options={{ title: 'My businesses' }} />
            <Stack.Screen name="InfluencerWorkspace" component={InfluencerWorkspace} options={{ title: 'Influencer' }} />
            <Stack.Screen name="InfluencerCommerce" component={InfluencerCommerceScreen} options={({ route }) => ({
              title: route.params.section === 'profile' ? 'Influencer profile' : route.params.section === 'campaigns' ? 'Shop campaigns' : 'Shop earnings',
            })} />
            <Stack.Screen name="BusinessInvitations" component={BusinessInvitationsScreen} options={{ title: 'Business invitations' }} />
            <Stack.Screen name="InfluencerPublic" component={PublicInfluencerScreen} options={{ title: 'Influencer profile' }} />
            <Stack.Screen name="InfluencerPromotion" component={PublicPromotionScreen}
              getId={({ params }) => params.visitId} options={{ title: 'Promotion video' }} />
            <Stack.Screen name="InfluencerSeller" component={InfluencerSellerScreen} options={{ title: 'Influencer campaigns' }} />
            <Stack.Screen name="InfluencerOffer" component={InfluencerOfferScreen} options={{ title: 'Campaign offer' }} />
            <Stack.Screen name="InfluencerCollaboration" component={InfluencerCollaborationScreen} options={{ title: 'Campaign collaboration' }} />
            <Stack.Screen name="InfluencerPromotionMetrics" component={InfluencerPromotionMetricsScreen} options={{ title: 'Promotion performance' }} />
            <Stack.Screen
              name="Checkout"
              component={CheckoutScreen}
              options={{ title: 'Checkout' }}
            />
            <Stack.Screen name="PaymentCheckout" component={PaymentCheckoutScreen} options={{ title: 'Payment' }} />
            <Stack.Screen
              name="MyLearning"
              component={MyLearningScreen}
              options={{ title: 'My Learning' }}
            />
            <Stack.Screen
              name="MyTrips"
              component={MyTripsScreen}
              options={{ title: 'My Trips' }}
            />
            <Stack.Screen
              name="MyServiceRequests"
              component={MyServiceRequestsScreen}
              options={{ title: 'Requests' }}
            />
            <Stack.Screen
              name="MyOrders"
              component={MyOrdersScreen}
              options={{ title: 'My Orders' }}
            />
            <Stack.Screen
              name="ComingSoon"
              component={ComingSoonScreen}
              options={{ title: 'Coming soon' }}
            />
            <Stack.Screen
              name="FlashComposer"
              component={FlashComposerScreen}
              options={{ title: 'Create Flash' }}
            />
            <Stack.Screen
              name="FlashProfileSearch"
              component={FlashProfileSearchScreen}
              options={{ headerShown: false, animation: 'slide_from_right' }}
            />
            <Stack.Screen
              name="ClipComposer"
              component={ClipComposerScreen}
              options={{
                headerShown: false,
                animation: 'slide_from_left',
                animationDuration: 260,
                gestureDirection: 'horizontal',
                fullScreenGestureEnabled: true,
              }}
            />
            <Stack.Screen
              name="ProfileClips"
              component={ProfileClipsScreen}
              options={videoViewerScreenOptions}
            />
            <Stack.Screen
              name="FlashVideos"
              component={FlashVideosScreen}
              options={({ route }) => ({
                ...videoViewerScreenOptions,
                // A card animation composites both routes after moving the
                // video, exposing the empty host or poster on the outgoing card.
                animation: route.params.handoffId ? 'none' : 'slide_from_right',
              })}
            />
            <Stack.Screen
              name="SearchVideos"
              component={SearchVideosScreen}
              options={videoViewerScreenOptions}
            />
            <Stack.Screen
              name="SharedClip"
              component={SharedClipScreen}
              options={videoViewerScreenOptions}
            />
            <Stack.Screen
              name="ProviderVideos"
              component={ProviderVideosScreen}
              options={videoViewerScreenOptions}
            />
            <Stack.Screen
              name="ProviderClips"
              component={ProviderClipsScreen}
              options={videoViewerScreenOptions}
            />
            <Stack.Screen
              name="FlashComments"
              component={FlashCommentsScreen}
              options={{ title: 'Comments' }}
            />
            <Stack.Screen name="LiveSetup" component={LiveSetupScreen} options={{ headerShown: false, gestureEnabled: false }} />
            <Stack.Screen name="LiveSchedule" component={LiveScheduleScreen} options={{ headerShown: false }} />
            <Stack.Screen name="LiveRoom" component={LiveRoomScreen} options={{ headerShown: false, gestureEnabled: false }} />
            <Stack.Screen name="SharedFlashPost" component={SharedFlashPostScreen} options={{ headerShown: false }} />
            <Stack.Screen
              name="StoryViewer"
              component={StoryViewerScreen}
              options={{
                headerShown: false,
                presentation: 'transparentModal',
                animation: 'none',
                gestureEnabled: false,
                contentStyle: { backgroundColor: 'transparent' },
              }}
            />
            <Stack.Screen
              name="StoryCreator"
              component={StoryCreatorScreen}
              options={{ title: 'Create Story', headerShown: false }}
            />
            <Stack.Screen
              name="SavedHub"
              component={SavedHubScreen}
              options={{ title: 'Saved' }}
            />
            <Stack.Screen
              name="CreateComplaint"
              component={CreateComplaintScreen}
              options={{ title: 'Add complaint' }}
            />
            <Stack.Screen
              name="CreateNews"
              component={CreateNewsScreen}
              options={{ headerShown: false }}
            />
            <Stack.Screen
              name="ExploreCreate"
              component={ExploreCreateScreen}
              options={{ title: 'Create', headerShown: false }}
            />
            <Stack.Screen
              name="CreateExploreEvent"
              component={CreateExploreEventScreen}
              options={{ title: 'Create Event', headerShown: false, statusBarStyle: serviceStatusBarStyle }}
            />
            <Stack.Screen
              name="CreateExploreProduct"
              component={CreateExploreProductScreen}
              options={{ title: 'Post Product', headerShown: false, statusBarStyle: serviceStatusBarStyle }}
            />
            <Stack.Screen
              name="ExploreSubmissionDetail"
              component={ExploreSubmissionDetailScreen}
              options={({ route }) => route.params.kind === 'event'
                ? { title: 'My Event', statusBarStyle: theme.mode === 'dark' ? 'light' : 'dark' }
                : { headerShown: false }}
            />
            <Stack.Screen
              name="TeamDetail"
              component={ClubDetailScreen}
              options={{ title: 'Team', headerShown: false }}
            />
            <Stack.Screen
              name="TeamRoster"
              component={ClubRosterScreen}
              options={{ title: 'Roster', headerShown: false }}
            />
            <Stack.Screen
              name="TeamPlayerForm"
              component={ClubPlayerFormScreen}
              options={{ title: 'Player', headerShown: false }}
            />
            <Stack.Screen
              name="CreateTeam"
              component={CreateClubScreen}
              options={{ title: 'Create Team', headerShown: false, statusBarStyle: serviceStatusBarStyle }}
            />
            <Stack.Screen
              name="TeamJoinRequests"
              component={ClubJoinRequestsScreen}
              options={{ title: 'Join Requests', headerShown: false }}
            />
            <Stack.Screen
              name="ChallengeDetail"
              component={ChallengeDetailScreen}
              options={{ title: 'Challenge', headerShown: false }}
            />
            <Stack.Screen
              name="ChallengeParticipate"
              component={ChallengeParticipateScreen}
              options={{ title: 'Participate', headerShown: false }}
            />
            <Stack.Screen
              name="ProviderApplicationIntro"
              component={ProviderApplicationIntroScreen}
              options={{ title: 'Business Partner' }}
            />
            <Stack.Screen
              name="ProviderApplicationStart"
              component={ProviderApplicationStartScreen}
              options={{ title: 'Business registration' }}
            />
            <Stack.Screen name="BusinessPlans" component={BusinessPlansScreen} options={{ title: 'Choose a plan' }} />
            <Stack.Screen name="ShopApplicationDraft" component={ShopApplicationDraftScreen} options={{ title: 'Your shop application' }} />
            <Stack.Screen
              name="ProviderApplicationServices"
              component={ProviderApplicationServiceSelectScreen}
              options={{ title: 'Your service' }}
            />
            <Stack.Screen
              name="ProviderApplicationForm"
              component={ProviderApplicationFormScreen}
              options={{ title: 'Create business profile' }}
            />
            <Stack.Screen
              name="ProviderApplicationReview"
              component={ProviderApplicationReviewScreen}
              options={{ title: 'Review' }}
            />
            <Stack.Screen
              name="ProviderApplicationStatus"
              component={ProviderApplicationStatusScreen}
              options={{ title: 'Application status' }}
            />
            <Stack.Screen
              name="ProviderBusinesses"
              component={ProviderBusinessesScreen}
              options={{ headerShown: false }}
            />
            <Stack.Screen
              name="ProviderDashboard"
              component={ProviderDashboardScreen}
              options={{ title: 'Provider dashboard', headerShown: false }}
            />
          </>
        )}
      </Stack.Navigator>
      {foregroundGroupMessage ? <GroupMessageBanner {...foregroundGroupMessage} /> : null}
      {user && !needsUsername && !needsNameOnboarding && !needsInterestOnboarding ? (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, {zIndex:120,elevation:120}]}>
          <AssistantBottomSheetHost key={user.id} />
          <FloatingAssistantButton />
        </View>
      ) : null}
    </NavigationContainer>
    </PinchZoomOverlayProvider>
  );
}
