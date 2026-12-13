import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { sql } from '../db/client.js';

const entry = z.object({
  sourceId: z.string().uuid(),
  name: z.string().min(1),
  tamilName: z.string().nullable(),
  category: z.string(),
  city: z.string(),
  address: z.string(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  hours: z.array(z.object({ day: z.string(), opensAt: z.string(), closesAt: z.string(), closed: z.boolean() })),
  sourceUrl: z.string().url().refine(value => new URL(value).hostname === 'tringobiz.com'),
});
try {
  const data = z.object({ source: z.literal('TringoBiz'), retrievedAt: z.string().datetime(), shops: z.array(entry).max(20) })
    .parse(JSON.parse(await readFile(new URL('../../src/seed/tringobiz-directory.json', import.meta.url), 'utf8')));
  if (process.argv.includes('--apply')) {
    const migration = await readFile(new URL('../../src/db/migrations/shop-directory.sql', import.meta.url), 'utf8');
    await sql.begin(async tx => {
      await tx.unsafe(migration).simple();
      for (const shop of data.shops) {
        await tx`INSERT INTO shop_directory_entries
          (source_id, name, tamil_name, category, city, address, latitude, longitude, hours, source_url, retrieved_at)
          VALUES (${shop.sourceId}, ${shop.name}, ${shop.tamilName}, ${shop.category}, ${shop.city},
            ${shop.address}, ${shop.latitude}, ${shop.longitude}, ${JSON.stringify(shop.hours)}::jsonb, ${shop.sourceUrl}, ${data.retrievedAt})
          ON CONFLICT (source_id) DO UPDATE SET name = excluded.name, tamil_name = excluded.tamil_name,
            category = excluded.category, city = excluded.city, address = excluded.address,
            latitude = excluded.latitude, longitude = excluded.longitude, hours = excluded.hours,
            source_url = excluded.source_url, retrieved_at = excluded.retrieved_at`;
      }
    });
    console.log(`Imported ${data.shops.length} attributed directory entries.`);
  } else {
    console.log(JSON.stringify({ dryRun: true, source: data.source, shops: data.shops.map(shop => ({ name: shop.name, city: shop.city })) }));
  }
} finally {
  await sql.end();
}
