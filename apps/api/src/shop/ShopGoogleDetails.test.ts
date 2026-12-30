import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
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
  const rows = [
    [{ automatic, retryHours: 24, refreshHours: 168 }],
    visible ? [branch] : [],
  ];
  return (async () => {
    assert.ok(rows.length, "No content writes");
    return rows.shift();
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

it("shares live work, reuses only the matched ID and preserves ratings if the photo fails", async (t) => {
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, request: RequestInit) => {
      calls.push(url);
      if (url.includes("/media?"))
        return calls.length === 2
          ? Response.json({ photoUri: "https://example.org/photo.jpg" })
          : new Response(null, { status: 404 });
      const mask = new Headers(request.headers).get("X-Goog-FieldMask")!;
      assert.match(mask, /rating/);
      assert.match(mask, /userRatingCount/);
      assert.doesNotMatch(mask, /reviews|nationalPhone/);
      if (request.method === "POST") return Response.json({ places: [match] });
      return Response.json({ ...match, rating: 4.3, userRatingCount: 32 });
    }
  );
  const one = shopGoogleDetails("match", database());
  const two = shopGoogleDetails("match", database());
  assert.equal(one, two);
  const result = await one;
  assert.equal(result?.photo?.authorAttributions[0]?.displayName, "Author");
  assert.equal(result?.googleMapsUri, match.googleMapsUri);
  assert.equal(result?.userRatingCount, 31);
  assert.equal(calls.length, 2);
  const fresh = await shopGoogleDetails("match", database());
  assert.equal(fresh?.photo, null);
  assert.equal(fresh?.rating, 4.3);
  assert.equal(fresh?.userRatingCount, 32);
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
    assert.equal(await shopGoogleDetails("skip" + i, database()), null);
    assert.equal(await shopGoogleDetails("skip" + i, database()), null);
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
      [{ ...branch, ...row }],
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
