import React from 'react';
import { View } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { useTheme } from '@/shared/hooks/useTheme';
import { ReleaseRouteGuard } from './ReleaseRouteGuard';
import { useTabBarBottomInset } from './tabBarInset';
import type { SettingsStackParamList } from './types';
import { InterestSelectionScreen } from '@/features/interests/screens/InterestSelectionScreen';
import { AccountSettingsScreen } from '@/features/settings/screens/AccountSettingsScreen';
import { ProfileConnectionsScreen } from '@/features/profile/screens/ProfileConnectionsScreen';
import { MyRewardsScreen, ReferEarnScreen } from '@/features/referrals/ReferralScreens';
import { ProfileRouteScreen } from '@/shared/navigation/businessRouteScreens';
import { BusinessProfileScreen } from '@/features/business-profile/screens/BusinessProfileScreen';
import { EditProfileScreen } from '@/features/profile/screens/EditProfileScreen';
import { FitnessHomeRoute, FitnessAssessmentRoute, FitnessPlanRoute, FitnessWorkoutRoute, FitnessMealsRoute, FitnessLogRoute, FitnessProgressRoute, FitnessPrivacyRoute, FitnessHistoryRoute, FitnessExpertsRoute, FitnessWorkspaceRoute, FitnessSharingRoute } from '@/shared/navigation/fitnessRouteScreens';
import { MyBookingsScreen } from '@/features/booking/screens/MyBookingsScreen';
import { BookingDetailScreen } from '@/features/booking/screens/BookingDetailScreen';
import { NotificationsScreen } from '@/features/messages/screens/NotificationsScreen';
import { MyLearningScreen } from '@/features/services/screens/MyLearningScreen';
import { MyTripsScreen } from '@/features/services/screens/MyTripsScreen';
import { MyServiceRequestsScreen } from '@/features/services/screens/MyServiceRequestsScreen';
import { MyOrdersScreen } from '@/features/services/screens/MyOrdersScreen';
import { ComingSoonScreen } from '@/features/services/screens/ComingSoonScreen';
import { SavedHubScreen } from '@/features/flash/screens/SavedHubScreen';
import { ProviderApplicationStartScreen } from '@/features/provider-onboarding/screens/ProviderApplicationStartScreen';
import { ProviderApplicationServiceSelectScreen } from '@/features/provider-onboarding/screens/ProviderApplicationServiceSelectScreen';
import { ProviderApplicationFormScreen } from '@/features/provider-onboarding/screens/ProviderApplicationFormScreen';
import { ProviderApplicationReviewScreen } from '@/features/provider-onboarding/screens/ProviderApplicationReviewScreen';
import { ProviderApplicationStatusScreen } from '@/features/provider-onboarding/screens/ProviderApplicationStatusScreen';
import { ProviderBusinessesScreen } from '@/features/provider-onboarding/screens/ProviderBusinessesScreen';
import { InfluencerWorkspace } from '@/features/influencers/InfluencerWorkspace';

const Stack = createNativeStackNavigator<SettingsStackParamList>();

function RewardsHeaderBackground() {
  return <GlassBackdrop variant="floating" radius={0} />;
}

export function SettingsNavigator() {
  const { colors } = useTheme();
  const bottomInset = useTabBarBottomInset(8);

  return (
    <View style={{ flex: 1, paddingBottom: bottomInset, backgroundColor: colors.background }}>
      <Stack.Navigator
        initialRouteName="AccountSettings"
        screenLayout={({ route, children }) => <ReleaseRouteGuard route={route}>{children}</ReleaseRouteGuard>}
        screenOptions={{
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.textPrimary,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen
          name="AccountSettings"
          component={AccountSettingsScreen}
          options={{ title: 'Settings', headerShown: false }}
        />
        <Stack.Screen name="ReferEarn" component={ReferEarnScreen} options={{ title: 'Refer & Earn', headerStyle: { backgroundColor: 'transparent' }, headerBackground: RewardsHeaderBackground }} />
        <Stack.Screen name="MyRewards" component={MyRewardsScreen} options={{ title: 'My Rewards', headerStyle: { backgroundColor: 'transparent' }, headerBackground: RewardsHeaderBackground }} />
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
          name="Profile"
          component={ProfileRouteScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen name="BusinessProfile" component={BusinessProfileScreen} options={{ headerShown: false }} />
        <Stack.Screen name="ProfileConnections" component={ProfileConnectionsScreen} options={{ headerShown: false }} />
        <Stack.Screen
          name="ProviderBusinesses"
          component={ProviderBusinessesScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="ProviderApplicationStart"
          component={ProviderApplicationStartScreen}
          options={{ title: 'Service registration' }}
        />
        <Stack.Screen
          name="ProviderApplicationServices"
          component={ProviderApplicationServiceSelectScreen}
          options={{ title: 'Select services' }}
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
          name="SavedHub"
          component={SavedHubScreen}
          options={{ title: 'Saved' }}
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
          name="MyOrders"
          component={MyOrdersScreen}
          options={{ title: 'My Orders' }}
        />
        <Stack.Screen
          name="MyTrips"
          component={MyTripsScreen}
          options={{ title: 'My Trips' }}
        />
        <Stack.Screen
          name="MyLearning"
          component={MyLearningScreen}
          options={{ title: 'My Learning' }}
        />
        <Stack.Screen
          name="MyServiceRequests"
          component={MyServiceRequestsScreen}
          options={{ title: 'Requests' }}
        />
        <Stack.Screen name="Notifications" component={NotificationsScreen} options={{ title: 'Notifications', headerBackTitle: 'Back' }} />
        <Stack.Screen
          name="ComingSoon"
          component={ComingSoonScreen}
          options={{ title: 'Coming soon' }}
        />
        <Stack.Screen name="InfluencerWorkspace" component={InfluencerWorkspace} options={{ title: 'Influencer' }} />
      </Stack.Navigator>
    </View>
  );
}
