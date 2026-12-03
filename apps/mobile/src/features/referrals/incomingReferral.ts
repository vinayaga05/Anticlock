import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Alert, Linking, NativeModules, Platform } from 'react-native';
import { storage } from '@/shared/services/storage';
import { recordReferralOpen } from './api';
import { normalizeReferralCode, referralCodeFromUrl } from './referralCode';

export type KnockReferralBridge = {
  pickPhoneContact?: () => Promise<string | null>;
  getInstallReferralCode?: () => Promise<string | null>;
};

export function referralBridge(): KnockReferralBridge | undefined {
  return NativeModules.KnockReferral as KnockReferralBridge | undefined;
}

const pendingKey = 'knock.referrals.pendingCode';
const installCheckedKey = 'knock.referrals.installChecked';
const listeners = new Set<() => void>();

const readPendingCode = () => storage.getString(pendingKey) ?? '';
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function updatePendingCode(code: string | null) {
  if (code) storage.set(pendingKey, code);
  else storage.remove(pendingKey);
  listeners.forEach(listener => listener());
}

export function clearPendingReferralCode() {
  if (Platform.OS === 'android') storage.set(installCheckedKey, 'true');
  updatePendingCode(null);
}

export function usePendingReferralCode() {
  return useSyncExternalStore(subscribe, readPendingCode);
}

export function useIncomingReferralLinks(loading: boolean, signedIn: boolean) {
  const initialHandled = useRef(false);
  const sawWarmLink = useRef(false);
  const installAttempted = useRef(false);
  const queuedWhileLoading = useRef<string | null>(null);
  useEffect(() => {
    let active = true;

    const receive = (code: string) => {
      recordReferralOpen(code);
      if (signedIn) {
        Alert.alert('Knock referral', 'This invite is for new Knock accounts.');
      } else {
        updatePendingCode(code);
      }
    };

    const subscription = Linking.addEventListener('url', ({ url }) => {
      const code = referralCodeFromUrl(url);
      if (!code) return;
      sawWarmLink.current = true;
      if (loading) queuedWhileLoading.current = code;
      else receive(code);
    });

    async function captureInitial() {
      if (loading) return;
      // An authenticated install can no longer use a deferred Play referral.
      if (signedIn && Platform.OS === 'android')
        storage.set(installCheckedKey, 'true');
      if (queuedWhileLoading.current) {
        const code = queuedWhileLoading.current;
        queuedWhileLoading.current = null;
        receive(code);
      }
      if (!initialHandled.current) {
        const url = await Linking.getInitialURL().catch(() => null);
        if (!active) return;
        initialHandled.current = true;
        const code = url && referralCodeFromUrl(url);
        if (code && !sawWarmLink.current) {
          receive(code);
          return;
        }
      }

      const bridge = referralBridge();
      if (
        signedIn ||
        sawWarmLink.current ||
        readPendingCode() ||
        Platform.OS !== 'android' ||
        installAttempted.current ||
        storage.getString(installCheckedKey) ||
        !bridge?.getInstallReferralCode
      )
        return;

      try {
        installAttempted.current = true;
        const rawCode = await bridge.getInstallReferralCode();
        if (!active) return;
        const code = rawCode && normalizeReferralCode(rawCode);
        if (code && !sawWarmLink.current && !readPendingCode()) {
          storage.set(installCheckedKey, 'true');
          updatePendingCode(code);
          // The landing page already counted the Play install source link.
        }
      } catch {
        // The user can paste their code even when Play referrer is unavailable.
      }
    }
    void captureInitial();

    return () => {
      active = false;
      subscription.remove();
    };
  }, [loading, signedIn]);
}
