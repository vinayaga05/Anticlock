import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { activeCategory, query } from './coverage.js';
import { serviceOfferingView } from '../provider/serviceOfferingView.js';

export const eligibleOfferings = sql`
  FROM provider_service_offerings o JOIN providers p ON p.id=o.provider_id
  JOIN service_categories c ON o.category_id=c.id JOIN service_trees t ON t.id=c.tree_id
  JOIN mobile_users u ON u.id=p.mobile_user_id
  JOIN provider_applications a ON a.id=p.source_application_id AND a.mobile_user_id=u.id
  WHERE ${activeCategory} AND u.is_active AND p.status='active' AND NOT p.is_private
    AND p.business_type='SERVICE_PROVIDER' AND p.listing_review_status='approved'
    AND a.status='approved' AND a.business_type='SERVICE_PROVIDER'
    AND a.publication_visibility='public'
    AND (p.public_profile #> '{common,availability,temporarilyUnavailable}') IS DISTINCT FROM 'true'::jsonb
    AND (o.metadata->'available') IS DISTINCT FROM 'false'::jsonb`;

// No dynamic questionnaire answers, private contacts, coordinates or candidate data.
export const documentText = sql`left(concat_ws(' ',c.name,p.name,p.public_profile #>> '{common,profile,description}',
  CASE WHEN jsonb_typeof(o.metadata->'description')='string' THEN o.metadata->>'description' END),3000)`;

export type Embedder = { model: string; embed: (text: string) => Promise<number[]> };
const vector = z
  .array(z.number().finite())
  .min(1)
  .max(8192)
  .refine((values) => values.some((v) => v !== 0));

export function configuredEmbedder(): Embedder | undefined {
  const model = process.env.DISCOVERY_EMBEDDING_MODEL?.trim();
  const endpoint = process.env.DISCOVERY_EMBEDDING_URL?.trim();
  if (!model || !endpoint) return;
  const key = process.env.DISCOVERY_EMBEDDING_KEY?.trim();
  return {
    model,
    async embed(input) {
      const response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(3500),
        headers: {
          'Content-Type': 'application/json',
          ...(key ? { Authorization: `Bearer ${key}` } : {}),
        },
        body: JSON.stringify({ model, input }),
      });
      if (!response.ok) throw new Error(`Embedding request failed (${response.status})`);
      const body = (await response.json()) as { data?: { embedding: unknown }[] };
      return vector.parse(body.data?.[0]?.embedding);
    },
  };
}

// Bounded, resumable backfill. Recheck visibility and content before committing each response.
export async function indexOfferings(embedder: Embedder, run = query, after?: string) {
  if (!after) {
    await run(sql`DELETE FROM discovery_embeddings e WHERE NOT EXISTS (
      SELECT 1 ${eligibleOfferings} AND o.id=e.offering_id
      AND e.document_hash=md5(${documentText})
    )`);
  }
  const rows = await run<{
    id: string;
    doc: string;
    categoryId: string;
    pricingStartsAt: number | null;
    metadata: Record<string, unknown> | null;
  }>(sql`
    SELECT o.id,${documentText} AS doc,o.category_id AS "categoryId",o.pricing_starts_at AS "pricingStartsAt",o.metadata
    ${eligibleOfferings}
    ${after ? sql`AND o.id>${after}::uuid` : sql.empty()}
    AND NOT EXISTS (SELECT FROM discovery_embeddings e WHERE e.offering_id=o.id AND e.model=${
      embedder.model
    }
      AND e.document_hash=md5(${documentText}))
    ORDER BY o.id LIMIT 100`);
  let indexed = 0;
  for (const row of rows) {
    if (!serviceOfferingView(row, []).publicTerms.available) continue;
    const embedding = vector.parse(await embedder.embed(row.doc));
    const updated = await run(sql`
      INSERT INTO discovery_embeddings(offering_id,model,document_hash,embedding)
      SELECT o.id,${embedder.model},md5(${documentText}),${JSON.stringify(embedding)}::vector
      ${eligibleOfferings} AND o.id=${row.id} AND ${documentText}=${row.doc}
      ON CONFLICT(offering_id) DO UPDATE SET model=excluded.model,document_hash=excluded.document_hash,
        embedding=excluded.embedding,updated_at=now() RETURNING offering_id`);
    indexed += updated.length;
  }
  return { examined: rows.length, indexed, next: rows.length === 100 ? rows[99].id : null };
}
