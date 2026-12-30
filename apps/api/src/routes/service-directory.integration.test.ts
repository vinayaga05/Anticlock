import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { before, after, describe, it } from "node:test";
const url = process.env.SERVICE_DIRECTORY_TEST_DATABASE_URL;
describe(
  "Service directory SQL, record semantics and access",
  { skip: !url },
  () => {
    let app: any, db: any;
    const ids = Array.from({ length: 6 }, () => randomUUID()),
      admin = randomUUID(),
      denied = randomUUID(),
      source = "QA " + randomUUID();
    const tokens: Record<string, string> = {};
    before(async () => {
      const target = new URL(url!);
      if (
        !["127.0.0.1", "localhost"].includes(target.hostname) ||
        target.pathname !== "/needs_directory_test"
      )
        throw Error("Isolated local database required");
      process.env.DATABASE_URL = url;
      process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = "false";
      db = (await import("../db/client.js")).sql;
      for (const file of [
        "local-directory.sql",
        "local-directory-services.sql",
        "shop-directory.sql",
      ])
        await db.unsafe(
          await readFile(
            new URL("../db/migrations/" + file, import.meta.url),
            "utf8"
          )
        );
      await db.unsafe(
        "CREATE TABLE IF NOT EXISTS users(id uuid PRIMARY KEY,email text,name text,is_active boolean); CREATE TABLE IF NOT EXISTS user_roles(user_id uuid,role_id text)"
      );
      await db`INSERT INTO users VALUES (${admin},'qa@example.test','QA',true),(${denied},'denied@example.test','Denied',true)`;
      await db`INSERT INTO user_roles VALUES (${admin},'ops')`;
      const { signToken } = await import("../lib/auth.js");
      for (const [key, sub, kind] of [
        ["admin", admin, "admin"],
        ["denied", denied, "admin"],
        ["mobile", admin, "mobile"],
      ] as const)
        tokens[key] = await signToken({
          sub,
          kind,
          roles: [],
          name: "QA",
          email: "qa@example.test",
          permissions: ["provider.read"],
        });
      for (let i = 0; i < 6; i++)
        await db`INSERT INTO local_directory_listings(id,external_key,kind,name,category,district,ward,ward_code,latitude,longitude,source_url,source_name,license,publishable,service_category_ids,details)
   VALUES (${ids[i]},${ids[i]},${i === 5 ? "practice" : "business"},${
          [
            "Z Near Agency",
            "A Far Agency",
            "Generic Restaurant",
            "Explicit Veg",
            "Withheld Property",
            "Existing Doctor",
          ][i]
        },'QA',${i === 1 ? "Tuticorin" : "Chennai"},${i === 0 ? "138" : null},${
          i === 0 ? "2003" : null
        },${i === 1 ? 9.9 : 13.0},${
          i === 1 ? 78.1 : 80.2
        },'https://example.test/source',${source},'QA only',${i !== 4},
   ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(
     i === 0 || i === 1
       ? ["home.jobs", "tree:home_services"]
       : i === 2
       ? ["tree:rooms_restaurant"]
       : i === 3
       ? ["tree:rooms_restaurant", "rooms.veg_restaurant"]
       : i === 4
       ? ["ecom.property"]
       : []
   )}::jsonb)),
   ${JSON.stringify({
     recordType:
       i < 2
         ? "employment_agency"
         : i === 4
         ? "property_business"
         : "food_business",
     availability: "unknown",
     retrievedAt: "2026-12-29T16:30:00Z",
     classificationEvidence: i === 3 ? { "diet:vegetarian": "only" } : {},
   })}::jsonb)`;
      await db`UPDATE local_directory_listings SET search_area='Adyar' WHERE id=${ids[0]}`;
      await db`UPDATE local_directory_listings SET search_area='Withheld area' WHERE id=${ids[4]}`;
      await db`UPDATE local_directory_listings SET latitude=NULL, longitude=NULL WHERE id=${ids[3]}`;
      const { Hono } = await import("hono");
      const { createServiceDirectoryRoutes } = await import(
        "./service-directory.js"
      );
      app = new Hono()
        .route("/public", createServiceDirectoryRoutes())
        .route("/admin", createServiceDirectoryRoutes(undefined, true));
    });
    after(async () => {
      if (!db) return;
      await db`DELETE FROM local_directory_listings WHERE id IN ${db(ids)}`;
      await db`DELETE FROM user_roles WHERE user_id IN ${db([admin, denied])}`;
      await db`DELETE FROM users WHERE id IN ${db([admin, denied])}`;
      await db.end();
    });
    async function get(path = "", token?: string) {
      const res = await app.request(path, {
        headers: token ? { Authorization: "Bearer " + token } : {},
      });
      return {
        status: res.status,
        body: await res.json(),
        cache: res.headers.get("Cache-Control"),
      };
    }
    const p = (q = "") =>
      "/public?source=" + encodeURIComponent(source) + (q ? "&" + q : "");
    it("public reads include published services only and preserve actual provider types", async () => {
      const r = await get(p());
      assert.equal(r.status, 200);
      assert.equal(r.body.total, 4);
      const agency = r.body.data.find((x: any) => x.id === ids[0]);
      assert.equal(agency.details.recordType, "employment_agency");
      assert.equal(agency.details.availability, "unknown");
      assert.equal((await get("/public/" + ids[4])).status, 404);
      assert.equal((await get("/public/" + ids[5])).status, 404);
      assert.equal((await get(p("visibility=all"))).body.total, 4);
    });
    it("scopes Google requests to IDs and protects the admin route", async () => {
      assert.equal((await get("/public/not-a-place/google")).status, 400);
      const path = "/admin/" + ids[0] + "/google";
      assert.equal((await get(path)).status, 401);
      assert.equal((await get(path, tokens.mobile)).status, 403);
      assert.equal((await get(path, tokens.denied)).status, 403);
      const { body, cache } = await get("/public/" + ids[0] + "/google");
      assert.equal(cache, "private, no-store");
      assert.equal(body, null);
    });
    it("returns online products only on a confirmed public provider detail", async () => {
      const site = "https://" + ids[0] + ".example.test";
      const product = {
        name: "Box",
        checkedAt: "2026-12-30",
        url: site + "/box",
        imageUrl: site + "/box.jpg",
        price: { paise: 20476, observedOn: "2026-12-30", variant: "250 g" },
      };
      const products = JSON.stringify([product]);
      const detail = async () =>
        (await get("/public/" + ids[0])).body.merchantProducts;
      await db`UPDATE local_directory_listings SET external_key=${
        "tn-needs-osm:node/" + ids[0]
      },
        source_url=${site}, details=details || jsonb_build_object('website',${site}::text)
        WHERE id=${ids[0]}`;
      try {
        for (const id of ids.slice(0, 3))
          await db`INSERT INTO shop_directory_entries (source_id,name,category,latitude,longitude,source_name,source_url,retrieved_at,details,merchant_products)
          VALUES (${id}, 'Z Near Agency','QA',13,80,'OpenStreetMap contributors',${
            site + id
          },now(),
            jsonb_build_object('website',${site}::text),${products}::jsonb)`;
        assert.deepEqual(await detail(), [product]);
        const { onlineProducts } = await import("../shop/onlineProducts.js");
        const { query } = await import("../discovery/coverage.js");
        assert.deepEqual(
          await onlineProducts(query, "Z Near Agency", site + "/"),
          [product]
        );
        assert.deepEqual(await onlineProducts(query, "Other agency", site), []);
        assert.deepEqual(
          await onlineProducts(query, "Z Near Agency", site + ".invalid"),
          []
        );
        assert.equal(
          (await get(p())).body.data.some((x: any) => x.merchantProducts),
          false
        );
        await db`UPDATE shop_directory_entries SET merchant_products='[]' WHERE source_id=${ids[1]}`;
        assert.deepEqual(await detail(), []);
        await db`UPDATE shop_directory_entries SET source_url=${site} WHERE source_id=${ids[0]}`;
        assert.deepEqual(await detail(), [product]);
        await db`UPDATE shop_directory_entries SET visible=false WHERE source_id=${ids[0]}`;
        assert.deepEqual(await detail(), []);
        await db`UPDATE shop_directory_entries SET visible=true, details='{}' WHERE source_id=${ids[0]}`;
        assert.deepEqual(await detail(), []);
      } finally {
        await db`DELETE FROM shop_directory_entries WHERE source_id IN ${db(
          ids
        )}`;
      }
    });
    it("requires live admin permission for lists, options and details", async () => {
      for (const path of ["/admin", "/admin/options", "/admin/" + ids[0]]) {
        assert.equal((await get(path)).status, 401);
        assert.equal((await get(path, tokens.denied)).status, 403);
        assert.equal((await get(path, tokens.mobile)).status, 403);
        assert.equal((await get(path, tokens.admin)).status, 200);
      }
      const r = await get(
        "/admin?source=" + encodeURIComponent(source) + "&visibility=all",
        tokens.admin
      );
      assert.equal(r.body.total, 5);
      assert.equal(r.cache, "private, no-store");
    });
    it("does not place unclassified restaurants under dietary sub-tabs", async () => {
      assert.equal((await get(p("treeId=rooms_restaurant"))).body.total, 2);
      const veg = (await get(p("categoryId=rooms.veg_restaurant"))).body;
      assert.deepEqual(
        veg.data.map((r: any) => r.id),
        [ids[3]]
      );
      assert.equal(
        (await get(p("categoryId=rooms.non_veg_restaurant"))).body.total,
        0
      );
    });
    it("combines search, district, ward number and ward LGD code", async () => {
      for (const ward of ["138", "2003"])
        assert.deepEqual(
          (await get(p("q=Near&district=chennai&ward=" + ward))).body.data.map(
            (r: any) => r.id
          ),
          [ids[0]]
        );
      assert.equal((await get(p("district=Madurai&ward=138"))).body.total, 0);
      for (const district of ["Tuticorin", "Thoothukudi"])
        assert.deepEqual(
          (await get(p("district=" + district))).body.data.map(
            (r: any) => r.id
          ),
          [ids[1]]
        );
      assert.equal((await get(p("q=%25%25"))).body.total, 0);
    });
    it("offers only published areas and prioritizes exact matches over nearby results", async () => {
      const options = await get("/public/areas?district=Chennai");
      assert.equal(options.status, 200);
      assert.equal(
        options.body.some((r: any) => r.searchArea === "Withheld area"),
        false
      );
      assert.ok(
        options.body.some(
          (r: any) => r.searchArea === "Adyar" && r.ward === "138"
        )
      );
      assert.equal((await get("/public/areas")).status, 400);
      for (const area of ["ward=138", "locality=adyar"]) {
        const query = "district=Chennai&" + area;
        assert.equal((await get(p(query))).body.total, 1);
        const nearby = await get(
          p(query + "&radiusKm=2&lat=13&lng=80.2&sort=nearest")
        );
        assert.deepEqual(
          nearby.body.data.map((r: any) => r.id),
          [ids[0], ids[2]]
        );
      }
      assert.equal((await get(p("radiusKm=2&lat=13&lng=80.2"))).body.total, 2);
      assert.equal((await get(p("district=Chennai"))).body.total, 3);
    });
    it("coalesces duplicate picker areas without losing mapped practice points", async () => {
      const area = "QA " + ids[2];
      try {
        await db`UPDATE local_directory_listings SET search_area=${area} WHERE id IN ${db(
          ids.slice(2, 4)
        )}`;
        await db`UPDATE local_directory_listings SET source_url='https://www.openstreetmap.org/node/4321'
                 WHERE id=${ids[5]}`;
        const areas = (await get("/public/areas?district=Chennai")).body;
        const chosen = areas.filter((r: any) => r.searchArea === area);
        assert.equal(chosen.length, 1);
        assert.equal(chosen[0].latitude, 13);
        assert.ok(
          areas.some(
            (r: any) =>
              r.sourceUrl === "https://www.openstreetmap.org/node/4321"
          )
        );
      } finally {
        await db`UPDATE local_directory_listings SET search_area=NULL WHERE id IN ${db(
          ids.slice(2, 4)
        )}`;
        await db`UPDATE local_directory_listings SET source_url='https://example.test/source' WHERE id=${ids[5]}`;
      }
    });
    it("sorts the full result set by distance before pagination", async () => {
      assert.equal(
        (await get(p("categoryId=home.jobs&limit=1"))).body.data[0].id,
        ids[1]
      );
      const r = await get(
        p("categoryId=home.jobs&limit=1&sort=nearest&lat=13&lng=80.2")
      );
      assert.equal(r.body.data[0].id, ids[0]);
      assert.equal(r.body.data[0].distanceKm, 0);
      assert.equal(r.body.total, 2);
      assert.equal(r.body.nextOffset, 1);
      const second = await get(
        p("categoryId=home.jobs&limit=1&offset=1&sort=nearest&lat=13&lng=80.2")
      );
      assert.equal(second.body.data[0].id, ids[1]);
      assert.equal(second.body.nextOffset, null);
    });
    it("rejects invalid filters and coordinates and never exposes writes", async () => {
      for (const q of [
        "radiusKm=2",
        "radiusKm=0&lat=13&lng=80",
        "limit=0",
        "offset=-1",
        "lat=91&lng=0",
        "lat=1",
        "sort=nearest",
        "visibility=verified",
      ])
        assert.equal((await get(p(q))).status, 400, q);
      assert.equal((await get("/public/not-a-uuid")).status, 400);
      assert.equal(
        (
          await app.request("/admin/" + ids[0], {
            method: "DELETE",
            headers: { Authorization: "Bearer " + tokens.admin },
          })
        ).status,
        404
      );
    });
  }
);
