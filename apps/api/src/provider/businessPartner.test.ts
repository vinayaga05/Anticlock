import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import {
  BusinessTypeSchema,
  ShopApplicationDraftSchema,
  SaveShopApplicationDraftRequestSchema,
  businessDiscoveryDomain,
} from "@anticlock/contracts";

describe("business partner contracts", () => {
  it("maps each business type to exactly one discovery domain", () => {
    assert.equal(
      businessDiscoveryDomain(BusinessTypeSchema.parse("SERVICE_PROVIDER")),
      "NEEDS"
    );
    assert.equal(
      businessDiscoveryDomain(BusinessTypeSchema.parse("ECOMMERCE_SELLER")),
      "SHOPS"
    );
    assert.equal(BusinessTypeSchema.safeParse("BOTH").success, false);
  });
  it("allows incomplete saved drafts, but rejects invalid supplied contact values", () => {
    const draft = ShopApplicationDraftSchema.parse({});
    assert.equal(draft.stage, "identity");
    assert.equal(draft.catalogue.products.length, 0);
    assert.equal(
      ShopApplicationDraftSchema.safeParse({ identity: { email: "invalid" } })
        .success,
      false
    );
    assert.equal(
      SaveShopApplicationDraftRequestSchema.safeParse({ draft }).success,
      false
    );
    assert.equal(
      SaveShopApplicationDraftRequestSchema.parse({
        expectedRevision: 0,
        draft,
      }).expectedRevision,
      0
    );
  });
  it("rejects fake confirmed pins and duplicate product references", () => {
    assert.equal(
      ShopApplicationDraftSchema.safeParse({ location: { pinConfirmed: true } })
        .success,
      false
    );
    assert.equal(
      ShopApplicationDraftSchema.safeParse({ location: { latitude: 13 } })
        .success,
      false
    );
    const product = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Phone",
      enquiryOnly: true,
    };
    assert.equal(
      ShopApplicationDraftSchema.safeParse({
        catalogue: { products: [product, product] },
      }).success,
      false
    );
  });
});

// Optional local PostgreSQL engine; CI can provide its installed module path.
// This executes the actual migration and triggers, without a production database.
const modulePath = process.env.PGLITE_MODULE_PATH;
describe(
  "business partner migration and database boundaries",
  { skip: !modulePath },
  () => {
    it("classifies conservatively, reruns safely and enforces persisted content types", async () => {
      const { PGlite } = await import(modulePath!);
      const db = new PGlite();
      const serviceApp = "10000000-0000-4000-8000-000000000001";
      const mixedApp = "10000000-0000-4000-8000-000000000002";
      const sellerApp = "10000000-0000-4000-8000-000000000003";
      const service = "20000000-0000-4000-8000-000000000001";
      const mixed = "20000000-0000-4000-8000-000000000002";
      const seller = "20000000-0000-4000-8000-000000000003";
      try {
        await db.exec(`
        CREATE TABLE provider_applications(id uuid PRIMARY KEY, mobile_user_id uuid, status text, updated_at timestamptz);
        CREATE TABLE providers(id uuid PRIMARY KEY, source_application_id uuid, status text, listing_review_status text);
        CREATE TABLE provider_application_services(application_id uuid);
        CREATE TABLE provider_service_offerings(provider_id uuid);
        CREATE TABLE products(id uuid DEFAULT gen_random_uuid(), author_provider_id uuid);
        INSERT INTO provider_applications(id) VALUES ('${serviceApp}'), ('${mixedApp}'), ('${sellerApp}');
        INSERT INTO providers(id, source_application_id) VALUES ('${service}', '${serviceApp}'), ('${mixed}', '${mixedApp}');
        INSERT INTO provider_application_services VALUES ('${serviceApp}'), ('${mixedApp}');
        INSERT INTO products(author_provider_id) VALUES ('${mixed}');
      `);
        const migration = await readFile(
          new URL(
            "../db/migrations/business-partner-types.sql",
            import.meta.url
          ),
          "utf8"
        );
        await db.exec(migration);
        await db.exec(migration);
        const classified = await db.query(
          "SELECT business_type FROM provider_applications ORDER BY id"
        );
        assert.deepEqual(
          classified.rows.map(
            (row: { business_type: string | null }) => row.business_type
          ),
          ["SERVICE_PROVIDER", null, null]
        );
        await db.query(
          "UPDATE provider_applications SET business_type = $1 WHERE id = $2",
          ["ECOMMERCE_SELLER", sellerApp]
        );
        await db.query(
          "INSERT INTO providers(id, source_application_id, business_type) VALUES ($1, $2, $3)",
          [seller, sellerApp, "ECOMMERCE_SELLER"]
        );
        await assert.rejects(
          db.query(
            "UPDATE provider_applications SET business_type = $1 WHERE id = $2",
            ["SERVICE_PROVIDER", sellerApp]
          ),
          /cannot be changed/
        );
        await assert.rejects(
          db.query(
            "INSERT INTO providers(id, source_application_id, business_type) VALUES (gen_random_uuid(), $1, $2)",
            [serviceApp, "ECOMMERCE_SELLER"]
          ),
          /must match/
        );
        await assert.rejects(
          db.query("INSERT INTO products(author_provider_id) VALUES ($1)", [
            service,
          ]),
          /discovery domain/
        );
        await assert.rejects(
          db.query("INSERT INTO products(author_provider_id) VALUES ($1)", [
            mixed,
          ]),
          /discovery domain/
        );
        await db.query("INSERT INTO products(author_provider_id) VALUES ($1)", [
          seller,
        ]);
        await assert.rejects(
          db.query("INSERT INTO provider_service_offerings VALUES ($1)", [
            seller,
          ]),
          /discovery domain/
        );
        await assert.rejects(
          db.query("INSERT INTO provider_application_services VALUES ($1)", [
            sellerApp,
          ]),
          /Only service applications/
        );
        await db.query("INSERT INTO provider_service_offerings VALUES ($1)", [
          service,
        ]);
        await db.exec(migration);
      } finally {
        await db.close();
      }
    });
  }
);
