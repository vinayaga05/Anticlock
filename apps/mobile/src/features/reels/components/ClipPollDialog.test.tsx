import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api/client';
import { PressableScale } from '@/shared/components/PressableScale';
import { ClipPollDialog } from './ClipPollDialog';

jest.mock('@/shared/api/client', () => ({ apiRequest: jest.fn(), getApiToken: () => 'token' }));
jest.mock('@/shared/services/auth/authService', () => ({ readStoredSession: () => ({ user: { id: 'account' } }) }));
jest.mock('@/shared/components/GlassSurface', () => ({ GlassBackdrop: () => null }));
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/IconButton', () => ({ IconButton: () => null }));
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('react-native-safe-area-context', () => require('@/test/componentMocks').safeAreaModule);
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);

it('loads a poll for the active profile and can cast and retract a vote', async () => {
  jest.useFakeTimers();
  const request = jest.mocked(apiRequest);
  request
    .mockResolvedValueOnce({ counts: [3, 2], viewerChoice: null })
    .mockResolvedValueOnce({ counts: [3, 3], viewerChoice: 1 })
    .mockResolvedValueOnce({ counts: [3, 2], viewerChoice: null });
  const client = new QueryClient();
  const path = '/v1/content/posts/clip/poll?viewerProfileType=business&viewerProfileId=publisher';
  let tree!: Renderer.ReactTestRenderer;
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    jest.advanceTimersByTime(1);
  };
  const choice = (label: string) => tree.root.findAllByType(PressableScale)
    .find(node => node.props.accessibilityLabel === label)!;
  try {
    await act(async () => {
      tree = Renderer.create(
        <QueryClientProvider client={client}>
          <ClipPollDialog postId="clip" viewer={{ id: 'publisher', type: 'business' }}
            poll={{ question: 'Pick a colour', options: ['Blue', 'Orange'] }} onClose={jest.fn()} />
        </QueryClientProvider>,
      );
      await settle();
    });
    await act(settle);
    expect(request).toHaveBeenCalledWith(path, expect.objectContaining({ signal: expect.anything() }));
    expect(choice('Orange, 2 votes').props.accessibilityState.selected).toBe(false);
    await act(async () => { choice('Orange, 2 votes').props.onPress(); await settle(); });
    expect(request).toHaveBeenNthCalledWith(2, path, { method: 'PUT', body: '{"choice":1}' });
    expect(choice('Orange, 3 votes').props.accessibilityState.selected).toBe(true);
    await act(async () => { choice('Orange, 3 votes').props.onPress(); await settle(); });
    expect(request).toHaveBeenNthCalledWith(3, path, { method: 'PUT', body: '{"choice":null}' });
    expect(choice('Orange, 2 votes').props.accessibilityState.selected).toBe(false);
  } finally {
    act(() => tree?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});
