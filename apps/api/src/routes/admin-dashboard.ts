import { and, count, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import {
  auditLogs, contentPostReports, products, providerApplications, reelReports,
} from '../db/schema.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';

const activityLabels = {
  'provider_application.approve': 'Provider approved',
  'provider_application.request_changes': 'Provider changes requested',
  'provider_application.reject': 'Provider application rejected',
  'explore.product.approve': 'Product approved',
  'explore.product.request_changes': 'Product changes requested',
  'explore.product.reject': 'Product rejected',
  'explore.event.approve': 'Event approved',
  'explore.event.request_changes': 'Event changes requested',
  'explore.event.reject': 'Event rejected',
  'reel.publish': 'Clip published',
  'reel.unpublish': 'Clip taken off the feed',
  'moderation.action_taken': 'Report resolved',
  'roles.assign': 'Admin roles updated',
} as const;

export const adminDashboardRoutes = new Hono<AppEnv>();
adminDashboardRoutes.get('/', requireAuth, async c => {
  const auth = c.get('auth');
  if (auth.kind !== 'admin') {
    return c.json({ error: { code: 'forbidden', message: 'Admin session required' } }, 403);
  }

  const { permissions } = auth;
  const [providers, reports, shopProducts, activity] = await Promise.all([
    permissions.includes('provider.read')
      ? db.select({ total: count() }).from(providerApplications)
        .where(inArray(providerApplications.status, ['pending_review', 'submitted', 'under_review']))
        .then(([row]) => row.total)
      : null,
    permissions.includes('moderation.act')
      ? Promise.all([
        db.select({ total: count() }).from(reelReports).where(eq(reelReports.status, 'open')),
        db.select({ total: count() }).from(contentPostReports).where(eq(contentPostReports.status, 'open')),
      ]).then(([[reels], [posts]]) => reels.total + posts.total)
      : null,
    permissions.includes('catalog.read')
      ? db.select({ total: count() }).from(products)
        .where(and(eq(products.reviewStatus, 'pending_review'), isNotNull(products.ownerMobileUserId)))
        .then(([row]) => row.total)
      : null,
    permissions.includes('audit.read')
      ? db.select({
        id: auditLogs.id,
        action: auditLogs.action,
        createdAt: auditLogs.createdAt,
      }).from(auditLogs)
        .where(inArray(auditLogs.action, Object.keys(activityLabels)))
        .orderBy(desc(auditLogs.createdAt))
        .limit(6)
        .then(rows => rows.map(row => ({
          id: row.id,
          label: activityLabels[row.action as keyof typeof activityLabels],
          createdAt: row.createdAt.toISOString(),
        })))
      : null,
  ]);

  c.header('Cache-Control', 'no-store');
  return c.json({ queues: { providers, reports, products: shopProducts }, activity });
});
