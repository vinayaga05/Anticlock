export const socialInboxProviders = ['facebook', 'instagram', 'youtube'] as const;
export type SocialInboxProvider = (typeof socialInboxProviders)[number];
export const socialInboxSources = {
  facebook: 'Facebook comment',
  instagram: 'Instagram comment',
  youtube: 'YouTube comment',
} as const;

export type SocialInboxSyncStatus = 'ready' | 'pending' | 'delayed' | 'needs_reconnect' | 'disabled';
export type SocialInboxAccount = {
  id: string;
  provider: SocialInboxProvider;
  name: string;
  lastSyncedAt: string | null;
  syncStatus: SocialInboxSyncStatus;
};
export type SocialInboxBusiness = {
  id: string;
  name: string;
  accounts: SocialInboxAccount[];
  unreadCount: number;
};
export type SocialInboxSummary = { businesses: SocialInboxBusiness[]; unreadCount: number };
export type SocialInboxMedia = {
  kind: 'video' | 'image';
  thumbnailUrl: string | null;
  playbackUrl: string | null;
};
export type SocialInboxPost = {
  contentId?: string;
  media?: SocialInboxMedia | null;
  id: string;
  provider: SocialInboxProvider;
  accountId: string;
  accountName: string;
  postTitle: string;
  postPreview: string;
  postUrl: string | null;
  publishedAt: string | null;
  threadCount: number;
  unreadCount: number;
  assignedBusinessId: string | null;
  assignedBusinessName: string | null;
  canAssign: boolean;
};
export type SocialInboxPostsPage = { items: SocialInboxPost[]; next: string | null };
export type SocialInboxComment = {
  id: string;
  parentId: string | null;
  authorName: string;
  text: string;
  createdAt: string;
  updatedAt: string;
};
export type SocialInboxThread = {
  id: string;
  accountId: string;
  accountName: string;
  provider: SocialInboxProvider;
  postTitle: string;
  postPreview: string;
  postUrl: string | null;
  authorName: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  unread: boolean;
  replyCount: number;
  readCursor: string;
};
export type SocialInboxDetail = SocialInboxThread & {
  rootCommentId: string;
  media?: SocialInboxMedia | null;
  canReply?: boolean;
  replies: SocialInboxComment[];
  repliesNext: string | null;
};
export type SocialInboxPage = { items: SocialInboxThread[]; next: string | null };

export const socialReplyLanes = ['public', 'private'] as const;
export type SocialInboxReplyLane = (typeof socialReplyLanes)[number];
export type SocialInboxReplyState =
  | 'queued'
  | 'sending'
  | 'sent'
  | 'retrying'
  | 'failed'
  | 'needs_review'
  | 'canceled';
export type SocialInboxReplyDelivery = {
  state: SocialInboxReplyState;
  message: string | null;
  canRetry: boolean;
};
export type SocialInboxReplyJob = {
  id: string;
  commentId: string;
  createdAt: string;
  public: SocialInboxReplyDelivery | null;
  private: SocialInboxReplyDelivery | null;
};
export type SocialInboxReplyCapability = {
  eligible: boolean;
  reason?: string | null;
  sender?: string;
  recipient?: string;
  maxLength?: number;
};
export type SocialInboxReplyOptions = {
  commentId: string;
  approvalToken: string;
  original: Pick<SocialInboxComment, 'authorName' | 'text' | 'updatedAt'>;
  public: SocialInboxReplyCapability;
  private: SocialInboxReplyCapability;
  canCreateContactLink: boolean;
  jobs: SocialInboxReplyJob[];
};
export type SocialInboxReplySubmit = {
  id: string;
  commentId: string;
  approvalToken: string;
  confirmed: true;
  publicText?: string;
  privateText?: string;
};
