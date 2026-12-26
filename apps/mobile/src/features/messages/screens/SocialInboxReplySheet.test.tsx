import React from 'react';
import { Text, TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import type {
  SocialInboxReplyJob,
  SocialInboxReplyOptions,
} from '@anticlock/contracts/social-inbox';
import { ApiError } from '@/shared/api/client';
import { Button } from '@/shared/components/Button';
import { SocialInboxReplySheet } from './SocialInboxReplySheet';

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockOnChange = jest.fn();
jest.mock('@/shared/api/client', () => ({
  apiClient: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
  ApiError: class ApiError extends Error {
    constructor(code: number, _kind: string, message: string) {
      super(message);
      Object.assign(this, { status: code });
    }
  },
}));
jest.mock('@react-native-clipboard/clipboard', () => ({
  setString: jest.fn(),
}));
jest.mock('../groupChatClient', () => ({
  createGroupChatId: () => 'reply-job',
}));
jest.mock('../socialInbox', () => ({
  socialInboxLostAccess: (error: { status?: number } | null) =>
    error?.status === 403,
  socialPlatformName: { youtube: 'YouTube' },
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/shared/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@/shared/components/Button', () => {
  const { Text: Label } = require('react-native');
  return { Button: ({ title }: { title: string }) => <Label>{title}</Label> };
});

const options: SocialInboxReplyOptions = {
  commentId: 'original-comment',
  approvalToken: 'reviewed-options-token',
  original: {
    authorName: 'Viewer',
    text: 'Is my order ready?',
    updatedAt: '2026-12-01T12:00:00.000Z',
  },
  public: { eligible: true, sender: 'Test channel', maxLength: 200 },
  private: {
    eligible: true,
    sender: 'Test business',
    recipient: 'Verified shopper',
    maxLength: 200,
  },
  canCreateContactLink: false,
  jobs: [],
};
const partial: SocialInboxReplyJob = {
  id: 'reply-job',
  commentId: options.commentId,
  createdAt: '2026-12-01T12:00:00.000Z',
  public: { state: 'sent', message: null, canRetry: false },
  private: { state: 'failed', message: 'Delivery paused', canRetry: true },
};
const source = '/v1/social-inbox/businesses/test-business/threads/test-thread';
let tree: Renderer.ReactTestRenderer;
const button = (title: string) =>
  tree.root.findAllByType(Button).find(item => item.props.title === title);
const printed = () =>
  tree.root
    .findAllByType(Text)
    .flatMap(item => item.props.children)
    .join(' ')
    .replace(/\s+/g, ' ');
const radio = (index: number) =>
  tree.root.findAll(
    node =>
      node.props.accessibilityRole === 'radio' &&
      typeof node.props.onPress === 'function',
  )[index];

async function render() {
  await Renderer.act(async () => {
    tree = Renderer.create(
      <SocialInboxReplySheet
        businessId="test-business"
        threadId="test-thread"
        commentId={options.commentId}
        provider="youtube"
        active={false}
        close={jest.fn()}
        onChange={mockOnChange}
      />,
    );
  });
  expect(mockGet).toHaveBeenCalled();
  expect(printed()).toContain('Where to reply');
}

async function composeBoth() {
  Renderer.act(() => radio(2).props.onPress());
  const inputs = tree.root.findAllByType(TextInput);
  expect(inputs.map(input => input.props.accessibilityLabel)).toEqual([
    'Public reply on YouTube',
    'Private Knock message',
  ]);
  Renderer.act(() => inputs[0].props.onChangeText('Thanks for the question.'));
  expect(button('Review reply')?.props.disabled).toBe(true);
  Renderer.act(() =>
    inputs[1].props.onChangeText('Your pickup is available this afternoon.'),
  );
  Renderer.act(() => button('Review reply')?.props.onPress());
}

beforeEach(() => jest.resetAllMocks());
afterEach(() => Renderer.act(() => tree.unmount()));

test('reviews both audiences before sending and retries only a failed private delivery', async () => {
  mockGet.mockResolvedValue(options);
  mockPost.mockResolvedValueOnce(partial).mockResolvedValueOnce({
    ...partial,
    private: { state: 'queued', message: null, canRetry: false },
  });
  await render();
  await composeBoth();
  expect(printed()).toContain('Is my order ready?');
  expect(printed()).toContain('From Test channel');
  expect(printed()).toContain('To Verified shopper');
  expect(mockPost).not.toHaveBeenCalled();

  await Renderer.act(async () => button('Send both')?.props.onPress());
  expect(mockPost).toHaveBeenCalledWith(source + '/replies', {
    id: 'reply-job',
    commentId: 'original-comment',
    approvalToken: 'reviewed-options-token',
    publicText: 'Thanks for the question.',
    privateText: 'Your pickup is available this afternoon.',
    confirmed: true,
  });
  expect(printed()).toContain('Sent');
  expect(printed()).toContain('Failed');
  expect(button('Retry public reply')).toBeUndefined();
  await Renderer.act(async () =>
    button('Retry private message')?.props.onPress(),
  );
  expect(mockPost).toHaveBeenLastCalledWith(
    source + '/replies/reply-job/private/retry',
    {},
  );
  expect(mockOnChange).toHaveBeenCalledTimes(2);
});

test('disables Send both without an eligible private route and shows the server reason', async () => {
  mockGet.mockResolvedValue({
    ...options,
    private: { eligible: false, reason: 'The customer has not opted in.' },
  });
  await render();
  expect(radio(1).props.accessibilityState.disabled).toBe(true);
  expect(radio(2).props.accessibilityState.disabled).toBe(true);
  expect(printed()).toContain('The customer has not opted in.');
  expect(printed()).not.toContain('Verified shopper');
  expect(mockPost).not.toHaveBeenCalled();
});

test('uses the exact same confirmation after the API response is interrupted', async () => {
  mockGet.mockResolvedValueOnce(options).mockResolvedValue({ jobs: [] });
  mockPost
    .mockRejectedValueOnce(new Error('Connection lost'))
    .mockResolvedValueOnce(partial);
  await render();
  await composeBoth();
  await Renderer.act(async () => button('Send both')?.props.onPress());
  expect(button('Edit messages')).toBeUndefined();
  await Renderer.act(async () => button('Retry confirmation')?.props.onPress());
  expect(mockPost).toHaveBeenCalledTimes(2);
  expect(mockPost.mock.calls[0]).toEqual(mockPost.mock.calls[1]);
});

test('refreshes the original comment and requires a fresh review when approval is stale', async () => {
  mockGet
    .mockResolvedValueOnce(options)
    .mockResolvedValueOnce({ jobs: [] })
    .mockResolvedValueOnce({
      ...options,
      approvalToken: 'new-review-token',
      original: { ...options.original, text: 'Updated comment' },
    });
  mockPost.mockRejectedValueOnce(
    new ApiError(409, 'stale', 'Review the updated comment.'),
  );
  await render();
  await composeBoth();
  await Renderer.act(async () => button('Send both')?.props.onPress());
  expect(button('Review reply')).toBeDefined();
  expect(button('Retry confirmation')).toBeUndefined();
  expect(printed()).toContain('Updated comment');
  expect(mockPost).toHaveBeenCalledTimes(1);
  Renderer.act(() => button('Review reply')?.props.onPress());
  expect(printed()).toContain('Updated comment');
});
