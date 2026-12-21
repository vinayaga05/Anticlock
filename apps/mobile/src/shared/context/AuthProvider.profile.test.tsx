import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { AuthProvider, useAuth } from './AuthProvider';

let mockStored: any;
const mockSave = jest.fn();
const mockLogout = jest.fn();
const mockOtpSend = jest.fn();
const mockTrack = jest.fn();
let mockAccountCreated: boolean | undefined;
const first = { id: 'first-user', phone: '+919000000001', displayName: 'First user' };
const second = { id: 'second-user', phone: '+919000000002', displayName: 'Second user' };
const session = (user = first, token = 'first-token') => ({ user, token, expiresAt: '2099-01-01T00:00:00Z' });
jest.mock('@/shared/services/auth/authService', () => ({
  readStoredSession: () => mockStored,
  validateSession: async () => mockStored?.user ?? null,
  persistSession: (value: any) => { mockStored = value; },
  clearSession: () => { mockStored = null; },
  logoutRemote: () => mockLogout(), sendOtp: (...args: unknown[]) => mockOtpSend(...args),
  verifyOtp: async () => {
    mockStored = { ...session(second, 'second-token'), accountCreated: mockAccountCreated };
    return mockStored;
  },
  updateProfile: (...args: any[]) => mockSave(...args),
}));
jest.mock('@/shared/api/client', () => ({ setUnauthorizedHandler: jest.fn() }));
jest.mock('@/shared/analytics', () => ({
  track: (...args: unknown[]) => mockTrack(...args),
  setTelemetryUser: jest.fn(),
}));
let current: ReturnType<typeof useAuth>;
function Probe() { current = useAuth(); return null; }
let renderer: ReactTestRenderer.ReactTestRenderer;
let queryClient: QueryClient;
beforeEach(async () => {
  queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  mockStored = session(); mockSave.mockReset(); mockLogout.mockReset().mockResolvedValue(undefined);
  mockAccountCreated = undefined;
  mockOtpSend.mockReset();
  mockTrack.mockClear();
  await ReactTestRenderer.act(async () => { renderer = ReactTestRenderer.create(<QueryClientProvider client={queryClient}><AuthProvider><Probe /></AuthProvider></QueryClientProvider>); });
});

test('logout clears local access immediately and its delayed response cannot clear a new login', async () => {
  let finish!: () => void;
  mockLogout.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
  let result!: Promise<void>;
  ReactTestRenderer.act(() => { result = current.logout(); });
  expect(current.user).toBeNull(); expect(mockStored).toBeNull();
  await ReactTestRenderer.act(async () => { await current.loginWithOtp(second.phone, '654321', 'new-request'); });
  expect(current.user?.id).toBe(second.id);
  await ReactTestRenderer.act(async () => { finish(); await result; });
  expect(current.user?.id).toBe(second.id); expect(mockStored.token).toBe('second-token');
});
afterEach(() => { ReactTestRenderer.act(() => renderer.unmount()); queryClient.clear(); });

test('tracks accepted OTP challenges and verifies signup versus login once per challenge', async () => {
  mockOtpSend.mockResolvedValueOnce({ requestId: 'new-account' })
    .mockResolvedValueOnce({ requestId: 'returning-account' })
    .mockResolvedValueOnce({ requestId: 'new-account' });
  await ReactTestRenderer.act(async () => {
    await current.requestOtp(second.phone);
    await current.requestOtp(second.phone);
    await current.requestOtp(second.phone);
    mockAccountCreated = true;
    await current.loginWithOtp(second.phone, '123456', 'new-account');
    mockAccountCreated = false;
    await current.loginWithOtp(second.phone, '123456', 'returning-account');
    await current.loginWithOtp(second.phone, '123456', 'new-account');
  });
  expect(mockTrack.mock.calls).toEqual(['otp_requested', 'otp_requested', 'sign_up', 'login']
    .map(event => [event, { method: 'phone_otp' }]));
});

test.each(['logout', 'different-account'])('the auth context ignores a late save after %s', async change => {
  let resolve!: (value: any) => void;
  mockSave.mockReturnValue(new Promise(yes => { resolve = yes; }));
  let result!: Promise<void>;
  ReactTestRenderer.act(() => { result = current.updateProfile({ displayName: 'Updated first', avatarUrl: null, bio: null, location: null, website: null }); });
  await ReactTestRenderer.act(async () => {
    if (change === 'logout') await current.logout();
    else await current.loginWithOtp('+919000000002', '123456', 'request');
  });
  const expected = current.user;
  await ReactTestRenderer.act(async () => {
    resolve({ ...first, displayName: 'Late first response' });
    await expect(result).rejects.toThrow('account changed');
  });
  expect(current.user).toBe(expected);
  expect(current.user?.id ?? null).toBe(change === 'logout' ? null : second.id);
});


test('a saved photo immediately updates old Clips publisher cards without replacing their video', async () => {
  const clip = { id: 'clip', author: first.displayName, authorProfile: { type: 'user', id: first.id }, authorAvatarUrl: 'old', videoUrl: 'same-signed-video' };
  queryClient.setQueryData(['reels', 'feed'], { pages: [{ items: [clip] }] });
  mockSave.mockResolvedValue({ ...first, avatarUrl: 'https://cdn/new.jpg' });
  await ReactTestRenderer.act(async () => { await current.updateProfile({ avatarUrl: 'https://cdn/new.jpg' } as any); });
  const result = queryClient.getQueryData<any>(['reels', 'feed']).pages[0].items[0];
  expect(result.authorAvatarUrl).toBe('https://cdn/new.jpg');
  expect(result.videoUrl).toBe(clip.videoUrl);
});
