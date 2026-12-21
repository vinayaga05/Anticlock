import { useQueryClient } from '@tanstack/react-query';
import { updateCachedPublisherAvatar } from '@/shared/publishing/profileAvatarCache';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  clearSession,
  logoutRemote,
  persistSession,
  readStoredSession,
  sendOtp,
  validateSession,
  verifyOtp,
  updateProfile as persistProfile,
  claimUsername as persistUsername,
} from '@/shared/services/auth/authService';
import { AuthError, type MobileUser, type OtpSendResult, type ProfileUpdate, type OtpRequestOptions } from '@/shared/services/auth/types';
import type { ReferralVerification } from '@/features/referrals/api';
import { ApiError, setUnauthorizedHandler } from '@/shared/api/client';
import { ensureUserAvatar } from '@/shared/services/auth/avatar';
import { otpFailureReason, reportDiagnostic, setTelemetryUser, track } from '@/shared/analytics';

type AuthState = {
  user: MobileUser | null;
  loading: boolean;
  requestOtp: (phone: string, options?: OtpRequestOptions) => Promise<OtpSendResult>;
  loginWithOtp: (
    phone: string,
    code: string,
    requestId: string,
    options?: OtpRequestOptions,
  ) => Promise<ReferralVerification | undefined>;
  continueAsGuest: () => void;
  logout: () => Promise<void>;
  updateProfile: (input: ProfileUpdate) => Promise<void>;
  claimUsername: (username: string) => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

function reportOtpFailure(phase: 'request' | 'verify', error: unknown) {
  const reason = otpFailureReason(error instanceof ApiError || error instanceof AuthError ? error.code : undefined);
  if (!reason) return;
  track('otp_failed', { phase, reason_code: reason });
  if (reason === 'unavailable') reportDiagnostic('otp_unavailable');
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<MobileUser | null>(null);
  const [loading, setLoading] = useState(true);
  const authGeneration = useRef(0);
  const acceptedRequests = useRef(new Set<string>());
  const verifiedRequests = useRef(new Set<string>());

  const logout = useCallback(async () => {
    authGeneration.current += 1;
    // Capture/send the current token before clearing local state immediately.
    const revocation = logoutRemote();
    clearSession();
    setTelemetryUser(null);
    setUser(null);
    await revocation;
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      authGeneration.current += 1;
      clearSession();
      setTelemetryUser(null);
      setUser(null);
      setLoading(false);
    });
    return () => {
      authGeneration.current += 1;
      setUnauthorizedHandler(null);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const generation = authGeneration.current;
      const session = readStoredSession();
      if (!session) {
        if (!cancelled) {
          setTelemetryUser(null);
          setUser(null);
          setLoading(false);
        }
        return;
      }

      const validated = await validateSession(session);
      if (cancelled) return;
      if (generation !== authGeneration.current || readStoredSession()?.token !== session.token) {
        setLoading(false);
        return;
      }

      if (validated) {
        persistSession({ ...session, user: validated });
        setTelemetryUser(validated.id);
        setUser(validated);
      } else {
        clearSession();
        setTelemetryUser(null);
        setUser(null);
      }
      setLoading(false);
    }

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const requestOtp = useCallback(async (phone: string, options?: OtpRequestOptions) => {
    try {
      const result = await sendOtp(phone, options);
      if (options?.signal?.aborted !== true && options?.isCurrentAttempt?.() !== false &&
          !acceptedRequests.current.has(result.requestId)) {
        acceptedRequests.current.add(result.requestId);
        track('otp_requested', { method: 'phone_otp' });
      }
      return result;
    } catch (error) {
      if (!options?.signal?.aborted && options?.isCurrentAttempt?.() !== false) reportOtpFailure('request', error);
      throw error;
    }
  }, []);

  const continueAsGuest = useCallback(() => {
    authGeneration.current += 1;
    clearSession();
    setTelemetryUser(null);
    // Intentionally in-memory only: this is a temporary way to preview the app
    // and guests return to sign-in after the app restarts.
    setUser(
      ensureUserAvatar({
        id: 'temporary-guest',
        phone: '',
        displayName: 'Guest',
      }),
    );
  }, []);

  const loginWithOtp = useCallback(
    async (phone: string, code: string, requestId: string, options?: OtpRequestOptions) => {
      const generation = ++authGeneration.current;
      const isCurrentAttempt = () => generation === authGeneration.current && options?.isCurrentAttempt?.() !== false;
      const session = await verifyOtp(phone, code, requestId, { ...options, isCurrentAttempt }).catch(error => {
        if (isCurrentAttempt() && !options?.signal?.aborted) reportOtpFailure('verify', error);
        throw error;
      });
      if (!isCurrentAttempt() || options?.signal?.aborted || readStoredSession()?.token !== session.token) {
        throw new Error('This sign-in attempt is no longer active.');
      }
      setTelemetryUser(session.user.id);
      if (!verifiedRequests.current.has(requestId) && typeof session.accountCreated === 'boolean') {
        verifiedRequests.current.add(requestId);
        track(session.accountCreated ? 'sign_up' : 'login', { method: 'phone_otp' });
      }
      setUser(session.user);
      return session.referral;
    },
    [],
  );

  const updateProfile = useCallback(async (input: ProfileUpdate) => {
    const expectedSession = readStoredSession();
    if (!expectedSession) throw new Error('Please sign in to edit your profile.');
    const updatedUser = await persistProfile(input);
    const currentSession = readStoredSession();
    if (
      !currentSession ||
      currentSession.user.id !== expectedSession.user.id ||
      currentSession.token !== expectedSession.token
    ) {
      throw new Error('Your account changed. Reopen Edit profile to try again.');
    }
    setUser(current => current?.id === expectedSession.user.id ? updatedUser : current);
    updateCachedPublisherAvatar(queryClient, { ...updatedUser, type: 'personal', avatarUrl: updatedUser.avatarUrl ?? null });
  }, [queryClient]);

  const claimUsername = useCallback(async (username: string) => {
    const expected = readStoredSession();
    if (!expected) throw new Error('Please sign in again.');
    const updated = await persistUsername(username);
    if (readStoredSession()?.token !== expected.token) throw new Error('Your account changed. Sign in again.');
    setUser(current => current?.id === updated.id ? updated : current);
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      requestOtp,
      loginWithOtp,
      continueAsGuest,
      logout,
      updateProfile,
      claimUsername,
    }),
    [user, loading, requestOtp, loginWithOtp, continueAsGuest, logout, updateProfile, claimUsername],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
