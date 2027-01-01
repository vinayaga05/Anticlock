import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Query } from "../discovery/coverage.js";
import { shopGoogleDetails } from "./ShopGoogleDetails.js";

const originals = { ...process.env };
beforeEach(() => {
  process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = "true";
  process.env.GOOGLE_PLACES_API_KEY = "test-only";
});
afterEach(() => {
  for (const key of [
    "GOOGLE_PLACES_API_KEY",
    "GOOGLE_PLACES_DIRECTORY_PERMITTED",
  ]) {
    if (originals[key] === undefined) delete process.env[key];
    else process.env[key] = originals[key];
  }
});
const branch = {
  name: "Example Department Store",
  address: "Road, 639001",
  city: "Karur",
  district: "Karur",
  latitude: 10.96,
  longitude: 78.07,
};
function database(automatic = true, visible = true) {
  let row = {
    ...branch, googleEligible: true, branchKey: "shop-branch", rowVersion: "1",
    googlePlaceId: null as string | null,
    lookupKey: null as string | null,
    googleCache: null as unknown,
  };
  const dialect = new PgDialect();
  return (async (statement) => {
    const { sql, params } = dialect.sqlToQuery(statement);
    if (sql.includes("discovery_photo_settings"))
      return [{ automatic, retryHours: 24, refreshHours: 168 }];
    if (sql.includes('UPDATE "shop_directory_entries"')) {
      const [placeId, checked, details] = params;
      row = {
        ...row,
        googlePlaceId: placeId as string | null,
        lookupKey: checked as string | null,
        googleCache: typeof details === "string" ? JSON.parse(details) : null,
      };
      return [{ saved: true }];
    }
    assert.match(sql, /FROM (shop_directory_entries|local_directory_listings)/);
    return visible ? [row] : [];
  }) as Query;
}
const match = {
  id: "branch",
  displayName: { text: branch.name + " - Karur" },
  formattedAddress: "Road, Karur 639001",
  location: { latitude: branch.latitude, longitude: branch.longitude },
  googleMapsUri: "https://maps.google.com/place",
  rating: 4.2,
  userRatingCount: 31,
  photos: [
    {
      name: "places/branch/photos/photo1",
      googleMapsUri: null,
      authorAttributions: [
        { displayName: "Author", uri: "https://maps.google.com/author" },
      ],
    },
  ],
};

it("checks configuration, automatic access and visibility before any external request", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected request");
  });
  process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = "false";
  assert.equal(await shopGoogleDetails("disabled", database()), null);
  process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = "true";
  assert.equal(await shopGoogleDetails("manual", database(false)), null);
  await assert.rejects(shopGoogleDetails("hidden", database(true, false)), {
    status: 404,
  });
  assert.equal(fetch.mock.callCount(), 0);
});

it("shares live work and reuses saved ratings while repairing a failed photo", async (t) => {
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, request: RequestInit) => {
      calls.push(url);
      if (url.includes("/media?"))
        return Response.json({ photoUri: calls.length === 2
          ? "https://example.org/photo.jpg"
          : "https://example.org/new-photo.jpg" });
      const mask = new Headers(request.headers).get("X-Goog-FieldMask")!;
      assert.doesNotMatch(mask, /reviews|nationalPhone/);
      if (request.method === "POST") {
        assert.match(mask, /rating/);
        assert.match(mask, /userRatingCount/);
        return Response.json({ places: [match] });
      }
      assert.match(mask, /photos/);
      assert.doesNotMatch(mask, /rating|userRatingCount/);
      return Response.json({ ...match, rating: 4.3, userRatingCount: 32 });
    }
  );
  const stored = database();
  const one = shopGoogleDetails("match", stored);
  const two = shopGoogleDetails("match", stored);
  assert.equal(one, two);
  const result = await one;
  assert.equal(result?.photo?.authorAttributions[0]?.displayName, "Author");
  assert.equal(result?.googleMapsUri, match.googleMapsUri);
  assert.equal(result?.userRatingCount, 31);
  assert.equal(calls.length, 2);
  assert.deepEqual(await shopGoogleDetails("match", stored), result);
  assert.equal(calls.length, 2);
  const fresh = await shopGoogleDetails("match", stored, result?.photo?.revision);
  assert.equal(fresh?.photo?.src, "https://example.org/new-photo.jpg");
  assert.equal(fresh?.rating, 4.2);
  assert.equal(fresh?.userRatingCount, 31);
  assert.match(calls[2]!, /places\/branch$/);
  assert.equal(calls.length, 4);
});

