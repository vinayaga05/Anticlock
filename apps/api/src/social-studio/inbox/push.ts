import { z } from 'zod';
import { sql } from '../../db/client.js';
import { notificationService } from '../../notifications/NotificationService.js';
import { canOpenSocialThread } from './read.js';

const routing = z.object({
  kind: z.literal('social-inbox-thread'),
  businessId: z.string().uuid(),
  threadId: z.string().uuid(),
  revision: z.string().regex(/^\d{1,19}$/),
});

export async function socialNotificationDataForViewer(userId: string, data: Record<string, unknown> | null) {
  const parsed = routing.safeParse(data);
  if (!parsed.success || !(await canOpenSocialThread(userId, parsed.data.businessId, parsed.data.threadId)))
    return { kind: 'social-unavailable' };
  const { kind, businessId, threadId } = parsed.data;
  return { kind, businessId, threadId };
}

export async function deliverSocialInboxPushes() {
  const queued = await sql`WITH pending AS (
      SELECT id FROM notifications WHERE type='social_comment' AND read_at IS NULL
        AND push_delivery->>'status' IN ('queued','sending')
        AND (push_delivery->>'status'='queued' OR (push_delivery->>'attemptedAt')::timestamptz<now()-interval '2 minutes')
        AND created_at>now()-interval '1 day'
      ORDER BY created_at,id LIMIT 10 FOR UPDATE SKIP LOCKED
    ) UPDATE notifications n SET push_delivery=jsonb_build_object('status','sending','attemptedAt',now())
      FROM pending WHERE n.id=pending.id RETURNING n.id,n.mobile_user_id,n.data`;
  const results = await Promise.allSettled(
    queued.map(async (row) => {
      const payload = routing.safeParse(row.data);
      const valid = async () => {
        if (!payload.success) return false;
        const [unread] = await sql`SELECT 1 FROM notifications WHERE id=${row.id} AND read_at IS NULL`;
        return (
          !!unread &&
          (await canOpenSocialThread(row.mobile_user_id, payload.data.businessId, payload.data.threadId))
        );
      };
      if (!(await valid())) {
        await sql`UPDATE notifications SET push_delivery='{"status":"suppressed"}'::jsonb,read_at=coalesce(read_at,now())
        WHERE id=${row.id}`;
        return;
      }
      await notificationService.deliverSocialCommentPush(row.id, row.mobile_user_id, valid);
    }),
  );
  if (results.some((result) => result.status === 'rejected'))
    console.warn(JSON.stringify({ metric: 'studio_social_push_retry' }));
  return queued.length > 0;
}
