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
        "local-directory-google-place-id.sql",
        "local-directory-google-details.sql",
        "local-directory-google-recheck.sql",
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
      await db.unsafe(`CREATE TABLE IF NOT EXISTS discovery_photo_settings (
        singleton boolean PRIMARY KEY, automatic boolean, retry_hours integer, refresh_hours integer
      ); INSERT INTO discovery_photo_settings(singleton,automatic,retry_hours,refresh_hours)
         VALUES(true,true,24,168) ON CONFLICT DO NOTHING`);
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
    it("shares confirmed Google details across admin and mobile, filling only gaps without expiring stored data", async (t) => {
      const originalKey = process.env.GOOGLE_PLACES_API_KEY;
      process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = "true";
      process.env.GOOGLE_PLACES_API_KEY = "qa-only";
      t.after(() => {
        process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = "false";
        if (originalKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
        else process.env.GOOGLE_PLACES_API_KEY = originalKey;
      });
      const place = {
        id: "qa-branch", displayName: { text: "Z Near Agency" },
        location: { latitude: 13, longitude: 80.2 },
        photos: [{ name: "places/qa-branch/photos/qa-image", authorAttributions: [
          { displayName: "QA Photographer", uri: "https://example.test/credit", photoUri: "omit-avatar" }
        ] }],
        googleMapsUri: "https://maps.google.com/?cid=123",
        rating: 4.2, userRatingCount: 20,
      };
      let searchResults = [place];
      let detailsStatus = 200;
      let photoUri = "https://example.test/live.jpg";
      let searches = 0;
      let editDuringSearch = false;
      const readRow = async () => (await db`SELECT * FROM local_directory_listings WHERE id=${ids[0]}`)[0];
      const masks: string[] = [];
      const upstream = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
        if (!url.includes("/media?")) masks.push(new Headers(init.headers).get("X-Goog-FieldMask")!);
        if (init.method === "POST") {
          searches++;
          if (editDuringSearch) await db`UPDATE local_directory_listings SET name='Renamed agency' WHERE id=${ids[0]}`;
          return Response.json({ places: searchResults });
        }
        if (url.includes("/media?")) return Response.json({ photoUri });
        assert.ok(url.endsWith("/places/qa-branch"));
        return detailsStatus === 200
          ? Response.json({ ...place, rating: 4.5, userRatingCount: 21 })
          : new Response(null, {status: detailsStatus});
      });
      const mobile = "/public/" + ids[0] + "/google";
      const before = await readRow();
      const first = await get("/admin/" + ids[0] + "/google", tokens.admin);
      assert.equal(first.body.photo.src, "https://example.test/live.jpg");
      assert.equal(first.body.rating, 4.2);
      const saved = await readRow();
      assert.equal(saved.google_details.expiresAt, undefined);
      assert.equal(saved.google_details.photo.src, first.body.photo.src);
      assert.deepEqual(saved.google_details.photo.authorAttributions, [
        { displayName: "QA Photographer", uri: "https://example.test/credit" },
      ]);
      assert.equal(saved.google_details.googleMapsUri, place.googleMapsUri);
      assert.ok(!JSON.stringify(saved.google_details).includes("places/qa-branch/photos"));
      assert.deepEqual({ ...saved, google_details: null, google_lookup_key: null }, { ...before, google_place_id: place.id });
      const next = await get(mobile);
      assert.deepEqual(next.body, first.body);
      for (const path of [p(), "/admin?source=" + encodeURIComponent(source)]) {
        const rows = (await get(path, path.startsWith("/admin") ? tokens.admin : undefined)).body.data;
        const row = rows.find((r: any) => r.id === ids[0]);
        assert.equal(row.googleLookupNeeded, false);
        assert.deepEqual(row.googleDetails, first.body);
        assert.ok(!("googleCache" in row || "branchKey" in row));
      }
      assert.deepEqual((await get("/public/" + ids[0])).body.googleDetails, first.body);
      assert.equal(upstream.mock.callCount(), 2);
      await db`UPDATE discovery_photo_settings SET automatic=false WHERE singleton`;
      try {
        const disabled = (await get("/public/" + ids[0])).body;
        assert.equal(disabled.googleDetails, undefined);
        assert.equal(disabled.googleLookupNeeded, false);
        assert.equal((await get(mobile)).body, null);
        assert.equal(upstream.mock.callCount(), 2);
      } finally {
        await db`UPDATE discovery_photo_settings SET automatic=true WHERE singleton`;
      }
      await db`UPDATE local_directory_listings SET google_details=google_details - 'photo' WHERE id=${ids[0]}`;
      const partial = (await get("/public/" + ids[0])).body;
      assert.equal(partial.googleLookupNeeded, true);
      assert.equal(partial.googleDetails.rating, 4.2);
      const repaired = (await get(mobile)).body;
      assert.equal(repaired.userRatingCount, 20);
      assert.equal(repaired.photo.src, first.body.photo.src);
      assert.match(masks.at(-1)!, /photos/);
      assert.doesNotMatch(masks.at(-1)!, /rating|userRatingCount/);
      await db`UPDATE local_directory_listings SET google_details=google_details || '{"userRatingCount":null}'::jsonb WHERE id=${ids[0]}`;
      const updated = (await get(mobile)).body;
      assert.equal(updated.rating, 4.2);
      assert.equal(updated.userRatingCount, 21);
      assert.match(masks.at(-1)!, /userRatingCount/);
      assert.doesNotMatch(masks.at(-1)!, /photos|rating/);
      assert.equal(upstream.mock.callCount(), 5);
      const failed = mobile + "?failedPhoto=" + first.body.photo.revision;
      photoUri = "https://example.test/replacement.jpg";
      const replacement = (await get(failed)).body;
      assert.equal(replacement.photo.src, photoUri);
      assert.match(masks.at(-1)!, /photos/);
      assert.doesNotMatch(masks.at(-1)!, /rating|userRatingCount/);
      assert.deepEqual((await get(failed)).body, replacement);
      assert.equal(upstream.mock.callCount(), 7);
      await db`UPDATE local_directory_listings SET name='Changed branch' WHERE id=${ids[0]}`;
      assert.equal((await get("/public/" + ids[0])).body.googleDetails, undefined);
      await db`UPDATE local_directory_listings SET name=${place.displayName.text} WHERE id=${ids[0]}`;
      await db`UPDATE local_directory_listings SET google_details=google_details - 'rating' WHERE id=${ids[0]}`;
      detailsStatus = 503;
      assert.equal((await get(mobile)).body.photo.src, photoUri);
      detailsStatus = 200;
      assert.equal((await get(mobile)).body.rating, 4.5);
      assert.match(masks.at(-1)!, /rating/);
      assert.doesNotMatch(masks.at(-1)!, /photos|userRatingCount/);
      await db`UPDATE local_directory_listings SET google_details=google_details || '{"expiresAt":1}'::jsonb WHERE id=${ids[0]}`;
      const requestCount = upstream.mock.callCount();
      assert.equal((await get("/public/" + ids[0])).body.googleDetails.rating, 4.5);
      assert.equal((await get(mobile)).body.photo.src, photoUri);
      assert.equal(upstream.mock.callCount(), requestCount);
      const adminRows = await get("/admin?google=complete&source=" + encodeURIComponent(source), tokens.admin);
      assert.deepEqual(adminRows.body.data.map((r: any) => r.id), [ids[0]]);
      assert.equal(searches, 1);
      await db`UPDATE local_directory_listings SET google_details=NULL WHERE id=${ids[0]}`;
      detailsStatus = 503;
      assert.equal((await get(mobile)).status, 503);
      assert.equal((await readRow()).google_place_id, place.id);
      detailsStatus = 404;
      editDuringSearch = true;
      searchResults = [{ ...place, id: "replacement" }];
      assert.equal((await get(mobile)).body, null);
      assert.equal((await readRow()).google_place_id, place.id);
      editDuringSearch = false;
      await db`UPDATE local_directory_listings SET name=${place.displayName.text} WHERE id=${ids[0]}`;
      searchResults.push({ ...place, id: "ambiguous" });
      assert.equal((await get(mobile)).body, null);
      assert.equal((await readRow()).google_place_id, null);
      assert.equal(searches, 3);
    });
    it("matches just the ID for complete licensed records and respects local images", async (t) => {
      const originalKey = process.env.GOOGLE_PLACES_API_KEY;
      process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = "true";
      process.env.GOOGLE_PLACES_API_KEY = "qa-only";
      const id = ids[1];
      t.after(async () => {
        process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = "false";
        if (originalKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
        else process.env.GOOGLE_PLACES_API_KEY = originalKey;
        await db`UPDATE local_directory_listings SET details=details-'image',rating=NULL,
          review_count=NULL,rating_source_url=NULL,google_place_id=NULL,google_details=NULL WHERE id=${id}`;
      });
      const image = {
        url: "https://upload.wikimedia.org/qa.jpg", author: "QA",
        sourceUrl: "https://commons.wikimedia.org/qa", caption: "QA",
        license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      };
      await db`UPDATE local_directory_listings SET details=jsonb_set(details,'{image}',${JSON.stringify(image)}::jsonb),
        rating=3.9, review_count=12, rating_source_url='https://example.test/local' WHERE id=${id}`;
      const masks: string[] = [];
      const place = { id: "far", displayName: { text: "A Far Agency" },
        location: { latitude: 9.9, longitude: 78.1 } };
      t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
        masks.push(new Headers(init.headers).get("X-Goog-FieldMask")!);
        return Response.json(init.method === "POST" ? { places: [place] } :
          { ...place, rating: 4.1, userRatingCount: 0 });
      });
      const path = "/public/" + id;
      assert.equal((await get(path)).body.googleLookupNeeded, true);
      assert.equal((await get(path + "/google")).body, null);
      const record = (await get(path)).body;
      assert.equal(record.googleLookupNeeded, false);
      assert.equal(record.rating, 3.9);
      assert.deepEqual(record.details.image, image);
      assert.equal((await get(path + "/google")).body, null);
      assert.equal(masks.length, 1);
      assert.doesNotMatch(masks[0]!, /rating|userRatingCount|photos/);
      await db`UPDATE local_directory_listings SET rating=NULL,review_count=NULL,rating_source_url=NULL WHERE id=${id}`;
      assert.equal((await get(path + "/google")).body.userRatingCount, 0);
      assert.doesNotMatch(masks[1]!, /photos/);
      assert.equal((await get(path)).body.googleLookupNeeded, false);
      assert.equal((await get(path + "/google")).body.rating, 4.1);
      assert.equal(masks.length, 2);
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
    it("guards live searches even though the stored directory is public", async () => {
      const photo = "/google-search/photo?placeId=test";
      assert.equal((await get("/public" + photo)).status, 401);
      assert.equal((await get("/public" + photo, tokens.admin)).status, 403);
      assert.equal((await get("/admin" + photo, tokens.denied)).status, 403);
      assert.equal((await get("/admin" + photo, tokens.mobile)).status, 403);
      assert.equal((await get("/admin" + photo, tokens.admin)).status, 404);
      const path = "/google-search?categoryId=fitness.yoga&district=Pondicherry";
      assert.equal((await get("/public" + path)).status, 401);
      assert.equal((await get("/public" + path, tokens.admin)).status, 403);
      assert.equal((await get("/admin" + path, tokens.denied)).status, 403);
      assert.equal((await get("/admin" + path, tokens.mobile)).status, 403);
      for (const [prefix, token] of [["/public", tokens.mobile], ["/admin", tokens.admin]]) {
        const response = await get(prefix + path, token);
        assert.equal(response.status, 404); // Live lookups are disabled in this suite.
        assert.equal((await get(prefix + path + "&q=override", token)).status, 400);
      }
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
    it("shares categorized practices with Pondicherry searches without exposing registrations", async () => {
      const id = ids[5];
      try {
        await db`UPDATE local_directory_listings SET district='Puducherry', category='Doctors',
          service_category_ids=ARRAY['health.doctors','tree:health'],search_area=${source} WHERE id=${id}`;
        for (const name of ["Puducherry", "Pondicherry", "Pondy"]) {
          const page = await get(p("district=" + name + "&categoryId=health.doctors"));
          assert.deepEqual(page.body.data.map((row: any) => row.id), [id]);
          assert.equal((await get(p("q=" + name + "%20Doctor"))).body.total, 1);
          const areas = await get("/public/areas?district=" + name);
          assert.ok(areas.body.some((a: any) => a.searchArea === source));
        }
        assert.equal((await get("/public/" + id)).body.kind, "practice");
        assert.equal((await get(p("district=Karaikal"))).body.total, 0);
        await db`UPDATE local_directory_listings SET registration_number='QA' WHERE id=${id}`;
        assert.equal((await get(p("district=Puducherry"))).body.total, 0);
        assert.equal((await get("/public/" + id)).status, 404);
      } finally {
        await db`UPDATE local_directory_listings SET district='Chennai', category='QA',
          registration_number=NULL, service_category_ids='{}',search_area=NULL WHERE id=${id}`;
      }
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
