import { z } from 'zod';

export const BusinessPlanIdSchema = z.enum(['starter', 'professional', 'enterprise']);
export type BusinessPlanId = z.infer<typeof BusinessPlanIdSchema>;

export const BUSINESS_PLANS = {
  starter: { name: 'Starter', description: 'For businesses just getting started', amountPaise: 120_000 },
  professional: { name: 'Professional', description: 'For growing businesses', amountPaise: 249_900 },
  enterprise: { name: 'Enterprise', description: 'For established businesses and larger teams', amountPaise: 499_900 },
} as const satisfies Record<BusinessPlanId, { name: string; description: string; amountPaise: number }>;
