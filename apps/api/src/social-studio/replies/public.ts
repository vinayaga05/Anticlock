import { z } from 'zod';
import {
  metaReplyRequest,
  providerId,
  PublicReplyError,
  safeReplyId,
  youtubeReplyRequest,
  type PublicReplySource,
} from './publicTransport.js';

export { PublicReplyError, type PublicReplySource } from './publicTransport.js';

// Providers can apply their own moderation and format rules.
export const publicReplyLimit = 1000;

const idOnly = z.object({ id: providerId });
const idOrObject = z.union([providerId, idOnly]);
const facebookComment = idOnly.extend({
  can_comment: z.boolean().optional(),
  is_hidden: z.boolean().optional(),
  is_private: z.boolean().optional(),
  from: idOnly.optional(),
  parent: idOnly.nullish(),
});
const instagramComment = idOnly.extend({
  hidden: z.boolean().optional(),
  parent_id: providerId.nullish(),
  from: idOnly.optional(),
  user: idOrObject.optional(),
  media: idOnly,
});
const instagramMedia = idOnly.extend({
  owner: idOrObject.optional(),
  is_comment_enabled: z.boolean().optional(),
});

function objectId(value?: string | { id: string }) {
  return typeof value === 'string' ? value : value?.id;
}

function blocked(message = 'This comment is unavailable for a public reply.'): never {
  throw new PublicReplyError('blocked', message);
}

function checkedSource(source: PublicReplySource) {
  safeReplyId(source.accountId);
  safeReplyId(source.postId);
  safeReplyId(source.commentId);
  if (source.parentId) safeReplyId(source.parentId);
  if (source.parentId === source.commentId || source.postId === source.commentId) blocked();
}

async function checkFacebook(source: PublicReplySource) {
  const comment = await metaReplyRequest(source, source.commentId, facebookComment, {
    fields: 'id,can_comment,is_hidden,is_private,parent{id}',
  });
  if (
    !comment ||
    comment.id !== source.commentId ||
    comment.can_comment !== true ||
    comment.is_hidden ||
    comment.is_private
  ) {
    blocked('Facebook does not currently allow a reply to this comment.');
  }
  // The ID was imported on this exact tracked Facebook object. Graph documents
  // parent only for replies but can also return the post or a tracked alias.
  const reportedParent = comment.parent?.id ?? null;
  const originalPost =
    reportedParent === source.postId ||
    (reportedParent !== null && source.postAliases?.includes(reportedParent));
  if ((originalPost ? null : reportedParent) !== source.parentId) blocked();
}

async function checkInstagram(source: PublicReplySource) {
  if (source.parentId) blocked('Select the original Instagram comment to reply.');
  const comment = await metaReplyRequest(source, source.commentId, instagramComment, {
    fields: 'id,hidden,parent_id,media{id}',
  });
  if (
    !comment ||
    comment.id !== source.commentId ||
    comment.hidden ||
    comment.parent_id ||
    comment.media.id !== source.postId
  )
    blocked();
  const media = await metaReplyRequest(source, source.postId, instagramMedia, {
    fields: 'id,owner{id},is_comment_enabled',
  });
  if (
    !media ||
    media.id !== source.postId ||
    objectId(media.owner) !== source.accountId ||
    media.is_comment_enabled === false
  ) {
    blocked('Instagram replies require comments to be enabled on media owned by the connected account.');
  }
}

const youtubeComment = idOnly.extend({
  snippet: z.object({
    channelId: providerId.optional(),
    videoId: providerId.optional(),
    parentId: providerId.optional(),
    authorChannelId: z.object({ value: providerId }).optional(),
    moderationStatus: z.string().optional(),
  }),
});
const youtubeComments = z.object({ items: z.array(youtubeComment).max(100) });
const youtubeThreads = z.object({
  items: z
    .array(
      idOnly.extend({
        snippet: z.object({
          channelId: providerId,
          videoId: providerId,
          canReply: z.boolean().optional(),
          isPublic: z.boolean().optional(),
          topLevelComment: youtubeComment,
        }),
      }),
    )
    .max(100),
  nextPageToken: z.string().min(1).max(2048).optional(),
});
const youtubeFields = 'items(id,snippet(channelId,videoId,parentId,authorChannelId(value),moderationStatus))';
const threadFields =
  'nextPageToken,items(id,snippet(channelId,videoId,canReply,isPublic,topLevelComment(id,snippet(channelId,videoId,parentId,moderationStatus))))';

async function readYoutubeComment(source: PublicReplySource, commentId: string) {
  const result = await youtubeReplyRequest(
    source,
    'comments',
    {
      id: safeReplyId(commentId),
      part: 'snippet',
      fields: youtubeFields,
    },
    youtubeComments,
    { allowMissing: true },
  );
  return result?.items.find((item) => item.id === commentId);
}

function publicYoutubeComment(
  comment: z.infer<typeof youtubeComment> | undefined,
): comment is z.infer<typeof youtubeComment> {
  return (
    !!comment &&
    (comment.snippet.moderationStatus === undefined || comment.snippet.moderationStatus === 'published')
  );
}

export async function checkYoutubeAuthor(source: PublicReplySource): Promise<string> {
  checkedSource(source);
  if (source.provider !== 'youtube') blocked('This platform does not support verified private contact.');
  const comment = await readYoutubeComment(source, source.commentId);
  if (
    !publicYoutubeComment(comment) ||
    comment.snippet.videoId !== source.postId ||
    (comment.snippet.channelId !== undefined && comment.snippet.channelId !== source.accountId) ||
    (comment.snippet.parentId ?? null) !== source.parentId ||
    !comment.snippet.authorChannelId
  ) {
    blocked('The original comment or its YouTube author could not be verified.');
  }
  return comment.snippet.authorChannelId.value;
}

