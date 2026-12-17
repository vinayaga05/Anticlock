import type { MiddlewareHandler } from 'hono';

// Fixed labels and minute buckets bound memory and exclude provider identifiers and URLs.
const operations = [
  ['Directory counts', /^\/admin\/provider-discovery\/candidate-counts$/],
  ['Admin directory', /^\/admin\/provider-discovery\/candidates\/?$/],
  ['Admin media', /^\/admin\/provider-discovery\/candidates\/[^/]+\/media\/[^/]+$/],
  [
    'Admin photo lookup',
    /^\/admin\/provider-discovery\/candidates\/[^/]+\/google-photos(?:\/refresh)?$/,
  ],
  ['Admin review lookup', /^\/admin\/provider-discovery\/candidates\/[^/]+\/google-reviews$/],
  [
    'Admin uploads',
    /^\/admin\/media\/(?:upload-url|upload-sessions(?:\/[^/]+\/content)?|[^/]+\/complete)$/,
  ],
  ['Marketplace list', /^\/v1\/marketplace\/providers(?:\/search|\/)?$/],
  ['Public profile', /^\/v1\/(?:business-profiles|marketplace\/providers)\/[^/]+$/],
  ['Mobile photo lookup', /^\/v1\/marketplace\/providers\/[^/]+\/google-photo(?:\/media)?$/],
  ['Public media files', /^\/v1\/media\/file\//],
] as const;
type Operation =
  | (typeof operations)[number][0]
  | 'Google search'
  | 'Google details'
  | 'Google photo';
type Event =
  | 'joined'
  | 'idReused'
  | 'deferred'
  | 'unmatched'
  | 'noPhoto'
  | 'matched'
  | 'disabled'
  | 'throttled';
const counters = () => ({
  joined: 0,
  idReused: 0,
  deferred: 0,
  unmatched: 0,
  noPhoto: 0,
  matched: 0,
  disabled: 0,
  throttled: 0,
});
const totals = () => ({ requests: 0, errors: 0, rateLimited: 0, ms: 0, maxMs: 0, bytes: 0 });
const bucket = () => ({
  events: counters(),
  rows: new Map<Operation, ReturnType<typeof totals>>(),
});

export class MediaMetrics {
  private buckets = new Map<number, ReturnType<typeof bucket>>();
  private started = Date.now();
  private current() {
    const minute = Math.floor(Date.now() / 60000);
    if (!this.buckets.has(minute)) {
      for (const key of this.buckets.keys())
        if (key <= minute - 60 || key > minute) this.buckets.delete(key);
      this.buckets.set(minute, bucket());
    }
    return this.buckets.get(minute)!;
  }
  event(key: Event) {
    this.current().events[key]++;
  }
  record(name: Operation, status: number, ms: number, bytes = 0) {
    const rows = this.current().rows;
    const row = rows.get(name) ?? totals();
    row.requests++;
    row.errors += Number(status >= 400);
    row.rateLimited += Number(status === 429);
    row.ms += ms;
    row.maxMs = Math.max(row.maxMs, ms);
    row.bytes += bytes;
    rows.set(name, row);
  }
  snapshot() {
    this.current();
    const events = counters();
    const rows = new Map<Operation, ReturnType<typeof totals>>();
    for (const item of this.buckets.values()) {
      for (const key of Object.keys(events) as Event[]) events[key] += item.events[key];
      for (const [name, part] of item.rows) {
        const row = rows.get(name) ?? totals();
        for (const key of Object.keys(row) as (keyof typeof row)[])
          row[key] = key === 'maxMs' ? Math.max(row[key], part[key]) : row[key] + part[key];
        rows.set(name, row);
      }
    }
    let estimateUsd: number | null = 0;
    for (const [name, env] of [
      ['Google search', 'GOOGLE_SEARCH_USD_PER_1000'],
      ['Google details', 'GOOGLE_DETAILS_USD_PER_1000'],
      ['Google photo', 'GOOGLE_PHOTO_USD_PER_1000'],
    ] as const) {
      const count = rows.get(name)?.requests ?? 0;
      if (!count) continue;
      const price = Number(process.env[env]);
      if (!process.env[env]?.trim() || !Number.isFinite(price) || price < 0) {
        estimateUsd = null;
        break;
      }
      estimateUsd += (price * count) / 1000;
    }
    return {
      estimateUsd,
      since: new Date(
        Math.max(this.started, (Math.floor(Date.now() / 60000) - 59) * 60000)
      ).toISOString(),
      events,
      operations: Array.from(rows, ([name, { ms, ...row }]) => ({
        name,
        ...row,
        meanMs: Math.round(ms / row.requests),
      })),
    };
  }
}
export const mediaMetrics = new MediaMetrics();
export const monitorMedia: MiddlewareHandler = async (c, next) => {
  const operation = operations.find(([, pattern]) => pattern.test(c.req.path));
  if (!operation || c.req.method === 'OPTIONS') return next();
  const start = performance.now();
  try {
    await next();
  } finally {
    const bytes = c.req.method === 'HEAD' ? 0 : Number(c.res.headers.get('content-length')) || 0;
    mediaMetrics.record(operation[0], c.res.status, Math.round(performance.now() - start), bytes);
  }
};
