import { AndroidUpdateGate } from './src/shared/updates/AndroidUpdateGate';
import { CatalogSync } from './src/shared/data/services/CatalogSync';
import { needsUsernameSetup } from './src/shared/services/auth/types';
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { AppState, StatusBar } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { PortalProvider } from 'react-native-teleport';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RootNavigator } from '@/shared/navigation/RootNavigator';
import { AuthProvider, useAuth } from '@/shared/context/AuthProvider';
import { StreamChatProvider } from '@/shared/providers/StreamChatProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import { LiveContentSync } from '@/shared/realtime/LiveContentSync';
import { LiveBookingSync } from '@/shared/realtime/LiveBookingSync';
import { ChatLiveLocationIndicator } from '@/features/messages/chatLiveLocation';
import { GlassAccessibilityProvider } from '@/shared/theme/GlassAccessibility';
import { refreshTelemetrySession } from '@/shared/analytics';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function AppShell() {
  const theme = useTheme();
  const { user } = useAuth();
  const previousAccount = useRef(user?.id);
  useLayoutEffect(() => {
    if (previousAccount.current !== user?.id) {
      void queryClient.cancelQueries();
      queryClient.clear();
      previousAccount.current = user?.id;
    }
  }, [user?.id]);

  return (
    <>
      <StatusBar
        barStyle={theme.mode === 'dark' ? 'light-content' : 'dark-content'}
        backgroundColor={theme.colors.background}
      />
      {user && !needsUsernameSetup(user) && user.id !== 'temporary-guest' ? (
        <>
          <LiveContentSync />
          <LiveBookingSync />
        </>
      ) : null}
      <CatalogSync />
      <ChatLiveLocationIndicator />
      <RootNavigator />
    </>
  );
}

function App() {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', refreshTelemetrySession);
    return () => subscription.remove();
  }, []);
  // Match Connect (Mellini): PortalProvider outermost so react-native-teleport
  // PortalHostView is registered above GestureHandler / navigation / Stream Chat.
  return (
    <PortalProvider>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <GlassAccessibilityProvider>
            <AndroidUpdateGate>
              <QueryClientProvider client={queryClient}>
                <AuthProvider>
                  <StreamChatProvider>
                    <AppShell />
                  </StreamChatProvider>
                </AuthProvider>
              </QueryClientProvider>
            </AndroidUpdateGate>
          </GlassAccessibilityProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </PortalProvider>
  );
}

export default App;
