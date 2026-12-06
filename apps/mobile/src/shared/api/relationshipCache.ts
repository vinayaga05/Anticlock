import type { QueryClient } from '@tanstack/react-query';
import type { ProfileRef, ProfileRelationship } from './profileFollows';
import { reconcileFollowSuggestion } from './followSuggestionCache';

export type RelationshipChange = {
  follower: ProfileRef;
  followed: ProfileRef;
  revoked: boolean;
  privateProfile: boolean;
};

export function isRelationshipViewer(
  queryKey: readonly unknown[],
  follower: ProfileRef,
) {
  const pair =
    queryKey[0] === 'reels' && queryKey[1] === 'feed'
      ? queryKey.slice(3, 5)
      : queryKey.slice(-2);
  const hasViewer =
    ['personal', 'business'].includes(String(pair[0])) &&
    typeof pair[1] === 'string' &&
    Boolean(pair[1]) &&
    pair[1] !== 'default';
  return !hasViewer || (pair[0] === follower.type && pair[1] === follower.id);
}

function publisherMatches(value: any, profile: ProfileRef) {
  const publisher = value.publisher ?? value.authorProfile ?? value.author;
  const rawType = publisher?.profileType ?? publisher?.type;
  const type =
    rawType === 'user'
      ? 'personal'
      : rawType === 'provider'
      ? 'business'
      : rawType;
  return publisher?.id === profile.id && type === profile.type;
}

/** Preserve media instances and signed playback URLs while updating social state.
 * An unfollow immediately evicts this publisher's restricted posts only. */
export async function reconcileRelationshipChange(
  client: QueryClient,
  change: RelationshipChange,
  relationship?: ProfileRelationship,
) {
  const feedKeys = [
    ['content', 'posts'],
    ['content', 'profile'],
    ['reels'],
    ['saved-clips'],
  ];
  const affected = (query: { queryKey: readonly unknown[] }) =>
    isRelationshipViewer(query.queryKey, change.follower);
  if (change.revoked)
    await Promise.all(
      feedKeys.map(queryKey =>
        client.cancelQueries({ queryKey, predicate: affected }),
      ),
    );
  function restricted(value: any) {
    if (
      !value ||
      typeof value !== 'object' ||
      !publisherMatches(value, change.followed)
    )
      return false;
    const isContent =
      value.videoUrl ||
      value.mediaType ||
      value.format ||
      value.media ||
      value.items;
    const visibility =
      value.contentMetadata?.visibility ?? value.visibility ?? value.audience;
    // Grouped stories do not retain each item's visibility, so evict that
    // publisher's group until the next refresh rather than retaining a private item.
    return (
      change.revoked &&
      isContent &&
      (change.privateProfile || value.authorId || visibility !== 'public')
    );
  }
  function update(value: any): any {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      const remaining = value.filter(item => !restricted(item));
      const mapped = remaining.map(update);
      return remaining.length === value.length &&
        mapped.every((item, index) => item === value[index])
        ? value
        : mapped;
    }
    let next = value;
    for (const key of ['pages', 'items', 'data', 'posts', 'pending']) {
      if (!Array.isArray(value[key])) continue;
      const updated = update(value[key]);
      if (updated !== value[key]) next = { ...next, [key]: updated };
    }
    if (relationship && publisherMatches(value, change.followed)) {
      if (value.relationship) next = { ...next, relationship };
      if (
        value.author &&
        typeof value.author === 'object' &&
        'followed' in value.author
      ) {
        const feedTabs = Array.isArray(value.feedTabs)
          ? value.feedTabs.filter((tab: string) => tab !== 'following')
          : undefined;
        if (feedTabs && relationship.isFollowing) feedTabs.push('following');
        next = {
          ...next,
          author: { ...value.author, followed: relationship.isFollowing },
          ...(feedTabs ? { feedTabs } : {}),
        };
      }
    }
    return next;
  }
  for (const queryKey of feedKeys)
    client.setQueriesData({ queryKey, predicate: affected }, update);
  // Mark media lists stale for the next normal refresh without replacing the
  // playing clip merely because a relationship button changed.
  await Promise.all([
    // Commerce discovery returns compact titles without publisher metadata;
    // purge revoked results before refetch rather than retaining restricted rows.
    change.revoked
      ? client.resetQueries({ queryKey: ['content', 'discovery-commerce'], predicate: affected })
      : client.invalidateQueries({ queryKey: ['content', 'discovery-commerce'], predicate: affected }),
    relationship && reconcileFollowSuggestion(client, change.follower, change.followed, relationship.followStatus),
    ...feedKeys.map(queryKey =>
      client.invalidateQueries({ queryKey, refetchType: 'none' }),
    ),
    client.invalidateQueries({ queryKey: ['profile-follows'] }),
    client.invalidateQueries({ queryKey: ['people'] }),
    client.invalidateQueries({ queryKey: ['search'] }),
    client.invalidateQueries({
      queryKey: ['business-profile', change.followed.id],
    }),
    client.invalidateQueries({
      queryKey: [
        'content',
        'profile',
        change.followed.type,
        change.followed.id,
      ],
      exact: false,
      predicate: query => !query.queryKey.includes('posts'),
    }),
    client.invalidateQueries({
      queryKey: [
        'content',
        'profile',
        change.follower.type,
        change.follower.id,
      ],
      exact: false,
      predicate: query => !query.queryKey.includes('posts'),
    }),
  ]);
}
