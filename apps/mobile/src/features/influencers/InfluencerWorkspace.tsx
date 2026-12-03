import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React from 'react';
import { Button } from '@/shared/components/Button';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import type { InfluencerTabParamList, RootStackParamList } from '@/shared/navigation/types';
import { useInfluencerAccount } from './api';
import { InfluencerDashboardTab } from './InfluencerDashboard';
import { InfluencerKnockTab } from './CampaignScreens';
import { InfluencerProfileForm, InfluencerProfileTab, InfluencerSettingsTab } from './ProfileSettings';
import { Copy, Page, QueryState, Section } from './ui';

const Tabs = createBottomTabNavigator<InfluencerTabParamList>();
function tabIcon(name: IconName) {
  return function TabIcon({ color, size }: { color: string; size: number }) {
    return <AppIcon name={name} color={color} size={size} />;
  };
}

const tabIcons = {
  Dashboard: tabIcon('activity'),
  Knock: tabIcon('messages'),
  'Public profile': tabIcon('profile'),
  InfluencerSettings: tabIcon('settings'),
};

export function InfluencerWorkspace({ route }: NativeStackScreenProps<RootStackParamList, 'InfluencerWorkspace'>) {
  const theme = useTheme();
  const { user, logout } = useAuth();
  const query = useInfluencerAccount();

  if (user?.id === 'temporary-guest') {
    return (
      <Page><Section title="Influencer">
        <Copy>Sign in with your phone number to enable an Influencer profile.</Copy>
        <Button title="Sign in" onPress={logout} />
      </Section></Page>
    );
  }
  if (query.isLoading || query.error) {
    return <Page><QueryState loading={query.isLoading} error={query.error} reload={() => query.refetch()} /></Page>;
  }
  if (!query.data?.profile) {
    return <Page><InfluencerProfileForm /></Page>;
  }
  const requestedTab = route.params?.initialTab;

  return (
    <Tabs.Navigator
      initialRouteName={requestedTab === 'Profile' ? 'Public profile' : requestedTab === 'Settings' ? 'InfluencerSettings' : requestedTab ?? 'Dashboard'}
      screenOptions={({ route: tab }) => ({
        headerShown: false,
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.textSecondary,
        tabBarStyle: { backgroundColor: theme.colors.backgroundElevated },
        tabBarIcon: tabIcons[tab.name],
      })}
    >
      <Tabs.Screen name="Dashboard" component={InfluencerDashboardTab} />
      <Tabs.Screen name="Knock" component={InfluencerKnockTab} />
      <Tabs.Screen name="Public profile" component={InfluencerProfileTab} options={{ title: 'Profile' }} />
      <Tabs.Screen name="InfluencerSettings" component={InfluencerSettingsTab} options={{ title: 'Settings' }} />
    </Tabs.Navigator>
  );
}
