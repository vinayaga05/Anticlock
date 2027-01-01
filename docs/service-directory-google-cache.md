# Saved Google details for service providers

The service directory saves the confirmed Place ID and available photo URL, rating, review count and credits on the listing. These fields have no scheduled expiry and can be included in normal PostgreSQL backups under the confirmed agreement. The lookup stores only the fields used by the directory. Photo resource names and individual review text stay out of the database.

Admin shows the saved details, counts and filters for the full service directory. The mobile API returns the same details for published listings. A lookup sends only missing fields to Google and requires a unique branch match. An unsuccessful match is recorded so a repeat view can skip the same search. Branch changes or newly missing fields allow a new lookup. If a photo URL stops working, the client can request a new one without refreshing the rating and review count.

Apply the discovery schema migrations before starting the updated API. The bulk command uses the existing Google Places API key and respects the automatic lookup setting. It includes published, mapped services and doctor practices. The dry run reports the remaining work, and another run resumes from the rows still needing a lookup.

```sh
node dist/seed/fillServiceGoogleDetails.js --dry-run
node dist/seed/fillServiceGoogleDetails.js --limit=20
node dist/seed/fillServiceGoogleDetails.js --all --rate=540 --concurrency=8
```

This read-only query checks stored coverage without exposing photo URLs.

```sql
SELECT id, name, google_place_id,
       google_details #>> '{photo,src}' IS NOT NULL AS has_photo,
       google_details ->> 'rating' AS google_rating,
       google_details ->> 'userRatingCount' AS google_review_count
FROM local_directory_listings
WHERE google_details IS NOT NULL
ORDER BY name, id
LIMIT 25;
```

## Production verification

Release `directory-google-details-20261231` checked all 11,370 eligible listings with none pending. It confirmed 3,234 branches and saved display details for 2,999. Of those, 2,781 have a photo, 2,891 have a rating and review count, and 2,673 have all three. The fingerprint for all directory fields outside the Google fields matched the pre-deployment backup.

The production admin and Android emulator displayed the saved details for Adyar Ananda Bhavan in Puducherry on repeated views. The API read the stored fields without calling Google for that listing.

## Address recheck and shop directory

Release `directory-google-recheck-20261231` rechecked 8,136 unmatched providers and confirmed 148 new branches. It also checked 7,523 shops and confirmed 1,776 branches, including matches reused from identical OpenStreetMap records. Both importers reported zero pending. The verification fingerprints matched for all fields outside the Google metadata, including shop products and prices.

The recheck uses each listing’s name, its available address and a smaller search area around its coordinates. It requires one compatible branch before it saves a Place ID. Both admin directories show photos, ratings and review counts wherever available.

```sh
node dist/seed/fillServiceGoogleDetails.js --recheck-unmatched --dry-run
node dist/seed/fillShopGoogleDetails.js --dry-run
```
