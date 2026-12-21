import React from 'react';
import Renderer from 'react-test-renderer';
import Clipboard from '@react-native-clipboard/clipboard';
import { Linking, Text, TextInput } from 'react-native';
import { KnockShareSheet } from './KnockShareSheet';

const mockViewer = {
  id: '02a3b071-9f8d-4b70-94a7-992fd5897609',
  type: 'personal',
};
const mockTargetOne = {
  id: 'dd8745c3-2598-4e62-8651-a46568f82cce',
  type: 'personal',
};
const mockTargetTwo = {
  id: '67215ff3-3c42-4e93-a001-a290cdf1ea19',
  type: 'business',
};
const mockPost = jest.fn();
const mockTrack = jest.fn();
jest.mock('@/shared/analytics', () => ({ track: (...args: unknown[]) => mockTrack(...args) }));
const mockSearch = jest.fn(
  (_: string, __: unknown, options: { profiles?: unknown[] }) => ({
    data: {
      items: options.profiles
        ? []
        : [
            { ...mockTargetOne, displayName: 'Asha', handle: 'asha' },
            { ...mockTargetTwo, displayName: 'Studio', handle: null },
          ],
    },
  }),
);
jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: { setString: jest.fn() },
}));
jest.mock('@/shared/api/client', () => ({
  ApiError: class extends Error {},
  apiClient: { post: (...args: unknown[]) => mockPost(...args) },
}));
jest.mock('@/shared/api/profileSearch', () => ({
  useProfileSearch: (...args: Parameters<typeof mockSearch>) =>
    mockSearch(...args),
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('@/shared/components/IconButton', () => ({ IconButton: () => null }));
jest.mock('@/shared/components/Button', () => {
  const { Pressable: NativePressable } = require('react-native');
  return {
    Button: ({ title, onPress, disabled, loading }: any) => (
      <NativePressable
        accessibilityLabel={title}
        onPress={onPress}
        disabled={disabled || loading}
      />
    ),
  };
});
jest.mock('@/shared/components/SearchBar', () => {
  const { TextInput: NativeTextInput } = require('react-native');
  return {
    SearchBar: ({ placeholder, onChangeText }: any) => (
      <NativeTextInput
        accessibilityLabel={placeholder}
        onChangeText={onChangeText}
      />
    ),
  };
});
jest.mock('@/shared/context/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'account' } }),
}));
jest.mock('@/shared/providers/StreamChatProvider', () => ({
  useStreamChat: () => ({ isReady: false }),
}));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({
  ProfileAvatar: () => null,
}));
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({}) }));
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => true }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: any) => children,
}));
jest.mock('react-native/Libraries/Modal/Modal', () => ({
  __esModule: true,
  default: ({ children }: any) => children,
}));
jest.mock('../groupInbox', () => ({
  useGroupInbox: () => ({ viewer: mockViewer }),
}));
jest.mock('../groupChatClient', () => ({
  createGroupChatId: () => 'test-request',
}));
jest.mock('./GroupChatUI', () => ({ GroupAvatar: () => null }));

