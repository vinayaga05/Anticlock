import { sql } from './client.js';
import { applyDiscoverySchema } from './discoverySchema.js';

try {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL explicitly for the target database.');
  const [schema] = await sql`SELECT count(*)::int AS ready FROM information_schema.columns
    WHERE table_schema=current_schema() AND ((table_name IN ('provider_applications','providers') AND column_name='business_type')
      OR (table_name='provider_applications' AND column_name='publication_visibility'))`;
  if (schema.ready !== 3)
    throw new Error('This database needs the existing business type and publication migrations first.');
  console.log('Discovery migrations applied', await applyDiscoverySchema());
} finally {
  await sql.end();
}
