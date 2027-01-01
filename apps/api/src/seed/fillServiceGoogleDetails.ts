import { parseArgs } from "node:util";
import { sql } from "drizzle-orm";
import { sql as database } from "../db/client.js";
import { mappedService } from "../directory/serviceDirectory.js";
import {
  googleCacheColumns,
  lookupKey,
  missingFields,
  readGoogleCache,
  type GoogleCacheRow,
} from "../directory/serviceGoogleCache.js";
import { query } from "../discovery/coverage.js";
import { settings } from "../discovery/photoLookup.js";
import { runGoogleLookups } from "./runGoogleLookups.js";
import { fillServiceGoogleDetails } from "../shop/ShopGoogleDetails.js";

type Candidate = GoogleCacheRow & {
  id: string;
  branchKey: string;
  recheckKey?: string | null;
  image: unknown;
  rating: number | null;
  reviewCount: number | null;
};

class OperatorError extends Error {}

function integer(value: string | undefined, fallback: number, min: number, max: number) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new OperatorError(`Expected an integer between ${min} and ${max}.`);
  }
  return n;
}

async function candidates(recheckUnmatched: boolean) {
  const rows = await query<Candidate>(sql`
    SELECT id, details->'image' AS image, rating, review_count AS "reviewCount",
           ${googleCacheColumns}
           ${recheckUnmatched ? sql`, google_recheck_key AS "recheckKey"` : sql.empty()}
    FROM local_directory_listings
    WHERE publishable AND latitude IS NOT NULL AND longitude IS NOT NULL
      AND ${mappedService}
    ORDER BY (google_place_id IS NOT NULL) DESC, id
  `);
  const pending = rows.filter((row) => {
    const fields = missingFields(row, readGoogleCache(row));
    const id = row.googlePlaceId ?? null;
    const key = lookupKey(row.branchKey, id, fields);
    if (recheckUnmatched) {
      return id === null && row.lookupKey === key && row.recheckKey !== key;
    }
    if (id && !Object.values(fields).some(Boolean)) return false;
    return row.lookupKey !== key;
  });
  return { eligible: rows.length, pending: pending.map((row) => row.id) };
}


const help = "Usage: fillServiceGoogleDetails.js (--dry-run | --limit=N | --all) [--recheck-unmatched] [--rate=N] [--concurrency=N]";

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        help: { type: "boolean" },
        "dry-run": { type: "boolean" },
        all: { type: "boolean" },
        limit: { type: "string" },
        "recheck-unmatched": { type: "boolean" },
        rate: { type: "string" },
        concurrency: { type: "string" },
      },
    }));
  } catch {
    throw new OperatorError(help);
  }
  if (values.help) {
    console.log(help);
    return;
  }
  if ([values["dry-run"], values.all, values.limit !== undefined].filter(Boolean).length !== 1) {
    throw new OperatorError(help);
  }
  if (!process.env.DATABASE_URL?.trim()) {
    throw new OperatorError("Set DATABASE_URL for the intended database.");
  }
  const rate = integer(values.rate, 120, 30, 600);
  const concurrency = integer(values.concurrency, 4, 1, 8);
  const limit = integer(values.limit, Infinity, 1, 100_000);
  const recheckUnmatched = values["recheck-unmatched"] === true;
  if (values["dry-run"]) {
    const state = await candidates(recheckUnmatched);
    console.log(JSON.stringify({ eligible: state.eligible, pending: state.pending.length }));
    return;
  }
  const config = await settings(query);
  if (!config.enabled || !config.automatic) {
    throw new OperatorError("Enable permitted Google directory lookups before running the import.");
  }

  // Serialize operator runs without holding a database transaction open.
  const connection = await database.reserve();
  try {
    const [lock] = await connection`SELECT pg_try_advisory_lock(hashtext('service-directory-google-import')) AS acquired`;
    if (!lock?.acquired) throw new OperatorError("A service Google import is already running.");
    try {
      const before = await candidates(recheckUnmatched);
      const ids = before.pending.slice(0, limit);
      const selected = new Set(ids);
      console.log(JSON.stringify({
        eligible: before.eligible, pending: before.pending.length, selected: ids.length,
        recheckUnmatched, rate, concurrency,
      }));
      const result = await runGoogleLookups(ids, rate, concurrency,
        id => fillServiceGoogleDetails(id, recheckUnmatched));
      const after = await candidates(recheckUnmatched);
      const unfinished = after.pending.filter((id) => selected.has(id)).length;
      console.log(JSON.stringify({ ...result, pending: after.pending.length, unfinished }));
      if (result.stopped || unfinished || (values.all && after.pending.length)) {
        throw new OperatorError("The import is incomplete. Rerun it to process remaining listings.");
      }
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
  // Database and upstream exceptions can contain parameters or credentials.
  console.error(error instanceof OperatorError ? error.message : "Service Google import failed.");
  process.exitCode = 1;
} finally {
  await database.end({ timeout: 10 });
}