it('preserves a selected caption and retries only failed recipients under the same request ID', async () => {
  const onClose = jest.fn();
  const onShared = jest.fn();
  const item = {
    kind: 'clip' as const,
    id: 'e560cbc5-e8a4-49af-aed6-181e49dcffae',
  };
  const asha = { kind: 'profile', profile: mockTargetOne };
  const studio = { kind: 'profile', profile: mockTargetTwo };
  mockPost
    .mockResolvedValueOnce({
      results: [
        { recipient: asha, status: 'sent', messageId: 'one' },
        {
          recipient: studio,
          status: 'failed',
          message: 'Try again later',
          retryable: true,
        },
      ],
    })
    .mockResolvedValueOnce({
      results: [{ recipient: studio, status: 'sent', messageId: 'two' }],
    });

  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(
      <KnockShareSheet item={item} engagementSurface="clips" onClose={onClose} onShared={onShared} />,
    );
  });
  const button = (label: string) =>
    tree.root.findAll(
      node =>
        node.props.accessibilityLabel === label &&
        typeof node.props.onPress === 'function',
    )[0]!;
  const visibleText = (value: string) =>
    tree.root.findAllByType(Text).some(node => node.props.children === value);
  try {
    expect(button('Send')).toBeUndefined();
    expect(button('WhatsApp')).toBeUndefined();
    expect(button('Copy link')).toBeUndefined();
    expect(button('More apps')).toBeUndefined();
    expect(mockSearch).toHaveBeenCalledWith(
      '',
      mockViewer,
      expect.objectContaining({ purpose: 'direct' }),
    );
    Renderer.act(() => {
      button('Asha').props.onPress();
      button('Studio').props.onPress();
    });
    Renderer.act(() => {
      tree.root
        .findAllByType(TextInput)
        .find(
          node => node.props.accessibilityLabel === 'Add an optional message',
        )!
        .props.onChangeText(' Have a look ');
    });
    expect(button('Asha').props.accessibilityState.checked).toBe(true);
    await Renderer.act(async () => {
      const press = button('Send').props.onPress;
      press();
      press();
    });
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost).toHaveBeenNthCalledWith(
      1,
      '/v1/messages/sharing/content',
      {
        item,
        viewerProfile: mockViewer,
        requestId: 'test-request',
        caption: 'Have a look',
        recipients: [asha, studio],
      },
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(visibleText('Could not send to')).toBe(true);
    expect(visibleText('Try again later')).toBe(true);
    expect(visibleText('Asha')).toBe(false);
    expect(button('Done')).toBeUndefined();
    await Renderer.act(async () =>
      button('Retry failed sends').props.onPress(),
    );
    expect(mockPost).toHaveBeenNthCalledWith(
      2,
      '/v1/messages/sharing/content',
      {
        item,
        viewerProfile: mockViewer,
        requestId: 'test-request',
        caption: 'Have a look',
        recipients: [studio],
      },
    );
    expect(onShared).toHaveBeenCalledTimes(1);
    expect(mockTrack.mock.calls).toEqual([['content_engagement', { content_type: 'clip', surface: 'clips', action: 'share' }]]);
    expect(onClose).toHaveBeenCalledTimes(1);
  } finally {
    Renderer.act(() => tree.unmount());
  }
});

it('dismisses sharing immediately when the first send succeeds', async () => {
  const onClose = jest.fn();
  const onShared = jest.fn();
  mockPost.mockResolvedValueOnce({
    results: [{
      recipient: { kind: 'profile', profile: mockTargetOne },
      status: 'sent',
      messageId: 'one',
    }],
  });
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(
      <KnockShareSheet
        item={{ kind: 'clip', id: 'e560cbc5-e8a4-49af-aed6-181e49dcffae' }}
        onClose={onClose}
        onShared={onShared}
      />,
    );
  });
  const button = (label: string) =>
    tree.root.findAll(node =>
      node.props.accessibilityLabel === label &&
      typeof node.props.onPress === 'function',
    )[0]!;
  try {
    Renderer.act(() => button('Asha').props.onPress());
    await Renderer.act(async () => button('Send').props.onPress());
    expect(onShared).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(button('Done')).toBeUndefined();
  } finally {
    Renderer.act(() => tree.unmount());
  }
});

it('keeps Knock recipients and public destinations on the same sheet, with an app chooser fallback', async () => {
  const link =
    'https://anticlock.online/reels/e560cbc5-e8a4-49af-aed6-181e49dcffae';
  const onClose = jest.fn();
  const share = jest.fn().mockResolvedValue(undefined);
  const openURL = jest
    .spyOn(Linking, 'openURL')
    .mockRejectedValueOnce(new Error('WhatsApp unavailable'));
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(
      <KnockShareSheet
        item={{ kind: 'clip', id: 'e560cbc5-e8a4-49af-aed6-181e49dcffae' }}
        shareLink={link}
        onClose={onClose}
        onShareExternally={share}
      />,
    );
  });
  const action = (label: string) =>
    tree.root.findAll(
      node =>
        node.props.accessibilityLabel === label &&
        typeof node.props.onPress === 'function',
    )[0];
  try {
    expect(action('Asha')).toBeDefined();
    expect(action('More apps')).toBeDefined();
    await Renderer.act(async () => action('Copy link').props.onPress());
    expect(Clipboard.setString).toHaveBeenCalledWith(link);
    expect(onClose).not.toHaveBeenCalled();
    await Renderer.act(async () => action('WhatsApp').props.onPress());
    expect(openURL).toHaveBeenCalledWith(
      `whatsapp://send?text=${encodeURIComponent(link)}`,
    );
    expect(share).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  } finally {
    openURL.mockRestore();
    Renderer.act(() => tree.unmount());
  }
});
