import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../db/schema.js';
import catalog from './catalog.json' with { type: 'json' };

it('restores the catalog once, retaining existing IDs and later admin edits', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const root = postgres(process.env.TEST_DATABASE_URL!, { max: 1 });
  const namespace = `needs_restore_${randomUUID().replaceAll('-', '')}`;
  await root`CREATE SCHEMA ${root(namespace)}`;
  const connection = postgres(process.env.TEST_DATABASE_URL!, { max: 1, connection: { search_path: namespace } });
  try {
    await connection`CREATE TABLE service_trees (
      id text PRIMARY KEY, slug text NOT NULL UNIQUE, name text NOT NULL, description text, icon text,
      accent_color text, sort_order integer NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'published',
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    )`;
    await connection`CREATE TABLE service_categories (
      id text PRIMARY KEY, tree_id text REFERENCES service_trees(id), parent_id text, name text NOT NULL,
      description text, icon text, action_type text, sort_order integer NOT NULL DEFAULT 0,
      status text NOT NULL DEFAULT 'published', created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`;
    await connection`INSERT INTO service_trees(id,slug,name) VALUES ('home_services','home_services','Needs')`;
    await connection`INSERT INTO service_categories(id,tree_id,name,parent_id) VALUES
      ('home.plumber','home_services','Plumbing & Carpentry',NULL),
      ('home.carpenter','home_services','Carpenter','home.plumber'),
      ('custom.existing','home_services','Custom existing service',NULL)`;
    const { syncServiceCatalog, syncCatalogServerImages } = await import('./serviceCatalog.js');
    const database = drizzle(connection, { schema });
    const options = { migrationId: 'needs-admin-selected-services-v2' };
    await syncServiceCatalog(options, database);
    const rows = await connection`SELECT * FROM service_categories`;
    assert.equal(rows.length, catalog.categories.length + 1);
    assert.equal(rows.find(row => row.id === 'home.plumber')?.name, 'Plumbing & Carpenter');
    assert.equal(rows.find(row => row.id === 'home.carpenter')?.parent_id, 'home.plumber');
    assert.ok(rows.some(row => row.id === 'services.e_sevai'));
    assert.ok(rows.some(row => row.id === 'course.ai'));
    assert.equal(rows.find(row => row.id === 'custom.existing')?.status, 'draft');
    assert.equal(rows.filter(row => row.status === 'published').length,90);
    assert.equal((await connection`SELECT * FROM service_trees WHERE status='published'`).length,10);
    assert.equal(rows.find(row => row.id === 'beauty.massage')?.tree_id,'fitness');
    await connection`UPDATE service_trees SET name='Admin edited tree' WHERE id='home_services'`;
    await connection`UPDATE service_categories SET name='Admin edited service', status='draft' WHERE id='home.plumber'`;
    await syncServiceCatalog(options, database);
    const [tree] = await connection`SELECT name FROM service_trees WHERE id='home_services'`;
    const [category] = await connection`SELECT name FROM service_categories WHERE id='home.plumber'`;
    assert.equal(tree.name, 'Admin edited tree');
    assert.equal(category.name, 'Admin edited service');
    assert.equal((await connection`SELECT status FROM service_categories WHERE id='home.plumber'`)[0]?.status,'draft');
    // Simulate an already deployed v2 catalog with later admin customizations.
    await connection`DELETE FROM service_categories WHERE tree_id='entertainment'`;
    await connection`DELETE FROM service_trees WHERE id='entertainment'`;
    await connection`UPDATE service_categories SET image_url='https://example.com/custom.webp' WHERE id='health.pharmacy'`;
    await syncCatalogServerImages(database);
    assert.equal((await connection`SELECT name,status FROM service_categories WHERE id='home.plumber'`)[0]?.status,'draft');
    assert.equal((await connection`SELECT name FROM service_trees WHERE id='home_services'`)[0]?.name,'Admin edited tree');
    assert.equal((await connection`SELECT image_url FROM service_categories WHERE id='health.pharmacy'`)[0]?.image_url,'https://example.com/custom.webp');
    assert.equal((await connection`SELECT id FROM service_categories WHERE tree_id='entertainment' AND status='published'`).length,9);
    await connection`UPDATE service_categories SET image_url=NULL WHERE id='entertainment.food'`;
    await syncCatalogServerImages(database);
    assert.equal((await connection`SELECT image_url FROM service_categories WHERE id='entertainment.food'`)[0]?.image_url,null);
    assert.equal((await connection`SELECT * FROM service_catalog_migrations`).length, 2);
  } finally {
    await connection.end({ timeout: 5 });
    await root`DROP SCHEMA ${root(namespace)} CASCADE`;
    await root.end({ timeout: 5 });
  }
});
