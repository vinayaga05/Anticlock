jest.mock('@/shared/api/contentEngagement', () => ({
  createContentComment: jest.fn(),
  fetchContentComments: jest.fn(),
  setContentPostLike: jest.fn(),
  setContentCommentLike: jest.fn(),
}));

import {
  createContentComment,
  fetchContentComments,
  setContentCommentLike,
} from '@/shared/api/contentEngagement';
import { useEngagementStore } from './engagementRepository';
import { seedFlashPosts } from '@/shared/data/flash/posts';

const createComment = createContentComment as jest.MockedFunction<
  typeof createContentComment
>;
const fetchComments = fetchContentComments as jest.MockedFunction<
  typeof fetchContentComments
>;

const postId = '5ffea844-f7b8-485a-841c-a53ccf59ac95';
const business = {
  id: '1da5338f-b16c-48fd-b8e5-c552c4b84860',
  type: 'business' as const,
  name: 'Lotus Studio',
  avatarUrl: 'https://cdn.example.com/lotus.jpg',
};
const serverComment = {
  id: 'd14c2304-8d8b-4ead-8adb-d762b8fe2c42',
  postId,
  body: 'Great clip',
  likeCount: 2,
  viewerHasLiked: false,
  publisherProfileId: business.id,
  publisherProfileType: business.type,
  publisher: {
    id: business.id,
    type: business.type,
    displayName: business.name,
    handle: 'lotus',
    avatarUrl: business.avatarUrl,
    verified: false,
  },
  createdAt: '2026-10-25T05:30:00.000Z',
};

describe('server-backed Clip comments', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useEngagementStore.setState({ comments: [], commentCounts: {} });
  });

  it('loads Clip comments even though Clips are not Flash store posts', async () => {
    fetchComments.mockResolvedValue([serverComment]);

    await useEngagementStore
      .getState()
      .syncApiComments(postId, business, true);

    expect(fetchComments).toHaveBeenCalledWith(postId, business);
    expect(useEngagementStore.getState().getComments(postId)).toEqual([
      expect.objectContaining({
        id: serverComment.id,
        text: serverComment.body,
        isOwn: true,
      }),
    ]);
  });

  it('restores the server like and count after comments are reopened', async () => {
    fetchComments.mockResolvedValue([{ ...serverComment, viewerHasLiked: true, likeCount: 3 }]);
    await useEngagementStore.getState().syncApiComments(postId, business, true);
    expect(useEngagementStore.getState().getComments(postId)[0]).toMatchObject({ liked: true, likeCount: 3 });
  });

  it('saves a like and retains it when a stale comments request finishes', async () => {
    const comment = { ...serverComment, id: '11111111-1111-4111-8111-111111111111' };
    fetchComments.mockResolvedValue([comment]);
    await useEngagementStore.getState().syncApiComments(postId, business, true);
    let receive!: (comments: typeof comment[]) => void;
    fetchComments.mockReturnValueOnce(new Promise(resolve => { receive = resolve; }));
    const staleFetch = useEngagementStore.getState().syncApiComments(postId, business, true);
    (setContentCommentLike as jest.Mock).mockResolvedValue({ liked: true, likeCount: 3 });
    useEngagementStore.getState().toggleCommentLike(comment.id, business);
    await Promise.resolve();
    await Promise.resolve();
    expect(setContentCommentLike).toHaveBeenCalledWith(postId, comment.id, true, business);
    receive([comment]);
    await staleFetch;
    expect(useEngagementStore.getState().getComments(postId)[0]).toMatchObject({ liked: true, likeCount: 3 });
    fetchComments.mockResolvedValue([{ ...comment, viewerHasLiked: true, likeCount: 3 }]);
    await useEngagementStore.getState().syncApiComments(postId, business, true);
    expect(useEngagementStore.getState().getComments(postId)[0]).toMatchObject({ liked: true, likeCount: 3 });
  });

  it('rolls back a rejected comment like', async () => {
    const comment = { ...serverComment, id: '22222222-2222-4222-8222-222222222222' };
    fetchComments.mockResolvedValue([comment]);
    await useEngagementStore.getState().syncApiComments(postId, business, true);
    (setContentCommentLike as jest.Mock).mockRejectedValue(new Error('rejected'));
    useEngagementStore.getState().toggleCommentLike(comment.id, business);
    expect(useEngagementStore.getState().getComments(postId)[0]).toMatchObject({ liked: true, likeCount: 3 });
    await Promise.resolve();
    await Promise.resolve();
    expect(useEngagementStore.getState().getComments(postId)[0]).toMatchObject({ liked: false, likeCount: 2, likeFailed: true });

    (setContentCommentLike as jest.Mock).mockResolvedValueOnce({ liked: true, likeCount: 3 });
    useEngagementStore.getState().toggleCommentLike(comment.id, business);
    expect(useEngagementStore.getState().getComments(postId)[0]).toMatchObject({ liked: true, likeCount: 3, likeFailed: false });
    await Promise.resolve();
    await Promise.resolve();
  });

  it('persists a Clip comment as the active business and reconciles its id', async () => {
    createComment.mockResolvedValue(serverComment);

    await useEngagementStore
      .getState()
      .createComment(postId, serverComment.body, business, true);

    expect(createComment).toHaveBeenCalledWith(
      postId,
      serverComment.body,
      business,
    );
    expect(useEngagementStore.getState().getComments(postId)).toEqual([
      expect.objectContaining({
        id: serverComment.id,
        author: expect.objectContaining({
          id: business.id,
          name: business.name,
          profileType: 'business',
        }),
      }),
    ]);
    expect(useEngagementStore.getState().commentCounts[postId]).toBe(1);
  });

  it('rolls back the optimistic comment when the API rejects it', async () => {
    createComment.mockRejectedValue(new Error('offline'));
    useEngagementStore.getState().setKnownCommentCount(postId, 3);

    const saved = await useEngagementStore
      .getState()
      .createComment(postId, 'Will fail', business, true);

    expect(saved).toBe(false);
    expect(useEngagementStore.getState().getComments(postId)).toEqual([]);
    expect(useEngagementStore.getState().commentCounts[postId]).toBe(3);
  });
});

