import {
  mapApiFlashPost,
  mapApiStoriesToUserStories,
  relativeTimeLabel,
  type ApiContentPost,
} from './contentPostMappers';

const now = Date.parse('2026-10-08T12:00:00.000Z');
const business = {
  id: '22222222-2222-4222-8222-222222222222',
  type: 'business' as const,
  displayName: 'Lotus Yoga',
  handle: 'lotusyoga',
  avatarUrl: 'https://cdn.example/logo.png',
  verified: true,
  businessCategory: 'Yoga Studio',
};

function post(overrides: Partial<ApiContentPost>): ApiContentPost {
  return {
    id: 'p1',
    format: 'flash',
    mediaType: 'image',
    caption: 'Morning class',
    mediaIds: ['m1'],
    media: [{ id: 'm1', kind: 'image', url: 'https://cdn.example/a.jpg' }],
    thumbnailMediaId: null,
    posterUrl: null,
    visibility: 'public',
    publisherProfileId: business.id,
    publisherProfileType: 'business',
    publisher: business,
    // Legacy author block mirrors the publisher, never the owner user.
    author: {
      type: 'provider',
      id: business.id,
      name: business.displayName,
      avatarUrl: business.avatarUrl,
    },
    likeCount: 3,
    commentCount: 1,
    shareCount: 0,
    viewerHasLiked: true,
    viewerCanManage: false,
    createdAt: '2026-10-08T10:00:00.000Z',
    publishedAt: '2026-10-08T10:00:00.000Z',
    expiresAt: null,
    ...overrides,
  };
}

describe('mapApiFlashPost', () => {
  it('shows the business publisher as the author', () => {
    const mapped = mapApiFlashPost(post({}), now);
    expect(mapped.author).toMatchObject({
      id: business.id,
      name: 'Lotus Yoga',
      avatarUrl: business.avatarUrl,
      isProvider: true,
      profileType: 'business',
      businessCategory: 'Yoga Studio',
    });
    expect(mapped.source).toBe('api');
    expect(mapped.publisherProfileType).toBe('business');
    expect(mapped.viewerReaction).toBe('like');
    expect(mapped.reactionCounts.like).toBe(3);
    expect(mapped.media[0]).toMatchObject({
      type: 'image',
      url: 'https://cdn.example/a.jpg',
    });
    expect(mapped.timeLabel).toBe('2h');
  });

  it('maps text posts without media', () => {
    const mapped = mapApiFlashPost(
      post({ mediaType: 'text', media: [], mediaIds: [] }),
      now,
    );
    expect(mapped.media).toEqual([]);
    expect(mapped.text).toBe('Morning class');
  });

  it('maps the dimensions of Flash photos and videos for feed sizing', () => {
    const mapped = mapApiFlashPost(
      post({
        media: [
          {
            id: 'photo',
            kind: 'image',
            url: 'https://cdn.example/a.jpg',
            width: 900,
            height: 1600,
          },
          {
            id: 'video',
            kind: 'video',
            url: 'https://cdn.example/b.mp4',
            width: 1920,
            height: 1080,
          },
          { id: 'old', kind: 'image', url: 'https://cdn.example/c.jpg' },
        ],
      }),
      now,
    );
    expect(mapped.media.map(item => item.aspectRatio)).toEqual([
      9 / 16,
      16 / 9,
      undefined,
    ]);
  });

  it('keeps audio attachments playable instead of treating them as images', () => {
    const mapped = mapApiFlashPost(
      post({
        media: [{ id: 'audio1', kind: 'audio', url: 'https://cdn.example/voice.m4a' }],
      }),
      now,
    );
    expect(mapped.media[0]).toMatchObject({
      id: 'audio1',
      type: 'audio',
      url: 'https://cdn.example/voice.m4a',
    });
  });

  it('puts a followed publisher into the Following feed only', () => {
    const following = mapApiFlashPost(
      post({
        relationship: { isFollowing: true } as ApiContentPost['relationship'],
      }),
      now,
    );
    const notFollowing = mapApiFlashPost(
      post({
        relationship: { isFollowing: false } as ApiContentPost['relationship'],
      }),
      now,
    );

    expect(following.feedTabs).toContain('following');
    expect(notFollowing.feedTabs).not.toContain('following');
  });
});

describe('mapApiStoriesToUserStories', () => {
  it('groups live stories per publisher and drops expired ones', () => {
    const stories = mapApiStoriesToUserStories(
      [
        post({
          id: 's2',
          format: 'story',
          publishedAt: '2026-10-08T11:00:00.000Z',
          expiresAt: '2026-10-09T11:00:00.000Z',
        }),
        post({
          id: 's1',
          format: 'story',
          publishedAt: '2026-10-08T09:00:00.000Z',
          expiresAt: '2026-10-09T09:00:00.000Z',
        }),
        post({
          id: 'old',
          format: 'story',
          expiresAt: '2026-10-08T11:59:00.000Z',
        }),
      ],
      now,
    );
    expect(stories).toHaveLength(1);
    expect(stories[0]!.authorId).toBe(business.id);
    expect(stories[0]!.author.name).toBe('Lotus Yoga');
    expect(stories[0]!.source).toBe('api');
    expect(stories[0]!.items.map(item => item.id)).toEqual(['s1', 's2']);
    expect(stories[0]!.items[0]!.mediaUrl).toBe('https://cdn.example/a.jpg');
  });
});

describe('relativeTimeLabel', () => {
  it('formats recent times compactly', () => {
    expect(relativeTimeLabel('2026-10-08T11:59:30.000Z', now)).toBe('now');
    expect(relativeTimeLabel('2026-10-08T11:15:00.000Z', now)).toBe('45m');
    expect(relativeTimeLabel('2026-10-05T12:00:00.000Z', now)).toBe('3d');
  });
});

describe('Story canvas and lifecycle mapping', () => {
  it('preserves published media overlays, location and actual video duration', () => {
    const [story] = mapApiStoriesToUserStories(
      [
        post({
          format: 'story',
          mediaType: 'video',
          caption: 'Little moments',
          media: [
            {
              id: 'v1',
              kind: 'video',
              url: 'https://cdn.example/a.mp4',
              durationMs: 12_000,
            },
          ],
          storyStyle: {
            textX: 0.4,
            textY: 0.3,
            textColor: '#ffffff',
            textScale: 1.5,
            sticker: '✨',
          },
          location: { name: 'Pondicherry' },
          viewerCanManage: true,
          viewerHasLiked: true,
          expiresAt: '2026-10-09T10:00:00.000Z',
        }),
      ],
      now,
    );
    expect(story?.items[0]).toMatchObject({
      type: 'video',
      textContent: 'Little moments',
      durationMs: 12_000,
      locationName: 'Pondicherry',
      viewerCanManage: true,
      viewerHasLiked: true,
      storyStyle: { textX: 0.4, textY: 0.3, sticker: '✨' },
    });
  });

  it('drops old legacy stories without expiry, invalid expiry and unpublished stories', () => {
    const stories = mapApiStoriesToUserStories(
      [
        post({
          id: 'old',
          format: 'story',
          publishedAt: '2026-10-06T10:00:00.000Z',
          expiresAt: null,
        }),
        post({ id: 'invalid', format: 'story', expiresAt: 'bad-date' }),
        post({
          id: 'review',
          format: 'story',
          contentStatus: 'pending_review',
          expiresAt: '2026-10-09T10:00:00.000Z',
        }),
      ],
      now,
    );
    expect(stories).toEqual([]);
  });
});
