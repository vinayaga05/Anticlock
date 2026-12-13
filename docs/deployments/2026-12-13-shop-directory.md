# Shop directory deployment, 13 December 2026

Deployed through the user's authenticated Hostinger Brave session after SSH keys were rejected.

## Release

The API and admin include the Shop work from a137fac. The server checkout now points at 43d23b7 on origin/codex/shop-directory-import, including the attributed Chennai directory and importer correction. The website was built from 792c69d and deployed as anticlock-web:shop-20261213. Its source is identical to 43d23b7 for apps/web.

The running API image matches anticlock-api:latest and anticlock-api:shop-20261213, with digest sha256:71b54a5d78f2829f6830ba273254ecaa4a3a6010b9e42d7f2a333f5bf7861eb8. It was built from 792c69d with a small importer correction layer matching 43d23b7. The first importer attempt rolled back on a JSON parameter serialization error. Explicit JSON text with a jsonb cast corrected it. Two successful import runs left exactly six entries.

## Data

Imported public business names, Tamil names when present, addresses, categories, listed hours, coordinates, retrieval date, and direct TringoBiz source links. The six entries are Ra Ra Food Court, Hotel blue mint, RR Boutique Lounge - Fancy Stores, Delta coffee, SI BOOK SHOP, and Suyambulingam Veg & Fruits Market.

The import is a directory snapshot. Source records remain distinct from Knock's owner-managed stores. The new mobile directory cards open the attributed source page. This deployment includes no ongoing external synchronization.

## Verification

- Full migrations completed before service cutover.
- The import ran twice and the database returned six visible entries.
- Public GET /v1/shop/directory?city=Chennai returned HTTP 200 and six entries.
- Searching coffee returned one entry. Coimbatore and coordinates 0,0 returned no entries.
- API health, admin login, and website health returned HTTP 200 after cutover.
- The storefront QR route returned HTTP 200 and an SVG.
- API, admin, website, PostgreSQL, and Redis containers were healthy.
- Local API build, API/mobile type checks, and 17 Shop screen tests passed.

## Recovery and remaining device work

The PostgreSQL dump, build logs, migration and import logs are under /root/knock-shop-deploy-20261213. The dump passed pg_restore --list. Prior API/admin images were tagged rollback-shop-20261213. The prior website image anticlock-web:d83a7e3 remains available.

The new mobile directory component requires the updated mobile bundle or binary. Device installation and an end-to-end populated mobile screenshot were not performed in this deployment.
