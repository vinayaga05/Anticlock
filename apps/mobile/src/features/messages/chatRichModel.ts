import {
  NativeModules,
  PermissionsAndroid,
  Platform,
  type ImageSourcePropType,
} from 'react-native';
import { getLiveSession } from '@/features/live/liveApi';
import {
  chatKnockItemSchema,
  type ChatCatalogItemId,
  type ChatKnockItem,
  type ContentProfileSummary,
  type GroupProfileRef,
  type Product,
} from '@anticlock/contracts';
import { ApiError, apiClient } from '@/shared/api/client';
import type { ApiContentPost } from '@/shared/publishing/contentPostMappers';
import { storage } from '@/shared/services/storage';

type CatalogItem = {
  id: ChatCatalogItemId;
  kind: 'gif' | 'sticker';
  title: string;
  search: string;
  background: string;
  foreground: string;
  source?: ImageSourcePropType;
};

export const chatCatalog: CatalogItem[] = [
  {
    kind: 'gif',
    id: 'gif-wave',
    title: 'Hello',
    search: 'wave hi greeting',
    background: '#E8E2FF',
    foreground: '#101748',
    source: require('./assets/reactions/wave.gif'),
  },
  {
    kind: 'gif',
    id: 'gif-confetti',
    title: 'Nice!',
    search: 'confetti happy congratulations celebration party',
    background: '#EFFCE0',
    foreground: '#183D28',
    source: require('./assets/reactions/confetti.gif'),
  },
  {
    kind: 'gif',
    id: 'gif-heart',
    title: 'Love',
    search: 'heart like appreciate',
    background: '#FFE2EF',
    foreground: '#642837',
    source: require('./assets/reactions/heart.gif'),
  },
  {
    kind: 'gif',
    id: 'gif-cheers',
    title: 'Cheers',
    search: 'toast thank happy',
    background: '#E6FBFF',
    foreground: '#103D50',
    source: require('./assets/reactions/cheers.gif'),
  },
  {
    kind: 'sticker',
    id: 'sticker-hello',
    title: 'Hello',
    search: 'wave hi greeting',
    background: '#E8E2FF',
    foreground: '#101748',
  },
  {
    kind: 'sticker',
    id: 'sticker-nice',
    title: 'Nice!',
    search: 'great congratulations',
    background: '#EFFCE0',
    foreground: '#183D28',
  },
  {
    kind: 'sticker',
    id: 'sticker-thanks',
    title: 'Thank you',
    search: 'thanks gratitude',
    background: '#FFF3D1',
    foreground: '#522A02',
  },
  {
    kind: 'sticker',
    id: 'sticker-count-me-in',
    title: 'Count me in',
    search: 'yes agree join',
    background: '#E6FBFF',
    foreground: '#103D50',
  },
  {
    kind: 'sticker',
    id: 'sticker-love',
    title: 'Love it',
    search: 'like heart appreciate',
    background: '#FFE2EF',
    foreground: '#642837',
  },
  {
    kind: 'sticker',
    id: 'sticker-celebrate',
    title: 'Let’s go!',
    search: 'party celebrate congratulations woohoo',
    background: '#ECEAFF',
    foreground: '#302165',
  },
];

export const knockItemLabel = {
  clip: 'Clip',
  flash: 'Flash post',
  live: 'Knock Live',
  product: 'Product',
  profile: 'Profile',
} as const;
const RECENTS = 'knock-chat-reactions-v1';

export function recentChatReactions(): ChatCatalogItemId[] {
  try {
    const ids: unknown = JSON.parse(storage.getString(RECENTS) ?? '[]');
    if (!Array.isArray(ids)) return [];
    return ids
      .filter((id): id is ChatCatalogItemId =>
        chatCatalog.some(item => item.id === id),
      )
      .slice(0, 8);
  } catch {
    return [];
  }
}

export function addRecentChatReaction(id: ChatCatalogItemId) {
  storage.set(
    RECENTS,
    JSON.stringify(
      [id, ...recentChatReactions().filter(item => item !== id)].slice(0, 8),
    ),
  );
}

