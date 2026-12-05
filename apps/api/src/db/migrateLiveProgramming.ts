import { readFile } from 'node:fs/promises';
import { sql } from './client.js';

export async function applyLiveProgrammingSchema() {
  const ddl = await readFile(new URL('../../src/db/migrations/knock-live-programming.sql', import.meta.url), 'utf8');
  await sql.begin(async transaction => {
    await transaction.unsafe(ddl).simple();
  });
}
