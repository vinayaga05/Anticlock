import { z } from 'zod';
import type { db } from '../db/client.js';
import type { referralCampaigns, ReferralOffer } from '../db/referralSchema.js';

export type ReferralTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type ReferralDb = typeof db | ReferralTransaction;

const hour = 60 * 60 * 1_000;
export const daysAfter = (time: Date, days: number) => new Date(time.getTime() + days * 24 * hour);
export const hoursAfter = (time: Date, hours: number) => new Date(time.getTime() + hours * hour);

export const canUseCode = (rawCode: string) => /^[A-Z0-9]{5,16}$/.test(rawCode.trim().toUpperCase());
export const shareChannelSchema = z.enum(['whatsapp', 'contacts', 'more', 'copy_link', 'copy_code']);
export type ShareChannel = z.infer<typeof shareChannelSchema>;

export const referralsEnabled = () => process.env.KNOCK_REFERRALS_ENABLED === 'true';

export function inviteUrl(code: string) {
  const fallback = 'https://site.anticlock.online';
  const configured = process.env.REFERRALS_PUBLIC_WEB_ORIGIN;
  let origin = fallback;
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) origin = parsed.origin;
    } catch {
      // Keep invitations on a known HTTPS origin.
    }
  }
  return new URL('/r/' + code, origin).href;
}

export function campaignOffer(campaign: typeof referralCampaigns.$inferSelect): ReferralOffer {
  const { referrerRewardPaise, newUserRewardPaise, qualificationDays, creditExpiryDays, minimumPaidPaise,
    eligibleCategoryIds, refundHoldHours, startsAt, endsAt } = campaign;
  return { referrerRewardPaise, newUserRewardPaise, qualificationDays, creditExpiryDays, minimumPaidPaise,
    eligibleCategoryIds, refundHoldHours, startsAt: startsAt.toISOString(), endsAt: endsAt?.toISOString() ?? null };
}

export const campaignInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  paused: z.boolean().default(true),
  referrerRewardPaise: z.number().int().min(1).max(100_000_000).default(5_000),
  newUserRewardPaise: z.number().int().min(1).max(100_000_000).default(2_500),
  qualificationDays: z.number().int().min(1).max(365).default(30),
  creditExpiryDays: z.number().int().min(1).max(3650).default(90),
  minimumPaidPaise: z.number().int().min(1).max(1_000_000_000),
  eligibleCategoryIds: z.array(z.string().trim().min(1).max(120)).min(1).max(500),
  refundHoldHours: z.number().int().min(0).max(24 * 365),
  perUserCap: z.number().int().min(1).max(10_000),
  budgetPaise: z.number().int().min(0).max(2_147_483_647),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }).nullable(),
}).strict();
