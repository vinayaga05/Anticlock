import type { Notification } from '@/shared/api/notificationHooks';

const DAY_MS = 86_400_000;
const sections = [
  { key: 'today', title: 'Today' },
  { key: 'week', title: 'Last 7 days' },
  { key: 'month', title: 'Last 30 days' },
  { key: 'older', title: 'Older' },
] as const;

function calendarDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

export function notificationSections(pages: ReadonlyArray<{ notifications: readonly Notification[] }>, now = new Date()) {
  const categories = sections.map(section => ({ ...section, data: [] as Notification[] }));
  const today = calendarDay(now);
  const ids = new Set<string>();
  // Preserve the cursor order when entries share a serialized timestamp.
  for (const page of pages) {
    for (const item of page.notifications) {
      if (ids.has(item.id)) continue;
      ids.add(item.id);
      const daysAgo = today - calendarDay(new Date(item.createdAt));
      const category = daysAgo <= 0 ? 0 : daysAgo < 7 ? 1 : daysAgo < 30 ? 2 : 3;
      categories[category]!.data.push(item);
    }
  }
  return categories.filter(section => section.data.length > 0);
}

export function notificationTime(timestamp: string, now = new Date()) {
  const date = new Date(timestamp);
  const minutesAgo = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (!Number.isFinite(minutesAgo)) return '';
  if (minutesAgo < 1) return 'Just now';
  if (minutesAgo < 60) return `${minutesAgo}m ago`;
  if (minutesAgo < 24 * 60) return `${Math.floor(minutesAgo / 60)}h ago`;
  if (minutesAgo < 7 * 24 * 60) return `${Math.floor(minutesAgo / (24 * 60))}d ago`;
  return date.toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
}