it("rejects ambiguous, distant, mismatched and missing branches and defers retries", async (t) => {
  const candidates = [
    [match, { ...match, id: "second" }],
    [
      {
        ...match,
        displayName: { text: branch.name },
        location: { ...match.location, latitude: 12 },
      },
    ],
    [{ ...match, formattedAddress: "Road, 625001" }],
    [{ ...match, displayName: { text: "Other shop" } }],
    [],
  ];
  let index = 0;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ places: candidates[index++] })
  );
  for (let i = 0; i < candidates.length; i++) {
    const stored = database();
    assert.equal(await shopGoogleDetails("skip" + i, stored), null);
    assert.equal(await shopGoogleDetails("skip" + i, stored), null);
  }
  assert.equal(fetch.mock.callCount(), candidates.length);
});

it("never invents stars or review counts for an unrated shop", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      places: [
        { ...match, photos: [], rating: undefined, userRatingCount: undefined },
      ],
    })
  );
  assert.deepEqual(await shopGoogleDetails("unrated", database()), {
    rating: null,
    userRatingCount: null,
    googleMapsUri: match.googleMapsUri,
    photo: null,
  });
});

it("accepts a nearby branch with the stored district suffix even for a short name", async () => {
  const { matchesCandidate } = await import("../discovery/googlePlaces.js");
  const row = {
    ...branch,
    name: "Acme",
    city: null,
    phone: null,
    pincode: null,
    shop: true,
  };
  const place = { ...match, displayName: { text: "ACME - Karur" } };
  assert.equal(matchesCandidate(row, place), true);
  assert.equal(
    matchesCandidate(row, {
      ...place,
      displayName: { text: "ACME - Madurai" },
    }),
    false
  );
  assert.equal(
    matchesCandidate(row, {
      ...place,
      location: { latitude: 12, longitude: 78 },
    }),
    false
  );
  assert.equal(matchesCandidate({ ...row, shop: false }, place), false);
});

it("queries the right region for Puducherry providers", async (t) => {
  const { serviceGoogleDetails } = await import("./ShopGoogleDetails.js");
  const queries: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    queries.push(JSON.parse(String(init.body)).textQuery);
    return Response.json({ places: [] });
  });
  for (const district of ["Puducherry", "Karaikal", "Mahe", "Yanam"]) {
    const rows = [
      [{ automatic: true, retryHours: 24, refreshHours: 168 }],
      [{ ...branch, district, address: null, city: null }],
    ];
    await serviceGoogleDetails(district, (async () => rows.shift()) as Query);
    assert.match(queries.at(-1)!, /Puducherry, India$/);
    assert.doesNotMatch(queries.at(-1)!, /Tamil Nadu/);
  }
});

it("isolates service and shop identities and uses an exact practice name at the mapped point", async (t) => {
  const { serviceGoogleDetails } = await import("./ShopGoogleDetails.js");
  const fake = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      places: [{ ...match, photos: [] }],
    })
  );
  function provider(row: Partial<typeof branch> & { practice?: boolean }) {
    const rows = [
      [{ automatic: true, retryHours: 24, refreshHours: 168 }],
      [{ ...branch, ...row, googlePlaceId: null, rowVersion: "1" }],
      [{ id: "shared" }],
    ];
    return (async () => rows.shift()) as Query;
  }
  const [store, practice] = await Promise.all([
    shopGoogleDetails("shared", database()),
    serviceGoogleDetails("shared", provider({ practice: true })),
  ]);
  assert.equal(store?.rating, 4.2);
  assert.equal(practice, null);
  const service = await serviceGoogleDetails("shared", provider({}));
  assert.equal(service?.userRatingCount, 31);
  assert.equal(service?.googleMapsUri, match.googleMapsUri);
  assert.equal(fake.mock.callCount(), 3);
  await assert.rejects(serviceGoogleDetails("hidden", database(true, false)), {
    status: 404,
  });
  assert.equal(
    await serviceGoogleDetails("unmapped", provider({ latitude: undefined })),
    null
  );
  assert.equal(fake.mock.callCount(), 3);
});
