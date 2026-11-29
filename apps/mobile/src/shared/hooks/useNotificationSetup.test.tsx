import React from 'react';
import Renderer from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useNotificationSetup } from './useNotificationSetup';
import * as service from '../services/notificationService';
import { apiRequest, ApiError } from '../api/client';
import { readStoredSession } from '../services/auth/authService';
import { navigateFromNotification } from '@/shared/navigation/rootNavigation';

jest.mock('../api/config', () => ({ isApiEnabled: true }));
jest.mock('../api/client', () => ({ apiRequest: jest.fn(), ApiError: class extends Error {
  status: number;
  constructor(mockStatus: number) { super(); this.status = mockStatus; }
} }));
jest.mock('../services/auth/authService', () => ({ readStoredSession: jest.fn() }));
jest.mock('../services/storage', () => ({ storage: { getString: jest.fn(), set: jest.fn() } }));
jest.mock('../services/notificationService', () => ({
  addNotificationPermissionListener: jest.fn(() => jest.fn()),
  checkNotificationPermission: jest.fn(),
  requestNotificationPermission: jest.fn(),
  getDeviceToken: jest.fn(),
  setForegroundNotificationHandler: jest.fn(() => jest.fn()),
  setBackgroundNotificationHandler: jest.fn(() => jest.fn()),
  setTokenRefreshHandler: jest.fn(() => jest.fn()),
}));
jest.mock('@/shared/navigation/rootNavigation', () => ({
  navigateFromNotification: jest.fn(() => true),
  rootNavigationRef: { isReady: () => true, addListener: () => jest.fn() },
}));

const notifications = jest.mocked(service);
const request = jest.mocked(apiRequest);
const readSession = jest.mocked(readStoredSession);
const id = '11111111-1111-4111-8111-111111111111';
let renderer: Renderer.ReactTestRenderer;
let queryClient: QueryClient;

function Probe({ user, ready }: { user?: string; ready: boolean }) {
  useNotificationSetup(user, ready);
  return null;
}

function render(user?: string, ready = false) {
  const app = <QueryClientProvider client={queryClient}><Probe user={user} ready={ready} /></QueryClientProvider>;
  return Renderer.act(async () => {
    if (renderer) renderer.update(app);
    else renderer = Renderer.create(app);
  });
}

function signIn(user: string) {
  readSession.mockReturnValue({ user: { id: user }, token: 'token-' + user } as ReturnType<typeof readStoredSession>);
}

function tap() {
  return Renderer.act(async () => notifications.setBackgroundNotificationHandler.mock.calls[0][0]({ notificationId: id }));
}

beforeEach(() => {
  jest.clearAllMocks();
  queryClient = new QueryClient();
  readSession.mockReturnValue(null);
  request.mockResolvedValue({});
  notifications.requestNotificationPermission.mockResolvedValue(true);
  notifications.checkNotificationPermission.mockResolvedValue(true);
  notifications.getDeviceToken.mockResolvedValue('fcm-token');
});

afterEach(() => {
  Renderer.act(() => renderer?.unmount());
  renderer = undefined as unknown as Renderer.ReactTestRenderer;
  queryClient.clear();
});

it('holds a cold-start tap through sign-in and onboarding, then loads and marks the owned record', async () => {
  await render();
  await tap();
  signIn('owner');
  await render('owner');
  expect(request).not.toHaveBeenCalledWith(`/v1/notifications/${id}`);
  expect(request).toHaveBeenCalledWith('/v1/devices', expect.anything());

  request.mockImplementation(async path => path === `/v1/notifications/${id}`
    ? { type: 'new_message', data: { channelId: 'chat-1' } } as never
    : {} as never);
  await render('owner', true);
  expect(navigateFromNotification).toHaveBeenCalledWith({ type: 'new_message', channelId: 'chat-1' }, true);
  expect(request).toHaveBeenCalledWith(`/v1/notifications/${id}/read`, { method: 'POST' });
});

it('ignores an unowned notification and does not mark it read', async () => {
  signIn('other');
  await render('other', true);
  request.mockRejectedValueOnce(new ApiError(404, 'not_found', 'Missing'));
  await tap();
  expect(navigateFromNotification).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalledWith(`/v1/notifications/${id}/read`, expect.anything());
});

it('does not register a token resolved after the account signs out', async () => {
  signIn('owner');
  let resolve!: (token: string) => void;
  notifications.getDeviceToken.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await render('owner', true);
  readSession.mockReturnValue(null);
  await render();
  await Renderer.act(async () => resolve('stale'));
  expect(request).not.toHaveBeenCalled();
});

it('registers once across ordinary renders and updates the token on rotation', async () => {
  signIn('owner');
  await render('owner', true);
  await render('owner', true);
  expect(request).toHaveBeenCalledTimes(1);
  await Renderer.act(async () => notifications.setTokenRefreshHandler.mock.calls[0][0]('rotated'));
  expect(request).toHaveBeenLastCalledWith('/v1/devices', {
    method: 'POST',
    body: JSON.stringify({ token: 'rotated', platform: 'ios' }),
  });
});
