import { QueryClient } from '@tanstack/react-query';
import { reconcileRelationshipChange } from './relationshipCache';

const follower = { id: 'viewer', type: 'personal' as const };
const followed = { id: 'creator', type: 'personal' as const };
const relation = { isFollowing: true } as any;
let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  });
});
afterEach(() => client.clear());
const clip = (id: string, visibility = 'public') => ({
  id,
  author: 'Creator',
  authorProfile: { id: followed.id, type: 'user' },
  videoUrl: `https://media/${id}?signed=unchanged`,
  contentMetadata: { visibility },
});
test('follow and follow-request updates retain the active media object, source, and feed pages', async () => {
  const item = clip('active');
  const feed = { pages: [{ items: [item] }], pageParams: [undefined] };
  client.setQueryData(['reels', 'feed'], feed);
  const reset = jest.spyOn(client, 'resetQueries');
  await reconcileRelationshipChange(
    client,
    { follower, followed, revoked: false, privateProfile: false },
    relation,
  );
  expect(client.getQueryData(['reels', 'feed'])).toBe(feed);
  expect(reset).not.toHaveBeenCalled();
  await reconcileRelationshipChange(
    client,
    { follower, followed, revoked: false, privateProfile: true },
    { isFollowing: false, isRequested: true } as any,
  );
  expect(client.getQueryData<any>(['reels', 'feed']).pages[0].items[0]).toBe(
    item,
  );
});
test('unfollowing a public creator keeps the visible public clip and removes follower-only clips', async () => {
  const active = clip('public');
  client.setQueryData(['reels', 'feed'], {
    pages: [{ items: [active, clip('restricted', 'followers')] }],
  });
  await reconcileRelationshipChange(client, {
    follower,
    followed,
    revoked: true,
    privateProfile: false,
  });
  expect(client.getQueryData<any>(['reels', 'feed']).pages[0].items).toEqual([
    active,
  ]);
  expect(client.getQueryData<any>(['reels', 'feed']).pages[0].items[0]).toBe(
    active,
  );
});
test('private unfollow removes that publisher from clips, Flash, raw posts and grouped stories immediately', async () => {
  const unrelated = {
    ...clip('other'),
    authorProfile: { id: 'other', type: 'user' },
  };
  client.setQueryData(['reels', 'feed'], {
    pages: [{ items: [clip('private'), unrelated] }],
  });
  client.setQueryData(
    ['content', 'posts', 'flash'],
    [
      {
        id: 'flash',
        author: { id: followed.id, profileType: 'personal', followed: true },
        media: [],
        visibility: 'public',
      },
    ],
  );
  client.setQueryData(
    ['content', 'posts', 'story'],
    [
      {
        authorId: followed.id,
        author: { id: followed.id, profileType: 'personal' },
        items: [{ id: 'story' }],
        audience: 'public',
      },
    ],
  );
  client.setQueryData(
    ['content', 'profile', 'personal', followed.id, 'posts'],
    [{ id: 'post', publisher: followed, format: 'clip', visibility: 'public' }],
  );
  await reconcileRelationshipChange(client, {
    follower,
    followed,
    revoked: true,
    privateProfile: true,
  });
  expect(client.getQueryData<any>(['reels', 'feed']).pages[0].items).toEqual([
    unrelated,
  ]);
  for (const key of [
    ['content', 'posts', 'flash'],
    ['content', 'posts', 'story'],
    ['content', 'profile', 'personal', followed.id, 'posts'],
  ])
    expect(client.getQueryData(key)).toEqual([]);
});

test('a revocation clears the inactive follower cache but keeps another viewer’s authorized private content', async () => {
  const revokedKey = [
    'reels',
    'feed',
    'content-posts-only',
    'personal',
    follower.id,
    'api',
  ];
  const otherKey = [
    'reels',
    'feed',
    'content-posts-only',
    'business',
    'still-approved',
    'api',
  ];
  const content = { pages: [{ items: [clip('private')] }] };
  client.setQueryData(revokedKey, content);
  client.setQueryData(otherKey, content);
  await reconcileRelationshipChange(client, {
    follower,
    followed,
    revoked: true,
    privateProfile: true,
  });
  expect(client.getQueryData<any>(revokedKey).pages[0].items).toEqual([]);
  expect(client.getQueryData(otherKey)).toBe(content);
});

test('private revocation removes saved thumbnails for that viewer while retaining another approved viewer cache', async () => {
  const revokedKey = ['saved-clips', 'account', follower.type, follower.id];
  const otherKey = ['saved-clips', 'account', 'business', 'approved-business'];
  const privateClip = {
    id: 'private',
    publisher: followed,
    format: 'clip',
    visibility: 'public',
  };
  const unrelated = {
    id: 'other',
    publisher: { type: 'personal', id: 'other' },
    format: 'clip',
  };
  const data = {
    pages: [{ items: [privateClip, unrelated], nextCursor: 'next' }],
  };
  client.setQueryData(revokedKey, data);
  client.setQueryData(otherKey, data);
  await reconcileRelationshipChange(client, {
    follower,
    followed,
    revoked: true,
    privateProfile: true,
  });
  expect(client.getQueryData<any>(revokedKey).pages[0].items).toEqual([
    unrelated,
  ]);
  expect(client.getQueryData(otherKey)).toBe(data);
});

test('private revocation evicts discovery media and commerce only for the revoked viewer', async () => {
  const key = (viewerId: string) => ['content', 'posts', 'clip', 'discovery', 'query', 'personal', viewerId];
  const commerceKey = (viewerId: string) => ['content', 'discovery-commerce', 'products', 'query', 'personal', viewerId];
  const privatePost = { id: 'private', publisher: followed, format: 'clip', visibility: 'public' };
  const publicPost = { id: 'other', publisher: { type: 'personal', id: 'other' }, format: 'clip', visibility: 'public' };
  const data = { pages: [{ items: [publicPost, privatePost], nextCursor: 'next' }], pageParams: [undefined] };
  const commerce = [{ id: 'product', title: 'Restricted product' }];
  for (const viewerId of [follower.id, 'other-viewer']) {
    client.setQueryData(key(viewerId), data);
    client.setQueryData(commerceKey(viewerId), commerce);
  }
  await reconcileRelationshipChange(client, { follower, followed, revoked: true, privateProfile: true });
  expect(client.getQueryData<any>(key(follower.id))).toMatchObject({
    pages: [{ items: [publicPost], nextCursor: 'next' }], pageParams: [undefined],
  });
  expect(client.getQueryData<any>(key(follower.id)).pages[0].items[0]).toBe(publicPost);
  expect(client.getQueryData(commerceKey(follower.id))).toBeUndefined();
  expect(client.getQueryData(key('other-viewer'))).toBe(data);
  expect(client.getQueryData(commerceKey('other-viewer'))).toBe(commerce);
});
