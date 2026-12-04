import type { ChatMessageInput } from "@anticlock/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { db } from "../db/client.js";
import { contentPosts } from "../db/schema.js";
import { clipVideoPostCondition } from "./clipVideoPost.js";

/** Call in the same transaction as the first confirmed message delivery. */
export async function recordClipShare(
  tx: Pick<typeof db, "update">,
  payload: ChatMessageInput["payload"] | null,
) {
  if (payload?.kind !== "knock" || !["clip", "flash"].includes(payload.item.kind)) return;
  await tx.update(contentPosts)
    .set({ shareCount: sql`${contentPosts.shareCount} + 1` })
    .where(and(
      eq(contentPosts.id, payload.item.id),
      eq(contentPosts.status, "published"),
      clipVideoPostCondition(),
    ));
}
