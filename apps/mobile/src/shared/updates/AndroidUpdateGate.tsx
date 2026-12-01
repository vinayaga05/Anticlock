import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Linking,
  NativeEventEmitter,
  NativeModules,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import {
  DEFAULT_UPDATE_POLICY,
  openPlayStore,
  requiresUpdate,
  UpdatePolicy,
} from './updatePolicy';

type UpdateBridge = {
  installedVersionCode: number;
  packageName: string;
  cachedPolicy: UpdatePolicy;
  refresh(): Promise<UpdatePolicy>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
};
const bridge: UpdateBridge | undefined =
  Platform.OS === 'android' ? NativeModules.KnockUpdate : undefined;

export function AndroidUpdateGate({ children }: React.PropsWithChildren) {
  const theme = useTheme();
  const [policy, setPolicy] = useState(
    bridge?.cachedPolicy ?? DEFAULT_UPDATE_POLICY,
  );
  const [ready, setReady] = useState(!bridge);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const blocked =
    !!bridge && requiresUpdate(bridge.installedVersionCode, policy);

  useEffect(() => {
    if (!bridge) return;
    let mounted = true;
    let pending = false;
    const accept = (value: UpdatePolicy) => {
      if (mounted) setPolicy(value);
    };
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        accept(await bridge.refresh());
      } catch {
        /* Keep the native last-valid policy on network failure. */
      } finally {
        pending = false;
        if (mounted) setReady(true);
      }
    };
    const subscription = new NativeEventEmitter(bridge).addListener(
      'KnockUpdatePolicy',
      accept,
    );
    // Never leave first-run users stuck behind a network request.
    const timeout = setTimeout(() => {
      if (mounted) setReady(true);
    }, 3500);
    void refresh();
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    return () => {
      mounted = false;
      clearTimeout(timeout);
      subscription.remove();
      foreground.remove();
    };
  }, []);

  useEffect(() => {
    if (!blocked && ready) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => back.remove();
  }, [blocked, ready]);

  if (!blocked && ready) return <>{children}</>;

  return (
    <SafeAreaView
      style={[styles.root, { backgroundColor: theme.colors.background }]}
    >
      <ScrollView contentContainerStyle={styles.content}>
        {blocked ? (
          <View style={styles.card} accessibilityViewIsModal>
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: theme.colors.textPrimary }]}
            >
              Update required
            </Text>
            <Text style={[styles.message, { color: theme.colors.textPrimary }]}>
              Update Knock to continue
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: opening, busy: opening }}
              disabled={opening}
              style={[
                styles.button,
                {
                  backgroundColor: theme.colors.primary,
                  opacity: opening ? 0.65 : 1,
                },
              ]}
              onPress={async () => {
                if (!bridge) return;
                setError('');
                setOpening(true);
                try {
                  await openPlayStore(
                    policy.storeUrl,
                    bridge.packageName,
                    url => Linking.openURL(url),
                  );
                } catch {
                  setError(
                    'Google Play could not open. Check your connection and try again.',
                  );
                } finally {
                  setOpening(false);
                }
              }}
            >
              <Text style={styles.buttonText}>Update now</Text>
            </Pressable>
            {error ? (
              <Text
                accessibilityLiveRegion="polite"
                style={[styles.message, { color: theme.colors.textPrimary }]}
              >
                {error}
              </Text>
            ) : null}
          </View>
        ) : (
          <ActivityIndicator
            accessibilityLabel="Checking for updates"
            color={theme.colors.primary}
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 480, alignSelf: 'center', gap: 20 },
  title: { fontSize: 28, fontWeight: '700' },
  message: { fontSize: 17, lineHeight: 25 },
  button: {
    minHeight: 52,
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
});
