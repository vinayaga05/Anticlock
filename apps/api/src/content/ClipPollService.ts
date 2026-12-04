import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { contentClipPollVotes } from "../db/schema.js";
import type { PublisherRef } from "../publishing/publisher.js";
import { profilesAreBlocked } from "../social/ProfileFollowService.js";
import { requireVisiblePost } from "./ContentPublishingService.js";

/** Account-scoped vote. The active profile still determines access to the Clip. */
export async function clipPollResults(
  mobileUserId: string,
  postId: string,
  viewerProfile: PublisherRef,
  choice?: number | null,
) {
  const { post, ref } = await requireVisiblePost(mobileUserId, postId, viewerProfile);
  const poll = post.format === "clip" ? post.clipSettings?.poll : undefined;
  if (!poll || await profilesAreBlocked(viewerProfile, ref)) {
    throw Object.assign(new Error("Poll not found"), { status: 404, code: "not_found" });
  }
  if (choice != null && choice >= poll.options.length) {
    throw Object.assign(new Error("Choose an available poll option"), { status: 400, code: "invalid_poll_choice" });
  }
  const votes = contentClipPollVotes;
  const postVotes = eq(votes.postId, postId);
  const viewerVote = eq(votes.mobileUserId, mobileUserId);
  return db.transaction(async tx => {
    if (choice === null) {
      await tx.delete(votes).where(and(postVotes, viewerVote));
    } else if (choice !== undefined) {
      await tx.insert(votes)
        .values({ postId, mobileUserId, choice })
        .onConflictDoUpdate({ target: [votes.postId, votes.mobileUserId], set: { choice } });
    }
    const rows = await tx.select({
      choice: votes.choice,
      count: sql<number>`count(*)::int`,
      viewerVoted: sql<boolean>`bool_or(${viewerVote})`,
    }).from(votes).where(postVotes).groupBy(votes.choice);
    const counts = poll.options.map(() => 0);
    let viewerChoice: number | null = null;
    for (const row of rows) {
      if (row.choice >= counts.length) continue;
      counts[row.choice] = row.count;
      if (row.viewerVoted) viewerChoice = row.choice;
    }
    return { counts, viewerChoice };
  });
}