it('clears the Flash bookmark after removal in Settings and after feed hydration', () => {
  const post = { ...seedFlashPosts[0]!, id: 'bookmark-fixture', source: 'api' as const, saved: false, media: [] };
  const original = useEngagementStore.getState();
  try {
    useEngagementStore.setState({ saved: [], posts: [post] });
    const { toggleSavePost, unsaveContent, getPost, upsertApiPosts } = useEngagementStore.getState();
    toggleSavePost(post.id);
    expect(getPost(post.id)?.saved).toBe(true);
    const saved = useEngagementStore.getState().saved;
    expect(saved).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'flash', refId: post.id })]));
    unsaveContent(saved.find(item => item.kind === 'flash')!.id);
    expect(getPost(post.id)?.saved).toBe(false);
    upsertApiPosts([{ ...post, saved: true }]);
    expect(getPost(post.id)?.saved).toBe(false);
  } finally {
    useEngagementStore.setState(original, true);
  }
});

it('toggles the bookmark on a shared Flash post before the feed has loaded', () => {
  const post = { ...seedFlashPosts[0]!, id: 'shared-flash-bookmark', source: 'api' as const, media: [] };
  const original = useEngagementStore.getState();
  try {
    useEngagementStore.setState({ saved: [], posts: [] });
    const { toggleSavePost } = useEngagementStore.getState();
    toggleSavePost(post.id, post);
    expect(useEngagementStore.getState().saved).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'flash', refId: post.id }),
    ]));
    toggleSavePost(post.id);
    expect(useEngagementStore.getState().saved.some(item => item.kind === 'flash' && item.refId === post.id)).toBe(false);
  } finally {
    useEngagementStore.setState(original, true);
  }
});


it('creates replies with the selected profile instead of the sample account', () => {
  useEngagementStore.setState({ comments: [], commentCounts: {} });
  useEngagementStore.getState().createReply(postId, 'parent', 'Reply', business);
  expect(useEngagementStore.getState().comments[0].author).toMatchObject({
    id: business.id, name: business.name, avatarUrl: business.avatarUrl, profileType: 'business',
  });
});
