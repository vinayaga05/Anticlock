import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client';
import {
  usePublishContentMutation,
  uploadContentMedia,
} from './publishingHooks';

jest.mock('@tanstack/react-query', () => ({
  useMutation: jest.fn(options => options),
  useQuery: jest.fn(),
  useQueryClient: jest.fn(),
}));
jest.mock('./client', () => ({
  apiRequest: jest.fn(),
  getApiToken: () => 'local-test-token',
  ApiError: class extends Error {},
}));
jest.mock('./config', () => ({
  isApiEnabled: true,
  getApiBaseUrl: () => 'https://test.invalid',
}));
jest.mock('@/shared/services/auth/authService', () => ({
  readStoredSession: () => ({ token: 'local-test-token' }),
}));
jest.mock('@/shared/publishing/publisherSelectionStorage', () => ({
  publisherSelectionStore: {
    loadDraft: () => undefined,
    saveDraft: jest.fn(),
    clearDraft: jest.fn(),
  },
}));
const identity = {
  id: 'personal-profile',
  type: 'user' as const,
  name: 'Person',
  avatarUrl: null,
};
const input = {
  format: 'story' as const,
  mediaType: 'text' as const,
  caption: 'A moment',
  visibility: 'public' as const,
  identity,
};
const options = () => (useMutation as jest.Mock).mock.calls.at(-1)[0];
beforeEach(() => jest.clearAllMocks());
test('acknowledged story publication returns while the tray refresh remains pending', async () => {
  const invalidateQueries = jest.fn(() => new Promise(() => {}));
  (useQueryClient as jest.Mock).mockReturnValue({ invalidateQueries });
  (apiRequest as jest.Mock).mockImplementation(async path =>
    path === '/v1/content/drafts'
      ? {
          draft: {
            id: 'draft-1',
            publisherProfileId: identity.id,
            publisherProfileType: 'personal',
          },
        }
      : path.endsWith('/publish')
      ? { post: { id: 'story-1', format: 'story', contentStatus: 'published' } }
      : { draft: { id: 'draft-1' } },
  );
  usePublishContentMutation();
  const result = await options().mutationFn(input);
  expect(result.post.id).toBe('story-1');
  expect(options().onSuccess(result, input)).toBeUndefined();
  expect(invalidateQueries).toHaveBeenCalledWith({
    queryKey: ['content', 'posts', 'story'],
  });
});

test.each(['PUT', 'POST'])(
  'native %s story uploads have a deadline and release the composer on timeout',
  async method => {
    (apiRequest as jest.Mock).mockResolvedValue({
      upload: {
        mediaId: 'media-1',
        sessionId: 'upload-1',
        uploadUrl: 'https://upload.test.invalid/file',
        headers: {},
        method,
      },
    });
    const original = global.XMLHttpRequest;
    let request: any;
    global.XMLHttpRequest = jest.fn(
      () =>
        (request = {
          open: jest.fn(),
          setRequestHeader: jest.fn(),
          send: jest.fn(),
          upload: {},
        }),
    ) as any;
    try {
      const pending = uploadContentMedia(
        identity,
        {
          kind: 'image',
          filename: 'moment.jpg',
          contentType: 'image/jpeg',
          byteSize: 1200,
          localUri: 'file:///moment.jpg',
        },
        'public',
        'draft-1',
      );
      for (let i = 0; i < 4; i++) await Promise.resolve();
      expect(request.timeout).toBe(120_000);
      request.ontimeout();
      await expect(pending).rejects.toThrow('Upload timed out');
      expect(apiRequest).toHaveBeenCalledTimes(1);
    } finally {
      global.XMLHttpRequest = original;
    }
  },
);
