import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { serviceCategories, serviceTrees } from '../db/schema.js';
import catalog from './catalog.json' with { type: 'json' };

type CatalogCategory = {
  id: string;
  treeId: string;
  name: string;
  sortOrder: number;
  parentId?: string | null;
  actionType?: string;
  status?: "published" | "draft";
};

export async function syncServiceCatalog(options: { onlyIfMissingTree?: string; migrationId?: string } = { migrationId: "needs-admin-selected-services-v2" }, database = db) {
  await database.transaction(async tx => {
    // Serialize seed and migration runs so a failed update cannot leave a partial catalog.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('knock-service-catalog'))`);
    if (options?.migrationId) {
      await tx.execute(sql`CREATE TABLE IF NOT EXISTS service_catalog_migrations (
        id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
      )`);
      const applied = await tx.execute(sql`SELECT id FROM service_catalog_migrations WHERE id = ${options.migrationId}`);
      if (applied.length) return;
    }
    if (options?.onlyIfMissingTree) {
      const [existing] = await tx
        .select({ id: serviceTrees.id })
        .from(serviceTrees)
        .where(eq(serviceTrees.id, options.onlyIfMissingTree));
      if (existing) return;
    }

    // Configure visibility once; retain IDs used by existing providers and bookings.
    await tx.update(serviceCategories).set({ status: "draft" });
    await tx.update(serviceTrees).set({ status: "draft" });
    for (const tree of catalog.trees) {
      const fields = {
        status: tree.status as "published" | "draft",
        name: tree.name,
        description: tree.description ?? null,
        icon: tree.icon ?? null,
        accentColor: tree.accentColor ?? null,
        sortOrder: tree.sortOrder,
      };
      await tx
        .insert(serviceTrees)
        .values({ id: tree.id, slug: tree.id, ...fields })
        .onConflictDoUpdate({
          target: serviceTrees.id,
          set: { ...fields, updatedAt: new Date() },
        });
    }

    for (const category of catalog.categories as CatalogCategory[]) {
      const { id, ...fields } = category;
      await tx
        .insert(serviceCategories)
        .values({ id, ...fields })
        .onConflictDoUpdate({
          target: serviceCategories.id,
          set: { ...fields, updatedAt: new Date() },
        });
    }
    if (options?.migrationId) {
      await tx.execute(sql`INSERT INTO service_catalog_migrations(id) VALUES (${options.migrationId})`);
    }
  });
}
