import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import Redis from "ioredis";

/**
 * Content change events fanned out to connected viewers.
 *
 * Only ids travel on the bus. Each connection re-checks visibility for its
 * own viewer before anything is sent to a device, so private, blocked,
 * removed or unpublished content is never pushed.
 *
 * Transport: Redis pub/sub when REDIS_URL is configured (every API process
 * receives every event) and an in-process emitter for local delivery even
 * when Redis is unavailable. An origin marker avoids replaying local events.
 */
export type ContentEvent =
  | { type: 'social-inbox.changed'; businessId: string }
  | { type: 'group.changed'; accounts: GroupEventTarget[]; revoked?: GroupRevocation[] }
  | { type: "social.changed"; postId: string; format: string; publisherProfileType: string; publisherProfileId: string; at: string; affectedUserIds?: string[];
      relationshipChange?: { follower: { id: string; type: string }; followed: { id: string; type: string }; revoked: boolean; privateProfile: boolean } }
  | {
      type: "post.published";
      postId: string;
      format: string;
      publisherProfileType: string;
      publisherProfileId: string;
      at: string;
    }
  | {
      type: "post.removed";
      postId: string;
      format: string;
      publisherProfileType: string;
      publisherProfileId: string;
      at: string;
    };

export type GroupEventTarget = { userId: string; profileId: string; profileType: 'personal' | 'business' };
export type GroupRevocation = GroupEventTarget & { groupId: string };
type LiveRoomEvent = { type: 'live.changed'; sessionId: string };
type BusEvent = ContentEvent | LiveRoomEvent;

export const CONTENT_EVENTS_CHANNEL = "anticlock:content-events:v1";

const local = new EventEmitter();
local.setMaxListeners(0);
const origin = randomUUID();

let publisher: Redis | null = null;
let publisherConnecting: Promise<void> | null = null;
let subscriber: Redis | null = null;

function redisUrl() {
  return process.env.REDIS_URL?.trim() || null;
}

function deliver(event: BusEvent) {
  if (event.type === 'live.changed') {
    local.emit(`live:${event.sessionId}`);
  } else {
    local.emit("event", event);
  }
}

function parseEvent(raw: string): BusEvent | null {
  try {
    const { origin: source, ...value } = JSON.parse(raw) as Partial<BusEvent> & { origin?: string };
    if (source === origin) return null;
    if (value.type === 'live.changed' && typeof value.sessionId === 'string') {
      return { type: 'live.changed', sessionId: value.sessionId };
    }
    if (value.type === 'group.changed' && Array.isArray(value.accounts)) {
      return { type: value.type, accounts: value.accounts, revoked: Array.isArray(value.revoked) ? value.revoked : undefined };
    }
    if (value.type === 'social-inbox.changed' && typeof value.businessId === 'string' &&
      /^[0-9a-f-]{36}$/.test(value.businessId)) {
      return {type:value.type,businessId:value.businessId};
    }
    if (
      (value.type === "post.published" || value.type === "post.removed" || value.type === "social.changed") &&
      typeof value.postId === "string" &&
      typeof value.format === "string"
    ) {
      return value as ContentEvent;
    }
  } catch {
    // ignore malformed payloads
  }
  return null;
}

function ensureSubscriber() {
  const url = redisUrl();
  if (!url || subscriber) return;
  const client = new Redis(url, {
    lazyConnect: false,
    maxRetriesPerRequest: null,
    retryStrategy: (times) => Math.min(times * 500, 10_000),
  });
  subscriber = client;
  client.on("error", () => undefined);
  client.on("ready", () => {
    void client.subscribe(CONTENT_EVENTS_CHANNEL).catch(() => undefined);
  });
  client.on("message", (channel, message) => {
    if (channel !== CONTENT_EVENTS_CHANNEL) return;
    const event = parseEvent(message);
    if (event) deliver(event);
  });
}

/** Fire-and-forget: never fails the request that changed the content. */
async function publishEvent(event: BusEvent): Promise<void> {
  deliver(event);
  const url = redisUrl();
  if (!url) return;
  try {
    if (!publisher) {
      publisher = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
      });
      publisher.on("error", () => undefined);
    }
    // The first write on a process with no SSE connections still needs to
    // reach subscribers on other API instances.
    const client = publisher;
    if (client.status === "wait") {
      publisherConnecting = client.connect().finally(() => { publisherConnecting = null; });
    }
    if (publisherConnecting) await publisherConnecting;
    await client.publish(CONTENT_EVENTS_CHANNEL, JSON.stringify({ ...event, origin }));
  } catch {
    // Local listeners have already received the change.
  }
}

export function publishContentEvent(event: ContentEvent) {
  return publishEvent(event);
}

const pendingLiveEvents = new Map<string, ReturnType<typeof setTimeout>>();

/** Coalesce room updates before writing to Redis and notifying room listeners. */
export function publishLiveRoomChange(sessionId: string) {
  if (pendingLiveEvents.has(sessionId)) return;
  const timer = setTimeout(() => {
    pendingLiveEvents.delete(sessionId);
    void publishEvent({ type: 'live.changed', sessionId });
  }, 1200);
  timer.unref();
  pendingLiveEvents.set(sessionId, timer);
}

export function subscribeLiveRoom(sessionId: string, listener: () => void) {
  ensureSubscriber();
  const event = `live:${sessionId}`;
  local.on(event, listener);
  return () => local.off(event, listener);
}

export function subscribeContentEvents(
  listener: (event: ContentEvent) => void,
): () => void {
  ensureSubscriber();
  local.on("event", listener);
  return () => {
    local.off("event", listener);
  };
}

export function postEvent(
  type: Exclude<ContentEvent['type'], 'group.changed' | 'social-inbox.changed'>,
  post: {
    id: string;
    format: string;
    publisherProfileType: string | null;
    publisherProfileId: string | null;
  },
): Exclude<ContentEvent, { type: 'group.changed' | 'social-inbox.changed' }> {
  return {
    type,
    postId: post.id,
    format: post.format,
    publisherProfileType: post.publisherProfileType ?? "",
    publisherProfileId: post.publisherProfileId ?? "",
    at: new Date().toISOString(),
  };
}

export async function closeContentEvents() {
  for (const timer of pendingLiveEvents.values()) clearTimeout(timer);
  pendingLiveEvents.clear();
  await Promise.all(
    [publisher, subscriber].map((client) => client?.quit().catch(() => undefined)),
  );
  publisher = null;
  publisherConnecting = null;
  subscriber = null;
}
