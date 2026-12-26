import { z } from 'zod';

export const studioPlatforms = ['facebook', 'instagram', 'youtube', 'x', 'snapchat'] as const;
export type StudioPlatform = (typeof studioPlatforms)[number];
export const studioLabels = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube',
  x: 'X',
  snapchat: 'Snapchat',
} as const;
export const studioFormats = {
  facebook: ['Feed', 'Reel'],
  instagram: ['Post', 'Reel'],
  youtube: ['Video'],
  x: ['Post'],
  snapchat: ['Public Story', 'Spotlight'],
} as const;
export const studioImageBytes = 5 * 1024 * 1024;
export const studioVideoBytes = 32 * 1024 * 1024;
export const studioMaxAssets = 10;

// Planning a format never grants permission to publish. Only account-bound
// destinations will be eligible to become approved publish targets.
const title = z.string().max(250);
const text = z.string().max(10000);
export const studioKeywordSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^,<>\r\n]+$/);
export const studioHashtagSchema = z
  .string()
  .trim()
  .regex(/^#[\p{L}\p{M}\p{N}_]{1,48}$/u);
export const studioKeywordsSchema = z.array(studioKeywordSchema).max(12);
export const studioHashtagsSchema = z.array(studioHashtagSchema).max(12);
const copy = { text: text.optional(), hashtags: studioHashtagsSchema.optional() };
export const studioPlanSchema = z.discriminatedUnion('platform', [
  z.object({ platform: z.literal('facebook'), format: z.enum(studioFormats.facebook), ...copy }).strict(),
  z
    .object({
      platform: z.literal('instagram'),
      format: z.enum(studioFormats.instagram),
      coverMs: z.number().int().min(0).max(3600000).optional(),
      ...copy,
    })
    .strict(),
  z
    .object({
      platform: z.literal('youtube'),
      format: z.literal('Video'),
      ...copy,
      title: title.optional(),
      visibility: z.enum(['private', 'unlisted', 'public']),
      madeForKids: z.boolean().nullable(),
      tags: z.string().max(500),
      useSharedKeywords: z.boolean().optional(),
      category: z.string().max(80),
    })
    .strict(),
  z.object({ platform: z.literal('x'), format: z.literal('Post'), ...copy }).strict(),
  z.object({ platform: z.literal('snapchat'), format: z.enum(studioFormats.snapchat) }).strict(),
]);
export type StudioPlan = z.infer<typeof studioPlanSchema>;
export const studioContentSchema = z
  .object({
    title,
    text,
    description: text.optional(),
    keywords: studioKeywordsSchema.optional(),
    hashtags: studioHashtagsSchema.optional(),
    plans: z
      .array(studioPlanSchema)
      .max(studioPlatforms.length)
      .refine((plans) => new Set(plans.map((p) => p.platform)).size === plans.length, 'Duplicate platform.'),
  })
  .strict();
export const saveStudioDraftSchema = z
  .object({
    version: z.number().int().min(0).max(2147483646),
    content: studioContentSchema,
    assetIds: z
      .array(z.string().uuid().toLowerCase())
      .max(studioMaxAssets)
      .refine((ids) => new Set(ids).size === ids.length, 'Duplicate attachment.'),
  })
  .strict()
  .refine(
    (d) =>
      d.content.text.trim() || d.content.title.trim() || d.content.description?.trim() || d.assetIds.length,
    'Add a title, text or media before saving.',
  );
export type StudioContent = z.infer<typeof studioContentSchema>;
export type StudioSave = z.infer<typeof saveStudioDraftSchema>;
export type StudioAsset = {
  id: string;
  mime: 'image/jpeg' | 'image/png' | 'video/mp4';
  width: number;
  height: number;
  byteSize: number;
  durationMs: number | null;
};
export type StudioDraft = {
  id: string;
  version: number;
  updatedAt: string;
  content: StudioContent;
  assets: StudioAsset[];
};
export type StudioDraftSummary = {
  id: string;
  version: number;
  updatedAt: string;
  title: string;
  platforms: StudioPlatform[];
};
export type StudioBusiness = { id: string; name: string; role: 'owner' | 'admin' | 'content_creator' };

export function initialStudioPlan(platform: StudioPlatform): StudioPlan {
  if (platform === 'youtube')
    return { platform, format: 'Video', visibility: 'private', madeForKids: null, category: '', tags: '' };
  return studioPlanSchema.parse({ platform, format: studioFormats[platform][0] });
}

export function appendStudioHashtags(copy: string, hashtags: string[]) {
  const seen = new Set(
    (copy.match(/#[\p{L}\p{M}\p{N}_]+/gu) ?? []).map((tag) => tag.normalize('NFC').toLowerCase()),
  );
  const added = hashtags.filter((tag) => {
    const key = tag.normalize('NFC').toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!added.length) return copy;
  return [copy.trim() ? copy : '', added.join(' ')].filter(Boolean).join('\n\n');
}

// These are editing hints, not a substitute for account/format verification at approval.
export function studioPreview(shared: StudioContent, plan: StudioPlan, assets: StudioAsset[]) {
  const title = plan.platform === 'youtube' ? plan.title ?? shared.title : '';
  const copy =
    plan.platform === 'snapchat'
      ? ''
      : plan.text ?? (plan.platform === 'youtube' ? shared.description ?? shared.text : shared.text);
  const hashtags = plan.platform === 'snapchat' ? [] : plan.hashtags ?? shared.hashtags ?? [];
  const text = appendStudioHashtags(copy, hashtags);
  const issues: string[] = [];
  const singleVideo = assets.length === 1 && assets[0].mime === 'video/mp4';
  const hasVideo = assets.some((a) => a.mime === 'video/mp4');
  if (plan.format === 'Reel' || plan.format === 'Video' || plan.format === 'Spotlight') {
    if (!singleVideo) issues.push('Choose a single video for this format.');
  } else if (plan.platform === 'instagram') {
    if (!assets.length) issues.push('Add a photo for this post.');
    if (singleVideo) issues.push('Choose Reel for a single video.');
    if (assets.some((a) => a.mime === 'image/png')) issues.push('Choose JPEG images for Instagram.');
    if (assets.some((a) => !a.durationMs && (a.width / a.height < 0.8 || a.width / a.height > 1.91))) {
      issues.push('Use an image between 4:5 and 1.91:1. No cropping will be applied.');
    }
  } else if (plan.platform === 'snapchat') {
    if (assets.length !== 1) issues.push('Choose one photo or video for this Story.');
  } else {
    if (!text.trim() && !assets.length) issues.push('Add text or media.');
    if (hasVideo && !singleVideo) issues.push('Use a single video or photos only.');
    if (plan.platform === 'x' && assets.length > 4) issues.push('Use up to four photos.');
  }
  if (plan.platform === 'youtube') {
    if (!title.trim() || Array.from(title).length > 100) issues.push('Enter a title of 1–100 characters.');
    if (plan.madeForKids === null) issues.push('Select whether this video is made for kids.');
    if (new TextEncoder().encode(text).length > 5000) issues.push('Shorten the description to 5,000 bytes.');
  }
  if (plan.platform === 'instagram' && Array.from(text).length > 2200)
    issues.push('Shorten the caption to 2,200 characters.');
  if (plan.platform === 'x' && Array.from(text).length > 280)
    issues.push('Review the length for a standard X post.');
  return { title, text, issues };
}

export const studioOAuthProviders = ['facebook', 'instagram', 'youtube'] as const;
export type StudioOAuthProvider = (typeof studioOAuthProviders)[number];

export type StudioAccountChoice = {
  externalId: string;
  name: string;
  scopes: string[];
  tasks: string[];
  expiresAt: string | null;
};
export type StudioConnection = StudioAccountChoice & {
  id: string;
  provider: StudioOAuthProvider;
  status: 'connected' | 'needs_reconnect' | 'paused';
  checkedAt: string;
  canRevoke: boolean;
  publishFormats: string[];
  publishIssue: string | null;
};
export type StudioAccounts = {
  canManage: boolean;
  providers: {
    provider: StudioOAuthProvider;
    enabled: boolean;
    requestedScopes: string[];
  }[];
  accounts: StudioConnection[];
  pending: {
    flowId: string;
    provider: StudioOAuthProvider;
    expiresAt: string;
    reconnect: boolean;
    choices: StudioAccountChoice[];
  } | null;
};

const identifier = z.string().uuid().toLowerCase();
export const approvalSchema = z
  .object({
    id: identifier,
    draftId: identifier,
    version: z.number().int().positive(),
    targets: z
      .array(
        z
          .object({
            id: identifier,
            externalId: z.string().min(1).max(255),
            name: z.string().min(1).max(513),
            provider: z.enum(studioOAuthProviders),
          })
          .strict(),
      )
      .min(1)
      .max(20)
      .refine((list) => new Set(list.map((t) => t.id)).size === list.length),
    zone: z
      .string()
      .min(1)
      .max(96)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }),
    scheduledAt: z.string().datetime().nullable(),
    scheduleConsent: z.boolean(),
    youtubeConsent: z.boolean(),
    confirmed: z.literal(true),
  })
  .strict()
  .refine(
    (x) =>
      !!x.scheduledAt === x.scheduleConsent &&
      x.targets.some((t) => t.provider === 'youtube') === x.youtubeConsent,
  );
export type StudioApproval = z.infer<typeof approvalSchema>;
export const deliveryLabels = {
  scheduled: 'Scheduled',
  queued: 'Queued',
  uploaded: 'Uploaded',
  submitted: 'Submitted',
  processing: 'Processing',
  published: 'Published',
  failed: 'Failed',
  review: 'Needs review',
  needs_reconnect: 'Needs reconnect',
  canceled: 'Canceled',
};
export type DeliveryState = keyof typeof deliveryLabels;
export type StudioDelivery = {
  id: string;
  provider: StudioOAuthProvider;
  name: string;
  externalId: string;
  state: DeliveryState;
  detail: string | null;
  remoteId: string | null;
  nativeUrl: string | null;
  canCancel: boolean;
  canRetry: boolean;
  updatedAt: string;
};
export type StudioPublication = {
  id: string;
  draftId: string;
  version: number;
  title: string;
  scheduledAt: string | null;
  approvedAt: string;
  zone: string;
  targets: StudioDelivery[];
};

export function youtubeTags(raw: string) {
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}
export function effectiveStudioKeywords(
  shared: StudioContent,
  plan: Extract<StudioPlan, { platform: 'youtube' }>,
) {
  if (plan.tags.trim() || plan.useSharedKeywords === false) return youtubeTags(plan.tags);
  return shared.keywords ?? [];
}
export function publishingPreview(draft: StudioDraft, provider: StudioOAuthProvider) {
  const plan = draft.content.plans.find((p) => p.platform === provider);
  if (!plan || plan.platform === 'x' || plan.platform === 'snapchat') return null;
  const { assets } = draft;
  const { title, text, issues } = studioPreview(draft.content, plan, assets);
  const visibility = plan.platform === 'youtube' ? plan.visibility : 'public';
  const tags = plan.platform === 'youtube' ? effectiveStudioKeywords(draft.content, plan) : [];
  if (
    assets.length > studioMaxAssets ||
    assets.some(
      (a) =>
        a.width < 1 ||
        a.height < 1 ||
        a.byteSize <= 0 ||
        (a.mime === 'video/mp4'
          ? !a.durationMs || a.durationMs > 3600000 || a.byteSize > studioVideoBytes
          : a.byteSize > studioImageBytes),
    )
  )
    issues.push('Replace media outside Studio upload limits.');
  if (plan.platform === 'youtube') {
    if (/[<>]/.test(title + text))
      issues.push('Remove angle brackets from the YouTube title and description.');
    if (!/^[1-9]\d{0,4}$/.test(plan.category)) issues.push('Enter a valid numeric YouTube category ID.');
    if (tags.map((s) => (s.includes(' ') ? '"' + s + '"' : s)).join(',').length > 500)
      issues.push('Shorten YouTube tags to 500 characters including separators and quotes.');
  }
  if (plan.platform === 'instagram') {
    if (assets.some((a) => !a.durationMs && (a.width < 320 || a.width > 1440)))
      issues.push('Choose photos 320–1440 pixels wide or prepare a square copy.');
    if (
      assets.length > 1 &&
      assets.some((a) => Math.abs(a.width / a.height - assets[0].width / assets[0].height) > 0.001)
    )
      issues.push('Use the same aspect ratio for every carousel item to avoid cropping.');
    if (assets.length > 1 && assets.some((a) => a.width / a.height < 0.8 || a.width / a.height > 1.91))
      issues.push('Choose carousel media between 4:5 and 1.91:1.');
    if (
      assets.some(
        (a) =>
          a.durationMs &&
          (a.durationMs < 3000 || a.durationMs > (assets.length === 1 ? 900000 : 60000) || a.width > 1920),
      )
    )
      issues.push(
        'Use video up to 1920 pixels wide, 3–60 seconds for carousels or 3–900 seconds for a Reel.',
      );
    if (plan.format === 'Reel' && plan.coverMs !== undefined && plan.coverMs >= (assets[0]?.durationMs ?? 0))
      issues.push('Choose a cover frame within the Reel.');
  }
  if (
    plan.format === 'Reel' &&
    assets.some((a) => Math.abs(a.width / a.height - 9 / 16) > 0.005 || a.width < 540 || a.height < 960)
  )
    issues.push('Use a vertical 9:16 Reel, at least 540 × 960.');
  if (
    plan.platform === 'facebook' &&
    plan.format === 'Reel' &&
    assets.some((a) => !a.durationMs || a.durationMs < 3000 || a.durationMs > 90000)
  )
    issues.push('Use a 3–90 second Facebook Reel or choose Feed.');
  return { plan, title, text, visibility, tags, issues };
}
export type PublishingPreview = NonNullable<ReturnType<typeof publishingPreview>>;
