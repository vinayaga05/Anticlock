import { sql } from '../../db/client.js';
import { enabledInboxProviders } from './access.js';
import { deliverSocialInboxPushes } from './push.js';
import { mapPublishedPosts } from './store.js';
import { processMetaEvent, pollInboxPost, subscribeNextMetaAccount } from './sync.js';

export async function cleanInboxStorage() {
  await sql`DELETE FROM social_inbox_events WHERE expires_at<=now()`;
  await sql`DELETE FROM social_inbox_quota WHERE quota_day < current_date-7`;
  await sql`DELETE FROM social_inbox_comments WHERE id IN (
    SELECT id FROM social_inbox_comments WHERE observed_at<now()-interval '29 days'
    ORDER BY observed_at LIMIT 5000
  )`;
  await sql`DELETE FROM social_inbox_threads t WHERE activity_at<now()-interval '29 days'
    AND NOT EXISTS(SELECT 1 FROM social_inbox_comments c WHERE c.thread_id=t.id)`;
}

async function reportInboxHealth() {
  const counts = await sql`SELECT provider,sync_status,count(*)::integer AS count,
    extract(epoch FROM now()-min(due_at) FILTER (WHERE due_at<=now()))::integer AS oldest_due_seconds
    FROM social_inbox_posts GROUP BY provider,sync_status`;
  const [events] = await sql`SELECT count(*)::integer AS pending,
    extract(epoch FROM now()-min(created_at))::integer AS oldest_seconds
    FROM social_inbox_events WHERE NOT done AND expires_at>now()`;
  console.info(JSON.stringify({ metric: 'studio_social_inbox_health', counts, events }));
}

export function startSocialInboxWorkers() {
  const timers: ReturnType<typeof setTimeout>[] = [];
  const run = (name: string, task: () => Promise<boolean | void>, idle: number, fast = idle) => {
    const index = timers.length;
    async function tick() {
      let active: boolean | void = false;
      try {
        active = await task();
      } catch {
        console.warn(JSON.stringify({ metric: 'studio_social_inbox_worker_error', worker: name }));
      }
      timers[index] = setTimeout(tick, active ? fast : idle);
      timers[index].unref();
    }
    timers[index] = setTimeout(tick, 0);
    timers[index].unref();
  };
  // The retention sweep continues during a pause.
  run('retention', cleanInboxStorage, 15 * 60000);
  if (!enabledInboxProviders().length) return;
  run(
    'post_mapping',
    async () => {
      await mapPublishedPosts();
    },
    10000,
  );
  run('meta_events', processMetaEvent, 3500, 200);
  run('meta_subscription', subscribeNextMetaAccount, 60000, 1500);
  run('meta_reconcile', () => pollInboxPost('meta'), 7000, 700);
  run('youtube', () => pollInboxPost('youtube'), 10000, 1000);
  run('push', deliverSocialInboxPushes, 4000, 500);
  run('health', reportInboxHealth, 5 * 60000);
}
