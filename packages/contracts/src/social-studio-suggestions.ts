import { z } from 'zod';
import {
  studioFormats,
  studioHashtagsSchema,
  studioKeywordsSchema,
  studioPlatforms,
  type StudioContent,
} from './social-studio.js';

export const studioSuggestionFields = ['title', 'caption', 'description', 'keywords', 'hashtags'] as const;
export type StudioSuggestionField = (typeof studioSuggestionFields)[number];

const targetSchema = z.union([
  z.object({ platform: z.literal('shared') }).strict(),
  z
    .object({ platform: z.enum(studioPlatforms), format: z.string().min(1).max(32) })
    .strict()
    .refine(
      (target) => (studioFormats[target.platform] as readonly string[]).includes(target.format),
      'Invalid format.',
    ),
]);
export type StudioSuggestionTarget = z.infer<typeof targetSchema>;
export type StudioSuggestionCapability = { enabled: boolean; includesMedia: boolean };
export type StudioSuggestionResponse = {
  suggestions: Partial<Record<StudioSuggestionField, string>>;
  expiresAt: string;
};

export const studioSuggestionLimits = {
  title: 100,
  caption: 2200,
  description: 5000,
  keywords: 500,
  hashtags: 640,
  details: 1500,
  tone: 120,
  market: 120,
  transcript: 2000,
};

export function suggestionFieldsFor(target: StudioSuggestionTarget): readonly StudioSuggestionField[] {
  if (target.platform === 'shared') return studioSuggestionFields;
  if (target.platform === 'youtube') return ['title', 'description', 'keywords', 'hashtags'];
  if (target.platform === 'snapchat') return [];
  return ['caption', 'hashtags'];
}

export const studioSuggestionRequestSchema = z
  .object({
    language: z.enum(['en', 'ta']),
    target: targetSchema,
    fields: z
      .array(z.enum(studioSuggestionFields))
      .min(1)
      .max(studioSuggestionFields.length)
      .refine((fields) => new Set(fields).size === fields.length),
    title: z.string().trim().max(250),
    text: z.string().trim().max(10000),
    details: z.string().trim().max(studioSuggestionLimits.details).optional(),
    tone: z.string().trim().max(studioSuggestionLimits.tone).optional(),
    market: z.string().trim().max(studioSuggestionLimits.market).optional(),
    transcript: z.string().trim().max(studioSuggestionLimits.transcript).optional(),
    mediaId: z.string().uuid().toLowerCase().optional(),
  })
  .strict()
  .refine((request) => request.fields.every((field) => suggestionFieldsFor(request.target).includes(field)))
  .refine(
    (request) =>
      !!(request.title || request.text || request.details || request.transcript || request.mediaId),
    'Add post copy, product details, a transcript or an approved attachment.',
  );
export type StudioSuggestionRequest = z.infer<typeof studioSuggestionRequestSchema>;

export function studioSuggestionLimit(field: StudioSuggestionField, target: StudioSuggestionTarget) {
  return field === 'caption' && target.platform === 'x' ? 280 : studioSuggestionLimits[field];
}

function unique(items: string[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = item.normalize('NFC').toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function parseStudioSuggestion(
  field: StudioSuggestionField,
  value: unknown,
  target: StudioSuggestionTarget,
) {
  if (!suggestionFieldsFor(target).includes(field) || typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return null;
  const limit = studioSuggestionLimit(field, target);
  if (field === 'description' && new TextEncoder().encode(text).byteLength > limit) return null;
  if (Array.from(text).length > limit) return null;
  if ((field === 'title' || field === 'description') && /[<>]/.test(text)) return null;
  if (field === 'title' && /[\r\n]/.test(text)) return null;
  if (field === 'keywords') {
    const keywords = unique(
      text
        .split(',')
        .map((phrase) => phrase.trim())
        .filter(Boolean),
    );
    if (!keywords.length || !studioKeywordsSchema.safeParse(keywords).success) return null;
    const quoted = keywords.map((word) => (word.includes(' ') ? '"' + word + '"' : word)).join(',');
    const rendered = keywords.join(', ');
    if (quoted.length > limit || rendered.length > limit) return null;
    return rendered;
  }
  if (field === 'hashtags') {
    const hashtags = unique(text.split(/[\s,]+/u).filter(Boolean));
    if (!hashtags.length || !studioHashtagsSchema.safeParse(hashtags).success) return null;
    return hashtags.join(' ');
  }
  return text;
}

export function applyStudioSuggestion(
  content: StudioContent,
  target: StudioSuggestionTarget,
  field: StudioSuggestionField,
  value: string,
): StudioContent {
  const text = parseStudioSuggestion(field, value, target);
  if (!text) return content;
  if (target.platform === 'shared') {
    switch (field) {
      case 'title':
        return { ...content, title: text };
      case 'caption':
        return { ...content, text };
      case 'description':
        return { ...content, description: text };
      case 'keywords':
        return { ...content, keywords: text.split(', ') };
      case 'hashtags':
        return { ...content, hashtags: text.split(' ') };
    }
  }
  const index = content.plans.findIndex(
    (plan) => plan.platform === target.platform && plan.format === target.format,
  );
  const plan = content.plans[index];
  if (!plan || plan.platform === 'snapchat') return content;
  const plans = [...content.plans];
  if (field === 'hashtags') plans[index] = { ...plan, hashtags: text.split(' ') };
  else if (field === 'caption' || field === 'description') plans[index] = { ...plan, text };
  else if (plan.platform === 'youtube' && field === 'title') plans[index] = { ...plan, title: text };
  else if (plan.platform === 'youtube' && field === 'keywords')
    plans[index] = { ...plan, tags: text, useSharedKeywords: false };
  else return content;
  return { ...content, plans };
}
