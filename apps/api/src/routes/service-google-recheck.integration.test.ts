import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";

const url = process.env.SERVICE_GOOGLE_RECHECK_TEST_DATABASE_URL;

describe("Service directory Google address recheck", { skip: !url }, () => {
  let db: typeof import("../db/client.js").sql;
  let fill: typeof import("../shop/ShopGoogleDetails.js").fillServiceGoogleDetails;
  const ids: string[] = [];

  before(async () => {
    const target = new URL(url!);
    assert.ok(["127.0.0.1", "localhost"].includes(target.hostname));
    assert.equal(target.pathname, "/service_google_recheck_test");
    process.env.DATABASE_URL = url;
    process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = "true";
    process.env.GOOGLE_PLACES_API_KEY = "qa-only";
    db = (await import("../db/client.js")).sql;
    fill = (await import("../shop/ShopGoogleDetails.js")).fillServiceGoogleDetails;

    for (const file of [
      "local-directory",
      "local-directory-services",
      "local-directory-google-place-id",
      "local-directory-google-details",
      "local-directory-google-recheck",
    ]) {
      await db.unsafe(await readFile(new URL(`../db/migrations/${file}.sql`, import.meta.url), "utf8"));
    }
    await db.unsafe(`CREATE TABLE IF NOT EXISTS discovery_photo_settings (
      singleton boolean PRIMARY KEY, automatic boolean, retry_hours int, refresh_hours int
    ); INSERT INTO discovery_photo_settings VALUES(true,true,24,168) ON CONFLICT DO NOTHING`);
  });

  after(async () => {
    if (!db) return;
    await db`DELETE FROM local_directory_listings WHERE id = ANY(${ids}::uuid[])`;
    await db.end();
  });

  async function provider(name: string, address: string | null) {
    const id = randomUUID();
    ids.push(id);
    await db`
      INSERT INTO local_directory_listings (
        id, external_key, kind, name, address, category, district, latitude, longitude,
        source_url, source_name, license, publishable, service_category_ids
      ) VALUES (
        ${id}, ${id}, 'business', ${name}, ${address}, 'Cake & Sweet Stall', 'Chennai', 13, 80.2,
        'https://example.test/source', 'QA', 'QA', true, ARRAY['rooms.cake_sweet_stall']
      )
    `;
    return id;
  }

  async function stored(id: string) {
    const [row] = await db`
      SELECT google_place_id AS place, google_lookup_key AS checked, google_recheck_key AS rechecked,
        google_details AS details FROM local_directory_listings WHERE id=${id}
    `;
    assert.ok(row);
    return row;
  }

  it("uses the shorter branch query and saves only a confirmed result", async (t) => {
    const id = await provider("Ram & Sons", "No 11, Gandhi Road, Chennai, 600005");
    const name = { text: "Ram and Sons" };
    const location = { latitude: 13.0003, longitude: 80.2 };
    const good = {
      id: "right-branch", displayName: name, location,
      formattedAddress: "11, Gandhi Rd, Chennai, 600005",
      rating: 4.5, userRatingCount: 20, googleMapsUri: "https://maps.google.com/?cid=123",
    };
    const upstream = t.mock.method(globalThis, "fetch", async (url: string, input: RequestInit) => {
      if (url.endsWith("/places/right-branch")) {
        assert.equal(input.method, "GET");
        return Response.json({ ...good, rating: 4.7, userRatingCount: 99 });
      }
      assert.ok(url.endsWith("places:searchText"));
      const body = JSON.parse(String(input.body));
      if (body.locationBias.circle.radius === 1000) return Response.json({ places: [] });
      assert.equal(body.textQuery, "Ram & Sons, No 11, Gandhi Road");
      assert.equal(body.locationBias.circle.radius, 250);
      assert.equal(body.pageSize, 20);
      assert.match(new Headers(input.headers).get("X-Goog-FieldMask")!, /businessStatus/);
      return Response.json({ places: [
        good,
        { ...good, id: "wrong-pin", formattedAddress: "Gandhi Road, Chennai, 600011" },
        { ...good, id: "wrong-street", formattedAddress: "11, Nehru Road, Chennai, 600005" },
        { ...good, id: "closed", businessStatus: "CLOSED_PERMANENTLY" },
        { ...good, id: "too-far", location: { latitude: 13.01, longitude: 80.2 } },
      ] });
    });
    assert.equal(await fill(id, true), null);
    assert.equal(upstream.mock.callCount(), 0, "Only previously checked branches may be rechecked");
    assert.equal(await fill(id), null);
    const original = await stored(id);
    assert.equal(original.place, null);
    assert.equal((await fill(id, true))?.rating, 4.5);
    const result = await stored(id);
    assert.equal(result.place, "right-branch");
    assert.equal(result.rechecked, original.checked);
    assert.equal(result.details.userRatingCount, 20);
    assert.equal((await fill(id, true))?.rating, 4.5);
    assert.equal(upstream.mock.callCount(), 2);
    await db`UPDATE local_directory_listings SET google_details = google_details - 'rating' WHERE id=${id}`;
    const refreshed = await fill(id);
    assert.equal(refreshed?.rating, 4.7);
    assert.equal(refreshed?.userRatingCount, 20);
    assert.equal(upstream.mock.callCount(), 3);
  });

  it("leaves a failed upstream request pending and marks ambiguous results completed", async (t) => {
    const id = await provider("Gandhi Medicals", null);
    let fail = true;
    const upstream = t.mock.method(globalThis, "fetch", async (_url: string, input: RequestInit) => {
      const body = JSON.parse(String(input.body));
      if (body.locationBias.circle.radius === 1000) return Response.json({ places: [] });
      assert.equal(body.textQuery, "Gandhi Medicals");
      if (fail) return new Response(null, { status: 503 });
      const result = { displayName: { text: "Gandhi Medicals" }, location: { latitude: 13, longitude: 80.2 } };
      return Response.json({ places: [{ ...result, id: "first" }, { ...result, id: "second" }] });
    });
    await fill(id);
    await assert.rejects(fill(id, true), { status: 503 });
    assert.equal((await stored(id)).rechecked, null);
    fail = false;
    assert.equal(await fill(id, true), null);
    const result = await stored(id);
    assert.equal(result.place, null);
    assert.ok(result.rechecked);
    assert.equal(result.rechecked, result.checked);
    assert.equal(await fill(id, true), null);
    assert.equal(upstream.mock.callCount(), 3);
  });
});
