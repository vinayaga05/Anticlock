# Service provider media release

On 30 December 2026 the production API and admin were updated. Both containers passed their health checks. The release reads the published directory and existing merchant catalogs. It required no database migration, seed, or catalog import. No Play Store release was made.

## Deployment

| Service | Active image | Previous image | Final Compose override |
| --- | --- | --- | --- |
| API | `anticlock-api:provider-media-20261230-v2` | `anticlock-api:shop-media-20261230` | `new-api.yml` |
| Admin | `anticlock-admin:provider-media-20261230` | `anticlock-admin:shop-media-20261230` | `new-admin.yml` |

The overrides and build inputs are in `/root/knock-provider-media-20261230` on the server. Preserve the existing Compose files in order and append the corresponding override when recreating each service. For rollback use the previous image with its previous Compose stack, keeping migrations and seeding disabled. Verify both health checks and the public directory after any switch.

## Coverage and verification

- Production returned 9,997 service directory records across 38 Tamil Nadu districts and 7,523 Shop entries. Google data is requested for eligible, visible providers. The directory totals do not measure Google match coverage. Uncertain matches omit the rating. OpenStreetMap remains a separate source.
- The signed-in admin listing and profile for Adyar Ananda Bhavan in Karur showed a Google photo, attribution, a Maps link and 4.0 stars from 4,900 reviews. Two items showed ₹204.76 per 250 g, observed on 30 December. One was unavailable. Unauthenticated access to the admin Google endpoint returned 401. Matching the existing merchant catalog identified 52 directory profiles across 18 districts for this brand. These are online prices, independent of local stock and service fees.
- The Android emulator used the local debug JavaScript bundle and production HTTPS endpoints. Emulator DNS failed, so a temporary loopback tunnel forwarded encrypted connections to the API and media hosts. The unrelated chat WebSocket could not connect through the restricted tunnel.
- The Needs profile for the RK Mutt Road branch showed its photo, 4.2 stars from 492 reviews, address, contacts and map. Needs hides product listings and product creation. The Shop profile still showed product images, availability and prices. Two distinct OpenStreetMap records on Thiyagaraya Road appear to describe the same branch. Both were preserved.
- The live Chennai area endpoint returned 8,573 rows and 200 distinct ward numbers. The picker searches the full district and renders 30 choices per page. Ward 54 returned a paediatrician and nearby practices in wards 56 and 60. The emulator also showed Ward 123, all of Karur and the return to the current Chennai location.
- API tests passed 33 of 33. Mobile tests passed 223 of 223 in 14 suites. The contracts, API and admin builds and mobile type check passed. Mobile lint reported warnings only.

See the [Android emulator screenshots](../qa/service-flow/production-provider-media/). The mobile UI requires a future app update to reach installed clients.
