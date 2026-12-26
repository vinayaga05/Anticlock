/**
 * Content event bus: in-process delivery without Redis, and Redis pub/sub
 * fanout between processes when TEST_REDIS_URL is set.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import Redis from "ioredis";

const TEST_REDIS_URL = process.env.TEST_REDIS_URL?.trim();

async function freshBus() {
  return import(`../realtime/contentEvents.js?bus=${Math.random()}`) as Promise<
    typeof import("../realtime/contentEvents.js")
  >;
}

const sample = {
  id: "00000000-0000-4000-8000-000000000001",
  format: "clip",
  publisherProfileType: "personal",
  publisherProfileId: "00000000-0000-4000-8000-000000000002",
};

describe("content event bus", () => {
  it("delivers locally when Redis is not configured", async () => {
    const saved = process.env.REDIS_URL;
    delete process.env.REDIS_URL;
    try {
      const bus = await freshBus();
      const seen: string[] = [];
      const off = bus.subscribeContentEvents((event) => {
        if ('postId' in event) seen.push(`${event.type}:${event.postId}`);
        if (event.type === 'social-inbox.changed') seen.push(`${event.type}:${event.businessId}`);
      });
      await bus.publishContentEvent(bus.postEvent("post.published", sample));
      await bus.publishContentEvent({ type: 'social-inbox.changed', businessId: sample.publisherProfileId });
      off();
      await bus.publishContentEvent(bus.postEvent("post.removed", sample));
      assert.deepEqual(seen, [`post.published:${sample.id}`, `social-inbox.changed:${sample.publisherProfileId}`]);
    } finally {
      if (saved !== undefined) process.env.REDIS_URL = saved;
    }
  });

  it("fans out through Redis exactly once per subscriber", { skip: !TEST_REDIS_URL }, async () => {
    const saved = process.env.REDIS_URL;
    process.env.REDIS_URL = TEST_REDIS_URL;
    const bus = await freshBus();
    try {
      const seen: string[] = [];
      const off = bus.subscribeContentEvents((event) => seen.push(event.type));
      // Let the subscriber connect before publishing.
      const deadline = Date.now() + 3000;
      await bus.publishContentEvent(bus.postEvent("post.published", sample));
      while (seen.length < 1 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      await new Promise((r) => setTimeout(r, 300));
      await bus.publishContentEvent(bus.postEvent("post.removed", sample));
      while (seen.length < 2 && Date.now() < deadline + 3000) {
        await new Promise((r) => setTimeout(r, 20));
      }
      await new Promise((r) => setTimeout(r, 100));
      off();
      assert.deepEqual(seen, ["post.published", "post.removed"]);
    } finally {
      await bus.closeContentEvents();
      if (saved === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = saved;
    }
  });

  it("fans out the first concurrent events from a process without local SSE subscribers", { skip: !TEST_REDIS_URL, timeout: 8000 }, async () => {
    const saved = process.env.REDIS_URL;
    process.env.REDIS_URL = TEST_REDIS_URL;
    const listening = await freshBus();
    const writing = await freshBus();
    const relay = new Redis(TEST_REDIS_URL!);
    const account = { userId: randomUUID(), profileId: randomUUID(), profileType: "personal" as const };
    const postId = randomUUID();
    const barrier = randomUUID();
    const seen: string[] = [];
    const barrierReceived = Promise.withResolvers<void>();
    const off = listening.subscribeContentEvents(event => {
      if (event.type === "group.changed") {
        if (event.accounts.some(item => item.userId === account.userId)) seen.push(event.type);
      } else if (event.postId === postId) seen.push(event.type);
      else if (event.postId === barrier) barrierReceived.resolve();
    });
    try {
      // Wait for the receiving bus to subscribe before its first event.
      const deadline = Date.now() + 3000;
      while ((await relay.pubsub("NUMSUB", listening.CONTENT_EVENTS_CHANNEL))[1] === 0) {
        assert.ok(Date.now() < deadline, "the listening bus should subscribe");
        await delay(20);
      }
      await Promise.all([
        writing.publishContentEvent({ type: "group.changed", accounts: [account] }),
        writing.publishContentEvent(writing.postEvent("post.published", { ...sample, id: postId })),
      ]);
      // The legacy wire shape is accepted and arrives after both writes.
      await relay.publish(listening.CONTENT_EVENTS_CHANNEL, JSON.stringify(listening.postEvent("post.removed", { ...sample, id: barrier })));
      await barrierReceived.promise;
      assert.deepEqual(seen, ["group.changed", "post.published"]);
    } finally {
      off();
      await Promise.all([listening.closeContentEvents(), writing.closeContentEvents(), relay.quit()]);
      if (saved === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = saved;
    }
  });
});
