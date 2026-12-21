import { z } from 'zod';

export const AnalyticsInstallationSchema = z.object({
  firebaseAppId: z.string().max(100).regex(/^1:\d+:(ios|android):[a-f0-9]+$/i),
  appInstanceId: z.string().regex(/^[a-f0-9]{32}$/i),
}).strict();

export const AnalyticsAttributionSchema = AnalyticsInstallationSchema.extend({
  sessionId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
});
export type AnalyticsInstallation = z.infer<typeof AnalyticsInstallationSchema>;
export type AnalyticsAttribution = z.infer<typeof AnalyticsAttributionSchema>;

// Invalid optional telemetry must not reject an otherwise valid user action.
export const OptionalAnalyticsAttributionSchema = z.unknown().optional().transform(input => {
  const parsed = AnalyticsAttributionSchema.safeParse(input);
  return parsed.success ? parsed.data : undefined;
});
