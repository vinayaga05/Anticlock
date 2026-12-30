import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { ShopDirectoryPriceSchema } from '@anticlock/contracts';
import { sql } from '../db/client.js';

const text = z.string().trim().min(1).max(1000);
const link = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  });
const base = z.object({
  sourceId: z.string().uuid(),
  name: text,
  tamilName: text.nullable(),
  category: text,
  city: text.nullable(),
  address: text.nullable(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
const osm = base.extend({
  sourceName: z.literal('OpenStreetMap contributors'),
  license: z.literal('ODbL-1.0'),
  district: text,
  retrievedAt: z.string().datetime(),
  sourceUrl: z
    .string()
    .regex(/^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/),
  details: z
    .object({
      phone: text.optional(),
      email: text.optional(),
      website: link.optional(),
      openingHours: text.optional(),
      locality: text.optional(),
      ward: text.optional(),
      districtCode: z.string().regex(/^\d+$/),
      englishName: text.optional(),
      approximate: z.boolean(),
      sourceUpdatedAt: z.string().datetime(),
      shopTag: text,
    })
    .strict(),
});
const legacy = z.object({
  source: z.literal('TringoBiz'),
  retrievedAt: z.string().datetime(),
  shops: z.array(
    base.extend({
      hours: z.array(
        z.object({
          day: text,
          opensAt: text,
          closesAt: text,
          closed: z.boolean(),
        })
      ),
      sourceUrl: link.refine(
        (value) => new URL(value).origin === 'https://tringobiz.com'
      ),
    })
  ),
});
const catalog = z.object({
  checkedAt: z.string().date(),
  merchants: z.array(
    z.object({
      name: text,
      domains: z.array(text),
      products: z.array(
        z
          .object({
            name: text,
            url: link,
            imageUrl: link.optional(),
            unavailableOn: z.string().date().optional(),
            price: ShopDirectoryPriceSchema.optional(),
            correctsPrice: ShopDirectoryPriceSchema.optional(),
          })
          .strict()
      ),
    })
  ),
});
const domain = (url: string) => new URL(url).hostname.replace(/^www\./, '');
const file = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');
const dir = '../../../../docs/data/tn-shops/';

async function readBatch() {
  const old = legacy.parse(
    JSON.parse(await file('../../src/seed/tringobiz-directory.json'))
  );
  const { checkedAt, merchants } = catalog.parse(
    JSON.parse(await file(dir + 'merchant-products.json'))
  );
  const corrections = new Map<
    string,
    z.infer<typeof ShopDirectoryPriceSchema>
  >();
  for (const m of merchants)
    for (const p of m.products) {
      if (!p.url.startsWith('https://') || !m.domains.includes(domain(p.url)))
        throw Error('Unexpected merchant product URL');
      if (p.imageUrl) {
        const host = new URL(p.imageUrl).hostname;
        if (
          !p.imageUrl.startsWith('https://') ||
          !(
            m.domains.some((d) => host === d || host.endsWith('.' + d)) ||
            (host === 'cdn.shopify.com' && m.domains.includes('lastforest.in'))
          )
        )
          throw Error('Unexpected merchant image URL');
      }
      if (p.unavailableOn && p.price)
        throw Error('An unavailable product cannot have a current offer');
      if (p.correctsPrice) {
        if (p.price?.observedOn !== p.correctsPrice.observedOn)
          throw Error(
            'A price correction must identify the exact previous observation'
          );
        corrections.set(p.url, p.correctsPrice);
        delete p.correctsPrice;
      }
    }
  const rows = (await file(dir + 'records.jsonl'))
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const row = osm.parse(JSON.parse(line));
      const site = row.details.website;
      const merchant =
        site &&
        merchants.find(
          (m) =>
            m.domains.includes(domain(site)) &&
            (row.name.toLowerCase() === m.name.toLowerCase() ||
              row.name.toLowerCase().startsWith(m.name.toLowerCase() + ' '))
        );
      const merchantProducts = merchant
        ? merchant.products.map((p) => ({ ...p, checkedAt }))
        : [];
      return { ...row, hours: [], merchantProducts };
    });
  const batch = [
    ...rows,
    ...old.shops.map((row) => ({
      ...row,
      district: null,
      sourceName: old.source,
      license: null,
      retrievedAt: old.retrievedAt,
      details: {},
      merchantProducts: [],
    })),
  ];
  if (
    new Set(batch.map((r) => r.sourceId)).size !== batch.length ||
    new Set(batch.map((r) => r.sourceUrl)).size !== batch.length
  )
    throw Error('Duplicate source identity in shop import');
  return { batch, corrections };
}

try {
  const apply = process.argv.includes('--apply');
  const target = new URL(
    process.env.DATABASE_URL ?? 'postgres://localhost:5432/anticlock'
  );
  if (
    apply &&
    (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      target.search ||
      !['/anticlock', '/shop_directory_test'].includes(target.pathname) ||
      process.env.NODE_ENV === 'production')
  )
    throw Error('Shop snapshot import requires local Anticlock PostgreSQL.');
  const { batch, corrections } = await readBatch();
  const coverage = {
    dryRun: !apply,
    rows: batch.length,
    districts: new Set(batch.map((r) => r.district).filter(Boolean)).size,
    withProducts: batch.filter((r) => r.merchantProducts.length).length,
    uniqueProducts: new Set(
      batch.flatMap((r) => r.merchantProducts.map((p) => p.url))
    ).size,
  };
  if (apply) {
    const refreshProducts = process.argv.includes('--refresh-products');
    const migration = await file('../../src/db/migrations/shop-directory.sql');
    const inserted = await sql.begin(async (tx) => {
      await tx.unsafe(migration).simple();
      // Existing rows may have manual edits or be withheld. Never update or republish them.
      let count = 0;
      for (let start = 0; start < batch.length; start += 500) {
        const result = await tx`INSERT INTO shop_directory_entries
          (source_id,name,tamil_name,category,city,address,latitude,longitude,hours,source_url,
           retrieved_at,district,source_name,license,details,merchant_products)
          SELECT "sourceId",name,"tamilName",category,city,address,latitude,longitude,hours,"sourceUrl",
            "retrievedAt",district,"sourceName",license,details,"merchantProducts"
          FROM jsonb_to_recordset(${JSON.stringify(
            batch.slice(start, start + 500)
          )}::jsonb)
            AS r("sourceId" uuid,name text,"tamilName" text,category text,city text,address text,
              latitude float8,longitude float8,hours jsonb,"sourceUrl" text,"retrievedAt" timestamptz,
              district text,"sourceName" text,license text,details jsonb,"merchantProducts" jsonb)
          WHERE NOT EXISTS (SELECT 1 FROM shop_directory_entries old WHERE old.source_url=r."sourceUrl")
          ON CONFLICT (source_id) DO NOTHING`;
        count += result.count;
      }
      let updated = 0;
      if (refreshProducts) {
        for (const shop of batch) {
          const updates = shop.merchantProducts.filter(
            (product) =>
              product.price || product.imageUrl || product.unavailableOn
          );
          if (
            !updates.length ||
            shop.sourceName !== 'OpenStreetMap contributors'
          )
            continue;
          const [entry] =
            await tx`SELECT merchant_products FROM shop_directory_entries
            WHERE source_id = ${shop.sourceId} AND source_url = ${shop.sourceUrl}
              AND source_name = ${shop.sourceName} AND visible
            FOR UPDATE`;
          if (!entry) continue;
          const products = [...entry.merchant_products];
          for (const incoming of updates) {
            const index = products.findIndex(
              (product) => product.url === incoming.url
            );
            if (index < 0) {
              if (incoming.price) products.push(incoming);
              continue;
            }
            const current = products[index];
            if (
              current.name !== incoming.name ||
              current.checkedAt > incoming.checkedAt
            )
              continue;
            if (incoming.imageUrl && !current.imageUrl)
              current.imageUrl = incoming.imageUrl;
            if (
              incoming.unavailableOn &&
              !current.price &&
              !current.unavailableOn
            )
              current.unavailableOn = incoming.unavailableOn;
            const previous = corrections.get(incoming.url);
            const corrects =
              previous &&
              current.price &&
              current.price.paise === previous.paise &&
              current.price.observedOn === previous.observedOn &&
              current.price.variant === previous.variant &&
              ShopDirectoryPriceSchema.safeParse(current.price).success;
            if (
              incoming.price &&
              (!current.price ||
                corrects ||
                current.price.observedOn < incoming.price.observedOn) &&
              (!current.unavailableOn ||
                current.unavailableOn < incoming.price.observedOn)
            ) {
              current.price = incoming.price;
              delete current.unavailableOn;
            }
          }
          const result = await tx`UPDATE shop_directory_entries
            SET merchant_products = ${JSON.stringify(products)}::jsonb
            WHERE source_id = ${shop.sourceId}
              AND merchant_products IS DISTINCT FROM ${JSON.stringify(
                products
              )}::jsonb`;
          updated += result.count;
        }
      }
      return { count, updated };
    });
    console.log({
      ...coverage,
      inserted: inserted.count,
      preserved: batch.length - inserted.count,
      productRowsUpdated: inserted.updated,
    });
  } else console.log(coverage);
} finally {
  await sql.end();
}
