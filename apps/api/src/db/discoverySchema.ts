import { readFile } from 'node:fs/promises';
import { sql } from './client.js';

export async function applyDiscoverySchema() {
  // Operators enable extensions separately. Keep the standard PostgreSQL image usable.
  const rows = await sql`SELECT extname FROM pg_extension WHERE extname IN ('postgis','vector')`;
  const files = [
    'provider-discovery',
    'doctor-import',
    'local-directory',
    'local-directory-reference',
    'local-directory-services',
    'local-directory-google-place-id',
    'local-directory-google-details',
    'local-directory-google-recheck',
    'shop-directory-google-details',
    ...rows.map((row) => `discovery-${row.extname}`),
  ];
  const scripts = await Promise.all(
    files.map((file) =>
      readFile(new URL(`../../src/db/migrations/${file}.sql`, import.meta.url), 'utf8')
    )
  );
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('provider-discovery'))`;
    for (const script of scripts) await tx.unsafe(script).simple();
  });
  return files;
}