export function parseKnockShareLink(input: string): ChatKnockItem | null {
  try {
    const allowedHost = [
      'anticlock.online',
      'www.anticlock.online',
      'site.anticlock.online',
      'anticlock.app',
    ];
    const link = input.trim();
    const url = new URL(
      link.replace(/^anticlock:\/\/(?:\/)?/i, 'https://anticlock.online/'),
    );
    if (
      url.protocol !== 'https:' ||
      !allowedHost.includes(url.hostname.toLowerCase())
    )
      return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length === 1 && parts[0] === 'profile') {
      const parsed = chatKnockItemSchema.safeParse({
        kind: 'profile',
        id: url.searchParams.get('profileId'),
        profileType: url.searchParams.get('profileType') ?? 'personal',
      });
      return parsed.success ? parsed.data : null;
    }
    if (parts.length !== 2) return null;
    const [segment, id] = parts;
    const item =
      segment === 'reels'
        ? { kind: 'clip', id }
        : segment === 'flash'
        ? { kind: 'flash', id }
        : segment === 'live'
        ? { kind: 'live', id }
        : segment === 'product'
        ? { kind: 'product', id }
        : segment === 'profile'
        ? { kind: 'profile', id, profileType: 'personal' }
        : segment === 'business' || segment === 'provider'
        ? { kind: 'profile', id, profileType: 'business' }
        : null;
    const parsed = chatKnockItemSchema.safeParse(item);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function loadKnockPost(
  id: string,
  viewer: GroupProfileRef,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({
    viewerProfileType: viewer.type,
    viewerProfileId: viewer.id,
  });
  return (
    await apiClient.get<{ post: ApiContentPost }>(
      `/v1/content/posts/${encodeURIComponent(id)}?${query}`,
      { signal },
    )
  ).post;
}

export async function loadSharedKnockPost(
  kind: 'clip' | 'flash',
  id: string,
  viewer: GroupProfileRef,
  signal?: AbortSignal,
) {
  const post = await loadKnockPost(id, viewer, signal);
  if (!post || post.id !== id || post.format !== kind) {
    throw new ApiError(404, 'not_found', 'Content unavailable');
  }
  return post;
}

export type SharedKnockResource = Extract<
  ChatKnockItem,
  { kind: 'profile' | 'product' | 'live' }
>;

type KnockResourcePreview = {
  title: string;
  imageUrl?: string | null;
  live?: boolean;
};

/** Read display metadata using the same viewer-scoped route as the original item. */
export async function loadKnockResourcePreview(
  item: SharedKnockResource,
  viewer: GroupProfileRef,
  signal?: AbortSignal,
): Promise<KnockResourcePreview> {
  const query = new URLSearchParams({
    viewerProfileType: viewer.type,
    viewerProfileId: viewer.id,
  });
  if (item.kind === 'profile') {
    const { profile } = await apiClient.get<{
      profile: ContentProfileSummary & { isBlocked?: boolean };
    }>(`/v1/content/profiles/${item.profileType}/${item.id}?${query}`, {
      signal,
    });
    if (profile.isBlocked)
      throw new ApiError(404, 'not_found', 'This profile is unavailable.');
    return {
      title: profile.publisher.displayName,
      imageUrl: profile.publisher.avatarUrl,
    };
  }
  if (item.kind === 'product') {
    const { product } = await apiClient.get<{ product: Product }>(
      `/v1/shop/products/${item.id}?${query}`,
      { signal },
    );
    const cover = product.images?.find(
      image => image.kind !== 'video' || image.thumbnailUrl,
    );
    return {
      title: product.name,
      imageUrl: cover?.kind === 'video' ? cover.thumbnailUrl : cover?.url,
    };
  }
  const session = await getLiveSession(item.id, viewer, signal);
  return {
    title: session.title,
    imageUrl: session.hostProfile.avatarUrl,
    live: session.status === 'live',
  };
}

/** Always use the signed-in profile and the original resource's visibility check. */
export async function inspectKnockItem(
  item: ChatKnockItem,
  viewer: GroupProfileRef,
  signal?: AbortSignal,
): Promise<string> {
  if (item.kind === 'live') {
    await getLiveSession(item.id, viewer, signal);
    return knockItemLabel.live;
  }
  if (item.kind === 'clip' || item.kind === 'flash') {
    const post = await loadSharedKnockPost(item.kind, item.id, viewer, signal);
    return post.caption?.trim().slice(0, 140) || knockItemLabel[item.kind];
  }
  return (await loadKnockResourcePreview(item, viewer, signal)).title;
}

export type PickedChatContact = {
  displayName: string;
  phones: string[];
  emails: string[];
};
export async function pickChatContact(): Promise<PickedChatContact | null> {
  const contacts = NativeModules.KnockChatContacts as
    | { pick: () => Promise<PickedChatContact | null> }
    | undefined;
  if (!contacts) throw new Error('Update Knock to choose a contact.');
  if (Platform.OS === 'android') {
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.READ_CONTACTS,
    );
    if (result !== PermissionsAndroid.RESULTS.GRANTED)
      throw new Error('Allow contact access in Settings to choose a contact.');
  }
  const selected = await contacts.pick();
  if (!selected) return null;
  return {
    displayName: selected.displayName.trim().slice(0, 160) || 'Contact',
    phones: [
      ...new Set(
        selected.phones
          .map(phone => phone.trim())
          .filter(phone => /^[+\d().\s#xX*-]{1,50}$/.test(phone)),
      ),
    ],
    emails: [
      ...new Set(
        selected.emails
          .map(email => email.trim())
          .filter(
            email =>
              email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email),
          ),
      ),
    ],
  };
}
