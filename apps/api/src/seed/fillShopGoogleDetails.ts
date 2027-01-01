import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { sql as database } from '../db/client.js';
import { query } from '../discovery/coverage.js';
import { settings } from '../discovery/photoLookup.js';
import { fillShopGoogleDetails } from '../shop/ShopGoogleDetails.js';
import {
  shopGoogleColumns,
  shopGoogleEligible,
  shopNeedsGoogleLookup,
  type ShopGoogleCacheRow,
} from '../shop/shopDirectoryGoogleCache.js';
import { runGoogleLookups } from './runGoogleLookups.js';
import { reuseServiceGoogleDetailsForShops } from './reuseServiceGoogleDetailsForShops.js';

const help = 'Usage: fillShopGoogleDetails.js (--dry-run | --limit=N | --all) [--rate=N] [--concurrency=N]';
class OperatorError extends Error {}

function integer(value: string | undefined, defaultValue: number, min: number, max: number) {
  if (value === undefined) return defaultValue;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max)
    throw new OperatorError(`Expected an integer between ${min} and ${max}.`);
  return number;
}

async function candidates() {
  const rows = await query<ShopGoogleCacheRow & { id: string }>(sql`
    SELECT source_id AS id, ${shopGoogleColumns}
    FROM shop_directory_entries
    WHERE visible AND ${shopGoogleEligible}
    ORDER BY (google_place_id IS NOT NULL) DESC, source_id
  `);
  return {
    eligible: rows.length,
    pending: rows.filter((row) => shopNeedsGoogleLookup(row, true)).map((row) => row.id),
  };
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        help: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        all: { type: 'boolean' },
        limit: { type: 'string' },
        rate: { type: 'string' },
        concurrency: { type: 'string' },
      },
    }));
  } catch {
    throw new OperatorError(help);
  }
  if (values.help) {
    console.log(help);
    return;
  }
  if ([values['dry-run'], values.all, values.limit !== undefined].filter(Boolean).length !== 1)
    throw new OperatorError(help);
  if (!process.env.DATABASE_URL?.trim())
    throw new OperatorError('Set DATABASE_URL for the intended database.');
  const rate = integer(values.rate, 120, 30, 600);
  const concurrency = integer(values.concurrency, 4, 1, 8);
  const limit = integer(values.limit, Infinity, 1, 100_000);
  if (values['dry-run']) {
    const state = await candidates();
    console.log(JSON.stringify({ eligible: state.eligible, pending: state.pending.length }));
    return;
  }
  const config = await settings(query);
  if (!config.enabled || !config.automatic)
    throw new OperatorError('Enable permitted Google directory lookups before running the import.');

  const connection = await database.reserve();
  try {
    // Share the provider import lock because both imports use the same Places quota.
    const [lock] = await connection`SELECT pg_try_advisory_lock(hashtext('service-directory-google-import')) AS acquired`;
    if (!lock?.acquired) throw new OperatorError('A Google directory import is already running.');
    try {
      const before = await candidates();
      const ids = before.pending.slice(0, limit);
      const selected = new Set(ids);
      const reused = await reuseServiceGoogleDetailsForShops(ids);
      const pending = (await candidates()).pending.filter((id) => selected.has(id));
      console.log(JSON.stringify({
        eligible: before.eligible, pending: before.pending.length,
        selected: ids.length, reused, toLookup: pending.length, rate, concurrency,
      }));
      const result = await runGoogleLookups(pending, rate, concurrency, fillShopGoogleDetails);
      const after = await candidates();
      const unfinished = after.pending.filter((id) => selected.has(id)).length;
      console.log(JSON.stringify({ ...result, pending: after.pending.length, unfinished }));
      if (result.stopped || unfinished || (values.all && after.pending.length))
        throw new OperatorError('The import is incomplete. Rerun it to process remaining shops.');
    } finally {
      await connection`SELECT pg_advisory_unlock(hashtext('service-directory-google-import'))`;
    }
  } finally {
    connection.release();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof OperatorError ? error.message : 'Shop Google import failed.');
  process.exitCode = 1;
} finally {
  await database.end({ timeout: 10 });
}
