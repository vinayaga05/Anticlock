import { sql } from '../db/client.js';
import { z } from 'zod';
import { configuredEmbedder, indexOfferings } from '../discovery/embeddings.js';

try {
  const embedder = configuredEmbedder();
  if (!embedder)
    throw new Error('Configure DISCOVERY_EMBEDDING_URL and DISCOVERY_EMBEDDING_MODEL first.');
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL explicitly for the target database.');
  const after = z.string().uuid().optional().parse(process.argv[2]);
  console.log(await indexOfferings(embedder, undefined, after));
} finally {
  await sql.end();
}