async function checkYoutube(source: PublicReplySource) {
  if (source.parentId) blocked('Select the original YouTube comment to reply.');
  const query = { part: 'snippet', fields: threadFields };
  const direct = await youtubeReplyRequest(
    source,
    'commentThreads',
    {
      ...query,
      id: safeReplyId(source.youtubeThreadId ?? source.commentId),
    },
    youtubeThreads,
    { allowMissing: true },
  );
  let thread = direct?.items.find((item) => item.snippet.topLevelComment.id === source.commentId);
  if (!source.youtubeThreadId && !thread) {
    // Comments from before the thread ID was retained get a bounded lookup.
    // Verify the actual top-level comment ID, since the thread ID can differ.
    let token: string | undefined;
    for (let page = 0; page < 2; page++) {
      const result = await youtubeReplyRequest(
        source,
        'commentThreads',
        {
          ...query,
          videoId: source.postId,
          maxResults: '100',
          order: 'time',
          ...(token ? { pageToken: token } : {}),
        },
        youtubeThreads,
      );
      thread = result?.items.find((item) => item.snippet.topLevelComment.id === source.commentId);
      const next = result?.nextPageToken;
      if (thread || !next || next === token) break;
      token = next;
    }
  }
  const snippet = thread?.snippet;
  const comment = snippet?.topLevelComment;
  if (
    !snippet ||
    (source.youtubeThreadId && thread?.id !== source.youtubeThreadId) ||
    snippet.videoId !== source.postId ||
    snippet.channelId !== source.accountId ||
    snippet.canReply !== true ||
    snippet.isPublic === false ||
    !publicYoutubeComment(comment) ||
    comment.snippet.parentId ||
    (comment.snippet.videoId !== undefined && comment.snippet.videoId !== source.postId) ||
    (comment.snippet.channelId !== undefined && comment.snippet.channelId !== source.accountId)
  ) {
    blocked('YouTube does not currently allow a reply to this comment.');
  }
}

export async function checkPublicReply(source: PublicReplySource): Promise<void> {
  checkedSource(source);
  if (source.provider === 'facebook') return checkFacebook(source);
  if (source.provider === 'instagram') return checkInstagram(source);
  return checkYoutube(source);
}

function verifyDestination(source: PublicReplySource, reply: z.infer<typeof youtubeComment>) {
  const { snippet } = reply;
  return (
    snippet.parentId === source.commentId &&
    (snippet.videoId === undefined || snippet.videoId === source.postId) &&
    (snippet.channelId === undefined || snippet.channelId === source.accountId) &&
    (snippet.authorChannelId === undefined || snippet.authorChannelId.value === source.accountId)
  );
}

export async function writePublicReply(
  source: PublicReplySource,
  text: string,
): Promise<{ remoteId: string }> {
  checkedSource(source);
  if (source.provider !== 'facebook' && source.parentId) {
    blocked('Select the original comment to reply on this platform.');
  }
  if (!text.trim() || [...text].length > publicReplyLimit) {
    blocked('Enter between 1 and ' + publicReplyLimit + ' characters for the public reply.');
  }
  if (source.provider === 'youtube') {
    const reply = await youtubeReplyRequest(source, 'comments', { part: 'snippet' }, youtubeComment, {
      body: { snippet: { parentId: source.commentId, textOriginal: text } },
    });
    if (!reply || !verifyDestination(source, reply) || !publicYoutubeComment(reply)) {
      throw new PublicReplyError(
        'needs_review',
        'YouTube accepted the reply but its public destination could not be confirmed.',
        undefined,
        reply?.id,
      );
    }
    return { remoteId: reply.id };
  }
  const reply = await metaReplyRequest(source, source.commentId, idOnly, {
    edge: source.provider === 'facebook' ? 'comments' : 'replies',
    message: text,
  });
  if (!reply) throw new PublicReplyError('needs_review', 'Meta did not return a reply ID.');
  return { remoteId: reply.id };
}

/** Verify only an ID returned by the provider. Never search by reply text. */
export async function verifyPostedReply(
  source: PublicReplySource,
  remoteReplyId: string,
): Promise<{ remoteId: string }> {
  checkedSource(source);
  safeReplyId(remoteReplyId);
  if (source.provider === 'facebook') {
    const reply = await metaReplyRequest(source, remoteReplyId, facebookComment, {
      fields: 'id,from{id},parent{id},is_private,is_hidden',
    });
    if (
      !reply ||
      reply.id !== remoteReplyId ||
      reply.parent?.id !== source.commentId ||
      reply.from?.id !== source.accountId ||
      reply.is_private ||
      reply.is_hidden
    )
      blocked('Facebook could not confirm this public reply.');
  } else if (source.provider === 'instagram') {
    const reply = await metaReplyRequest(source, remoteReplyId, instagramComment, {
      fields: 'id,from{id},user{id},parent_id,media{id},hidden',
    });
    if (
      !reply ||
      reply.id !== remoteReplyId ||
      reply.parent_id !== source.commentId ||
      reply.media.id !== source.postId ||
      reply.hidden ||
      (objectId(reply.user) !== source.accountId && reply.from?.id !== source.accountId)
    ) {
      blocked('Instagram could not confirm this public reply.');
    }
  } else {
    const reply = await readYoutubeComment(source, remoteReplyId);
    if (
      !publicYoutubeComment(reply) ||
      !verifyDestination(source, reply) ||
      reply.snippet.authorChannelId?.value !== source.accountId
    ) {
      blocked('YouTube could not confirm this public reply.');
    }
  }
  return { remoteId: remoteReplyId };
}
