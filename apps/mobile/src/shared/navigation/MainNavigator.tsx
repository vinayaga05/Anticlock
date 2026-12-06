import React from 'react';
import { ClipsTabScreen } from '@/features/reels/screens/ReelViewerScreens';
import { ClipUploadTabScreen } from '@/features/reels/screens/ClipComposerScreen';
import { FlashFeedScreen } from '@/features/flash/screens/FlashFeedScreen';
import { NeedsScreen } from '@/features/needs/screens/NeedsScreen';
import { CommunitiesScreen } from '@/features/community/screens/CommunitiesScreen';
import { InboxScreen } from '@/features/messages/screens/InboxScreen';
import { ShopScreen } from '@/features/shop/screens/ShopScreen';
import { MainTabPager as Tab } from './MainTabPager';
import { SettingsNavigator } from './SettingsNavigator';

export function MainNavigator() {
  return (
    <Tab.Navigator
      initialRouteName="PlayFeed"
      backBehavior="initialRoute"
      screenOptions={{ headerShown: false }}
    >
      <Tab.Screen
        name="ClipUpload"
        component={ClipUploadTabScreen}
        options={{ sceneStyle: { backgroundColor: '#000' } }}
      />
      <Tab.Screen
        name="PlayFeed"
        component={ClipsTabScreen}
        options={{ tabBarAccessibilityLabel: 'Clips', sceneStyle: { backgroundColor: '#000' } }}
      />
      <Tab.Screen
        name="Flash"
        component={FlashFeedScreen}
        options={{ tabBarAccessibilityLabel: 'Flash' }}
      />
      <Tab.Screen
        name="Needs"
        component={NeedsScreen}
        options={{ tabBarAccessibilityLabel: 'Needs' }}
      />
      <Tab.Screen
        name="Community"
        component={CommunitiesScreen}
        options={{ tabBarAccessibilityLabel: 'Nexus' }}
      />
      <Tab.Screen
        name="Knock"
        component={InboxScreen}
        options={{ tabBarAccessibilityLabel: 'Knock' }}
      />
      <Tab.Screen
        name="Shop"
        component={ShopScreen}
        options={{ tabBarAccessibilityLabel: 'Shop' }}
      />
      <Tab.Screen name="Settings" component={SettingsNavigator} options={{ tabBarAccessibilityLabel: 'Settings' }} />
    </Tab.Navigator>
  );
}
