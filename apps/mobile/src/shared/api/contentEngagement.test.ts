jest.mock('./client', () => ({
  apiRequest: jest.fn(),
  getApiToken: jest.fn(() => 'token'),
}));
jest.mock('./config', () => ({ isApiEnabled: true }));

import { apiRequest } from './client';
import {
  createContentComment,
  fetchContentComments,
  fetchContentPostLike,
  recordContentClipView,
  recordContentFlashView,
  setContentClipLike,
} from './contentEngagement';

const request = apiRequest as jest.MockedFunction<typeof apiRequest>;
const business = {
  id: '1da5338f-b16c-48fd-b8e5-c552c4b84860',
  type: 'business' as const,
};

describe('content engagement API', () => {
  beforeEach(() => request.mockReset());

  it('sends the active business profile when setting a like', async () => {
    request.mockResolvedValue({
      data: { liked: true, changed: true, likeCount: 4 },
    });

    await setContentClipLike('post/id', true, business);

    expect(request).toHaveBeenCalledWith(
      `/v1/content/posts/post%2Fid/like?viewerProfileId=${business.id}&viewerProfileType=business`,
      { method: 'PUT', body: JSON.stringify({ liked: true }) },
    );
  });

  it('records Flash and Clip exposures against the same post counter with distinct eligibility', async () => {
    const event = { eventId: 'event-1', watchedMs: 2_000 };
    request.mockResolvedValue({ data: { recorded: true, viewCount: 8 } });

    await expect(recordContentFlashView('post/id', event, business)).resolves.toEqual({
      recorded: true, viewCount: 8,
    });
    await recordContentClipView('post/id', event);

    expect(request).toHaveBeenNthCalledWith(1,
      `/v1/content/posts/post%2Fid/view-events?viewerProfileId=${business.id}&viewerProfileType=business`,
      { method: 'POST', body: JSON.stringify({ ...event, surface: 'flash' }) },
    );
    expect(request).toHaveBeenNthCalledWith(2, '/v1/content/posts/post%2Fid/view-events',
      { method: 'POST', body: JSON.stringify(event) },
    );
  });

  it('loads comments using the same viewer profile as the feed', async () => {
    request.mockResolvedValue({ items: [] });

    await fetchContentComments('post-1', business);

    expect(request).toHaveBeenCalledWith(
      `/v1/content/posts/post-1/comments?viewerProfileId=${business.id}&viewerProfileType=business`,
    );
  });

  it('reads the authoritative reaction for the active profile after an uncertain write', async () => {
    request.mockResolvedValue({ post: { viewerHasLiked: true, likeCount: 9 } });
    await expect(fetchContentPostLike('post/id', business)).resolves.toEqual({ liked: true, likeCount: 9 });
    expect(request).toHaveBeenCalledWith(`/v1/content/posts/post%2Fid?viewerProfileId=${business.id}&viewerProfileType=business`);
  });

  it('records a story view with the selected profile', async () => {
    request.mockResolvedValue({ data: { recorded: true, viewCount: 1 } });
    const event = { eventId: 'event-1', watchedMs: 2000 };
    await expect(recordContentFlashView('story-1', event, business, 'story')).resolves.toEqual({ recorded: true, viewCount: 1 });
    expect(request).toHaveBeenCalledWith(
      `/v1/content/posts/story-1/view-events?viewerProfileId=${business.id}&viewerProfileType=business`,
      { method: 'POST', body: JSON.stringify({ ...event, surface: 'story' }) },
    );
  });

  it('publishes a comment as the selected business', async () => {
    request.mockResolvedValue({ comment: null });

    await createContentComment('post-1', 'Looks good', business);

    expect(request).toHaveBeenCalledWith('/v1/content/posts/post-1/comments', {
      method: 'POST',
      body: JSON.stringify({
        body: 'Looks good',
        publisherProfileId: business.id,
        publisherProfileType: business.type,
      }),
    });
  });
});
