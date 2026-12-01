import type { QueryClient } from '@tanstack/react-query';

export type PublisherAvatarUpdate = {
  id: string;
  type: 'personal' | 'business';
  displayName: string;
  avatarUrl: string | null;
  handle?: string | null;
};

/** Refresh cached publisher cards without touching their media sources or players. */
export function updateCachedPublisherAvatar(
  client: QueryClient,
  profile: PublisherAvatarUpdate,
) {
  function matches(value: any) {
    const kind = value.profileType ?? value.type;
    const type =
      kind === 'user' ? 'personal' : kind === 'provider' ? 'business' : kind;
    return value.id === profile.id && type === profile.type;
  }
  function update(value: any): any {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      const next = value.map(update);
      return next.some((item, index) => item !== value[index]) ? next : value;
    }
    let next = value;
    for (const key of [
      'pages',
      'items',
      'data',
      'posts',
      'author',
      'publisher',
      'profile',
      'identities',
    ]) {
      if (!value[key] || typeof value[key] !== 'object') continue;
      const child = update(value[key]);
      if (child !== value[key]) next = { ...next, [key]: child };
    }
    if (value.authorProfile && matches(value.authorProfile)) {
      next = {
        ...next,
        author: profile.displayName,
        authorAvatarUrl: profile.avatarUrl,
        ...(profile.handle !== undefined
          ? { authorHandle: profile.handle }
          : {}),
      };
    }
    if (matches(value)) {
      next = {
        ...next,
        avatarUrl: profile.avatarUrl,
        ...('name' in value
          ? { name: profile.displayName }
          : { displayName: profile.displayName }),
        ...(profile.handle !== undefined ? { handle: profile.handle } : {}),
      };
    }
    return next;
  }
  for (const prefix of [
    'content',
    'reels',
    'saved-clips',
    'profile-follows',
    'publishing',
    'people',
    'profile-search',
    'search',
  ]) {
    client.setQueriesData({ queryKey: [prefix] }, update);
    void client.invalidateQueries({ queryKey: [prefix], refetchType: 'none' });
  }
}
