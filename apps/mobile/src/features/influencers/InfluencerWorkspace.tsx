import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useCallback, useLayoutEffect } from 'react';
import { Button } from '@/shared/components/Button';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import type { InfluencerTabParamList, RootStackParamList } from '@/shared/navigation/types';
import { useInfluencerApplication } from './applicationApi';
import { InfluencerApplicationPanel } from './InfluencerApplication';
import { InfluencerBusinessesTab, InfluencerEarningsTab } from './BusinessReferrals';
import { InfluencerDashboardTab } from './InfluencerDashboard';
import { InfluencerKnockTab } from './CampaignScreens';
import { InfluencerProfileTab, InfluencerSettingsTab } from './ProfileSettings';
import { Copy, Page, QueryState, Section } from './ui';

const Tabs = createBottomTabNavigator<InfluencerTabParamList>();
function tabIcon(name: IconName) {
  return function TabIcon({ color, size }: { color: string; size: number }) {
    return <AppIcon name={name} color={color} size={size} />;
  };
}

const tabIcons = {
  Businesses: tabIcon('store'),
  Earnings: tabIcon('coins'),
  InfluencerSettings: tabIcon('settings'),
};

export function InfluencerWorkspace({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'InfluencerWorkspace'>) {
  const theme = useTheme();
  const { user, logout } = useAuth();
  const applicationQuery = useInfluencerApplication();
  const application = applicationQuery.data?.application;
  const approved = application?.status === 'approved';
  useLayoutEffect(() => {
    navigation.setOptions({ title: applicationQuery.data && !application ? 'Become an influencer' : 'Influencer' });
  }, [navigation, applicationQuery.data, application]);
  const { isEnabled, refetch } = applicationQuery;
  useFocusEffect(useCallback(() => { if (isEnabled) void refetch(); }, [isEnabled, refetch]));

  if (user?.id === 'temporary-guest') {
    return (
      <Page><Section title="Influencer">
        <Copy>Sign in with your phone number to enable an Influencer profile.</Copy>
        <Button title="Sign in" onPress={logout} />
      </Section></Page>
    );
  }
  if (!applicationQuery.data) {
    return <Page><QueryState loading={applicationQuery.isLoading} error={applicationQuery.error} reload={() => refetch()} /></Page>;
  }
  if (!approved) {
    return (
      <Page>
        <InfluencerApplicationPanel application={application ?? null} uploadAvailable={applicationQuery.data.evidenceUploadAvailable}
          refresh={() => refetch()} refreshing={applicationQuery.isRefetching} />
      </Page>
    );
  }
  const requestedTab = route.params?.initialTab;

  return (
    <Tabs.Navigator
      key={requestedTab ?? 'Businesses'}
      initialRouteName={requestedTab === 'Settings' ? 'InfluencerSettings' : requestedTab ?? 'Businesses'}
      screenOptions={({ route: tab }) => ({
        headerShown: false,
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.textSecondary,
        tabBarStyle: { backgroundColor: theme.colors.backgroundElevated },
        tabBarIcon: tabIcons[tab.name],
      })}
    >
      <Tabs.Screen name="Businesses" component={InfluencerBusinessesTab} />
      <Tabs.Screen name="Earnings" component={InfluencerEarningsTab} />
      <Tabs.Screen name="InfluencerSettings" component={InfluencerSettingsTab} options={{ title: 'Settings' }} />
    </Tabs.Navigator>
  );
}

export function InfluencerCommerceScreen({ route }: NativeStackScreenProps<RootStackParamList, 'InfluencerCommerce'>) {
  const application = useInfluencerApplication();
  if (application.isLoading || application.error) {
    return <Page><QueryState loading={application.isLoading} error={application.error} reload={() => application.refetch()} /></Page>;
  }
  if (application.data?.application?.status !== 'approved') {
    return <Page><Section title="Influencer approval required"><Copy>Check your application status in Settings.</Copy></Section></Page>;
  }
  if (route.params.section === 'campaigns') return <InfluencerKnockTab />;
  if (route.params.section === 'earnings') return <InfluencerDashboardTab />;
  return <InfluencerProfileTab />;
}
