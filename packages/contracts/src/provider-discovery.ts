import { z } from 'zod';

export const ProviderDiscoverySearchSchema = z
  .object({
    categoryId: z.string().trim().min(1).max(150),
    areaLabel: z.string().trim().min(1).max(100).optional(),
    pincode: z
      .string()
      .regex(/^[1-9]\d{5}$/)
      .optional(),
    position: z
      .object({
        latitude: z.number().finite().min(-90).max(90),
        longitude: z.number().finite().min(-180).max(180),
      })
      .strict()
      .optional(),
    radiusKm: z.number().positive().max(100).optional(),
    intent: z.string().trim().min(1).max(180).optional(),
    maxPrice: z.number().nonnegative().max(1e9).optional(),
    minRating: z.number().min(1).max(5).optional(),
    mode: z.enum(['home', 'center', 'online']).optional(),
    openNow: z.boolean().optional(),
    sort: z.enum(['closest', 'price', 'rating', 'relevance']).default('relevance'),
    limit: z.number().int().positive().max(50).default(20),
    offset: z.number().int().min(0).max(10000).default(0),
  })
  .strict()
  .refine(
    (v) => v.position || (v.radiusKm == null && v.sort !== 'closest'),
    'A radius or closest sort requires an approved location.'
  )
  .refine(
    (v) => !v.areaLabel || v.areaLabel.split(',').every((part) => part.trim()),
    'Enter a valid area.'
  );

export type ProviderDiscoverySearch = z.infer<typeof ProviderDiscoverySearchSchema>;
