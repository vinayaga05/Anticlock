import { useMemo } from 'react';
import { useMMKVString } from 'react-native-mmkv';
import { useAuth } from '@/shared/context/AuthProvider';
import { storage } from '@/shared/services/storage';
import { normalizeJobListing, type JobListing } from './jobsApi';

type JobActivity = {
  job: JobListing;
  saved: boolean;
  openedAt?: number;
  appliedAt?: number;
};

type ActivityAction = 'save' | 'open' | 'markApplied';

function timestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

export function readJobActivity(raw?: string): JobActivity[] {
  if (!raw) return [];
  let rows: unknown;
  try {
    rows = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];

  const seen = new Set<string>();
  return rows.flatMap(value => {
    if (!value || typeof value !== 'object') return [];
    const row = value as Record<string, unknown>;
    const job = normalizeJobListing(row.job);
    if (!job || seen.has(job.url)) return [];
    const saved = row.saved === true;
    const openedAt = timestamp(row.openedAt);
    if (!saved && !openedAt) return [];
    const appliedAt = openedAt ? timestamp(row.appliedAt) : undefined;
    seen.add(job.url);
    return [{ job, saved, openedAt, appliedAt }];
  });
}

export function updateJobActivity(
  entries: JobActivity[],
  job: JobListing,
  action: ActivityAction,
  now: number,
): JobActivity[] {
  const previous = entries.find(entry => entry.job.url === job.url);
  const entry: JobActivity = {
    job,
    saved: previous?.saved ?? false,
    openedAt: previous?.openedAt,
    appliedAt: previous?.appliedAt,
  };

  switch (action) {
    case 'save':
      entry.saved = !entry.saved;
      break;
    case 'open':
      entry.openedAt = now;
      break;
    case 'markApplied':
      if (!entry.openedAt || entry.appliedAt) return entries;
      entry.appliedAt = now;
      break;
  }

  const rest = entries.filter(item => item.job.url !== job.url);
  return entry.saved || entry.openedAt ? [entry, ...rest] : rest;
}

export function useJobActivity() {
  const { user } = useAuth();
  const owner = user?.id && user.id !== 'temporary-guest' ? user.id : undefined;
  const [raw, setRaw] = useMMKVString(
    `jobs_activity_v1:${owner ?? 'guest'}`,
    storage,
  );
  const entries = useMemo(
    () => (owner ? readJobActivity(raw) : []),
    [owner, raw],
  );

  const update = (job: JobListing, action: ActivityAction) => {
    if (!owner) return;
    const normalized = normalizeJobListing(job);
    if (!normalized) return;
    setRaw(current =>
      JSON.stringify(
        updateJobActivity(
          readJobActivity(current),
          normalized,
          action,
          Date.now(),
        ),
      ),
    );
  };

  return { enabled: Boolean(owner), entries, update };
}
