import { sql } from "drizzle-orm";
import {
  ShopDirectoryProductSchema,
  type ShopDirectoryProduct,
} from "@anticlock/contracts";
import type { Query } from "../discovery/coverage.js";

// Never use a nearby shop's prices as a service fee. The same OSM feature
// takes precedence, including a withheld listing or a cleared catalog.
// For additional branches, require a matching merchant name, official site
// and a single identical online catalog from multiple published branches.
export async function onlineProducts(
  run: Query,
  name: string,
  website?: string | null,
  sourceUrl?: string
): Promise<ShopDirectoryProduct[]> {
  if (!website && !sourceUrl) return [];
  const site = website?.replace(/\/+$/, "") || null;
  const matches = await run<{ products: ShopDirectoryProduct[] }>(sql`
    WITH same_feature AS (
      SELECT * FROM shop_directory_entries WHERE source_url=${sourceUrl ?? null}
    )
    SELECT merchant_products AS products FROM same_feature
      WHERE visible AND lower(name)=lower(${name})
        AND (rtrim(details->>'website','/')) IS NOT DISTINCT FROM ${site}::text
    UNION ALL
    SELECT CASE WHEN count(DISTINCT source_url) >= 2 THEN merchant_products ELSE '[]'::jsonb END AS products FROM shop_directory_entries
      WHERE NOT EXISTS (SELECT 1 FROM same_feature)
        AND visible AND source_name='OpenStreetMap contributors'
        AND rtrim(details->>'website','/')=${site}
        AND starts_with(lower(${name}) || ' ', lower(name) || ' ')
      GROUP BY merchant_products
  `);
  if (matches.length !== 1 || !Array.isArray(matches[0]?.products)) return [];
  return matches[0].products.flatMap((product) => {
    const checked = ShopDirectoryProductSchema.safeParse(product);
    return checked.success ? [checked.data] : [];
  });
}
