# Tamil Nadu service directory release review

**Approval boundary.** Production reads and isolated local validation are complete. The commands under “Execution after approval” would upload release files, build or switch server images, write the database and publish an app release. Those actions await review. This procedure uses the existing access and cached tooling.

## Scope and compatibility

- Hostinger `srv1941188.hstgr.cloud` serves `api.anticlock.online` and `admin.anticlock.online` under Compose project `anticlock`. Read-only inspection confirmed healthy targets, 238,292 existing business rows, 31,332 practice rows, zero `tn-needs-osm:` rows and neither service column. Both new public paths currently return 404.
- The deployed API image contains prior production-only directory code. The release overlays six scoped compiled modules and three guarded edits on the pinned running API image. It preserves existing routes and excludes this snapshot from the older listing endpoint. It adds `/v1/service-directory` and the permission-gated `/admin/service-directory`. It uses the already installed image dependencies.
- Apply [admin.patch](admin.patch) to the verified admin source baseline in [scope.json](scope.json). It adds only the directory pages, navigation entry, and shared service contracts. The current uncommitted Doctors admin work, provider discovery changes and other features are outside this change. The Android patch is likewise scoped to the Needs service UI, API client and contracts. Android remains the mobile release target under the earlier instruction to skip iOS.
- The migration adds two columns and a partial index. The live sequence applies this single SQL file in one transaction. A full migrate/seed run can touch unrelated tables and catalog state. The production API startup already has migration and seed disabled. The existing catalog needs no write.
- The [release copy](../../docs/data/tn-needs-release/records.jsonl) contains 9,997 OSM object IDs across 38 districts and source evidence for 41 of 130 category IDs. It keeps Unverified labels, source timestamps and unknown availability. The raw data hash checks and audited category differences are in the [coverage report](../../docs/data/tn-needs-release/README.md). Add the public export page and snapshot files to the admin image before enabling the production feed.

## Verification completed

The guarded importer validated and inserted exactly 9,997 local rows. A second first-import attempt stopped before any writes. A backup was restored into a separate local database and matched the pre-import fingerprint. A truncated receipt rolled back without changing records. The valid receipt removed the snapshot and preserved all 206 doctor fixtures. This was a representative local database rehearsal, and it does not establish a restore time or lock duration for production.

The API build, admin/mobile type checks, 6 SQL/API integration cases, 131 mobile tests, browser acceptance against the audited data and source-evidence tests passed. The browser used local routes and cached Chromium. Actual Android installation and production build/rollout remain unverified.

## Execution after approval

1. Transfer only this folder, the approved SQL migration, and the approved export files to a new protected server directory. Keep permissions readable for files copied into containers and restrict the parent directory. Pin image and data hashes. Stop if either running image ID, the source baselines, or the reviewed snapshot changed. Recheck free space and Docker/PostgreSQL health. Do not print Compose environment or container environment values.
2. Prepare the two candidate images while old services are running. Build the API copy-only overlay atop the tagged existing image. Build admin exclusively from the admin baseline plus the reviewed patch and public export using already cached layers. If the build needs package or tool installation, stop and report the missing cache. Build and validate both images before the database migration.
3. Create a fresh production database dump, verify it, and capture the doctor fingerprint and source-key absence. Apply the single additive SQL migration. Run the candidate importer in dry-run mode. Switch API and admin to the candidate image tags with their own existing Compose stacks. Confirm the export is publicly accessible and the new empty directory endpoints are healthy before importing.
4. Import once with `--first-service-import --apply`. Verify that exactly 9,997 new rows were inserted and capture the ID and fingerprint receipt. Verify the doctor fingerprint, existing app endpoints, logged-in admin, sample service data, category gaps, sources, details, and mobile API responses.
5. Verify the signed Android build in Play’s internal track first and release through the existing Play account after review. Installed users receive the directory UI by updating through Play. The existing release contains no route or client for the new service API. No mandatory update setting is needed.

### Server commands

Run from a protected upload directory containing this runbook folder as `release`, the approved `records.jsonl`, `category-by-district.csv`, `fetch-manifest.json`, `boundary-LICENSE.txt`, and `local-directory-services.sql`. Use the existing protected production environment file. The API and admin stacks use separate verified working directories.

```bash
set -euo pipefail
umask 077
work="$PWD"
api_root=/opt/apps/Anticlock-release-ee6aaa1
admin_root=/opt/apps/Anticlock-release-90be3f6
prod_env=/opt/apps/Anticlock/.env.production
api_previous=sha256:47e55c1e11c9899f44012330330fe6002f8bc333cde303e31d250bc8a1a44c3c
admin_previous=sha256:952c968c42e3e93196104da581851e3b9b4bb257631c4c43eb9c5f063a833dd7
admin_base=b5b33b0078580b76a3f0283cdb176940c458fd75
tag=tn-needs-b20236548
api_cfg=(docker compose --env-file "$prod_env" -f "$api_root/docker-compose.production.yml" -f "$api_root/docker-compose.traefik.override.yml" -f /root/knock-tn-directory-rollout-20261229/active-api-image.yml)
admin_cfg=(docker compose --env-file "$prod_env" -f "$admin_root/docker-compose.production.yml" -f "$admin_root/docker-compose.traefik.override.yml")
test "$(docker inspect -f '{{.Image}}' anticlock-api-1)" = "$api_previous"
test "$(docker inspect -f '{{.Image}}' anticlock-admin-1)" = "$admin_previous"
test "$(git -C "$admin_root" rev-parse HEAD)" = "$admin_base"
sha256sum -c release/payload.sha256

docker tag "$api_previous" "anticlock-api:before-$tag"
docker tag "$admin_previous" "anticlock-admin:before-$tag"
docker build --network=none --pull=false --build-arg BASE_IMAGE="anticlock-api:before-$tag" -t "anticlock-api:$tag" release/api-overlay

mkdir "$work/admin-source"
git -C "$admin_root" archive "$admin_base" | tar -x -C "$work/admin-source"
(cd "$work/admin-source" && git apply --check "$work/release/admin.patch" && git apply "$work/release/admin.patch")
public="$work/admin-source/apps/admin/public/directory-data/tn-needs"
install -d -m 0755 "$public"
install -m 0644 release/export.html "$public/index.html"
for file in records.jsonl category-by-district.csv fetch-manifest.json boundary-LICENSE.txt; do
  install -m 0644 "$file" "$public/$file"
done
# Old cached dependency and runner layers must satisfy any installation steps.
# A cache miss that needs network access stops the release.
docker build --network=none --pull=false --build-arg NEXT_PUBLIC_API_URL=https://api.anticlock.online \
  -f "$work/admin-source/apps/admin/Dockerfile" -t "anticlock-admin:$tag" "$work/admin-source"
docker run --rm --pull=never --network none --entrypoint node "anticlock-api:$tag" \
  --input-type=module -e "await import('./dist/routes/service-directory.js')"

pg() { docker exec -i -e 'PGOPTIONS=-c lock_timeout=5s' anticlock-postgres-1 psql -X -qAt -v ON_ERROR_STOP=1 -U anticlock -d anticlock "$@"; }
docker exec anticlock-postgres-1 pg_dump -U anticlock -Fc -d anticlock > before.dump
test -s before.dump
docker exec -i anticlock-postgres-1 pg_restore --list < before.dump > before.archive-list
rg 'TABLE DATA public local_directory_listings' before.archive-list
test "$(pg -c "SELECT count(*) FROM local_directory_listings WHERE external_key LIKE 'tn-needs-osm:%'")" = 0
pg -1 -f - < local-directory-services.sql
pg -1 -f - < release/check.sql > before.counts
docker run --rm -i --pull=never --network none --entrypoint node "anticlock-api:$tag" \
  dist/seed/importLocalDirectory.js --file /dev/stdin --first-service-import < records.jsonl

printf 'services:\n  api:\n    image: anticlock-api:%s\n' "$tag" > new-api.yml
printf 'services:\n  admin:\n    image: anticlock-admin:%s\n' "$tag" > new-admin.yml
"${api_cfg[@]}" -f "$work/new-api.yml" up -d --no-deps --no-build --pull never --wait api
"${admin_cfg[@]}" -f "$work/new-admin.yml" up -d --no-deps --no-build --pull never --wait admin
test "$(docker inspect -f '{{.Image}}' anticlock-api-1)" = "$(docker image inspect -f '{{.Id}}' "anticlock-api:$tag")"
test "$(docker inspect -f '{{.Image}}' anticlock-admin-1)" = "$(docker image inspect -f '{{.Id}}' "anticlock-admin:$tag")"
curl -fsS https://api.anticlock.online/health
curl -fsS https://api.anticlock.online/v1/service-directory/options
curl -fsS https://admin.anticlock.online/login -o /dev/null
curl -fsS https://admin.anticlock.online/directory-data/tn-needs/records.jsonl | sha256sum
# Compare the returned digest to payload.sha256 before continuing.

docker exec -i anticlock-api-1 node dist/seed/importLocalDirectory.js \
  --file /dev/stdin --first-service-import --apply < records.jsonl | tee import.json
pg -1 -f - < release/receipt.sql > inserted.csv
test "$(wc -l < inserted.csv | tr -d ' ')" = 9997
pg -1 -f - < release/check.sql > after.counts
test "$(head -1 after.counts)" = '9997|38|9997|9997|1|21|1|0|9997'
tail -n1 before.counts > doctors.before
tail -n1 after.counts > doctors.after
cmp doctors.before doctors.after
```

A change in the doctor checksum from a concurrent production operation requires review. The first-import lock blocks other writes only during its transaction. Verify as an existing authorized admin without printing session material. Inspect search, district filters, lists and details. Confirm Job Opportunities shows the employment agency with its availability warning, Rent & Properties shows property businesses, and generic restaurant details omit unsupported dietary labels. Validate the legacy doctors API and logged-in mobile flow after the Android update. Ordinary public read checks should not trigger third-party paid lookups.

### Android artifact and release gate

In a fresh checkout of the Android base in `scope.json`, apply `android.patch` and review the build diff. Check all Play tracks for the highest used version code. Set a higher version code and the agreed version name in `apps/mobile/android/app/build.gradle`. The checked-in code is 16 and the existing AAB predates these changes. Use the configured existing upload key and verify its certificate matches Play’s upload certificate without exposing private material. Gradle can fall back to the debug key, so explicitly check the signer before considering the build releasable.

Run `./gradlew --offline :app:bundleRelease` from `apps/mobile/android` with the existing toolchain. If signing, cached dependencies or the Play account are unavailable, stop the mobile release at that blocker. Verify `com.anticlock.app`, the production API origin, version, signature and artifact digest. Upload the approved AAB to internal testing and verify the installed app can browse Needs, apply filters and open details. Review rollout separately before promoting the artifact to production.

### Recovery

Abort before import if schema, export, empty route or health checks fail. If an image cutover needs reversal, use the same Compose commands with override image tags `anticlock-api:before-$tag` and `anticlock-admin:before-$tag`. For an applied import, preserve `inserted.csv` and run the verified SQL below. The receipt check aborts if rows were subsequently edited or another snapshot was added. Keep the additive columns and index for compatibility.

```bash
{
  sed -n '1,5p' release/rollback.sql
  cat inserted.csv
  sed -n '7,$p' release/rollback.sql
} | pg -1 -f -
pg -1 -f - < release/check.sql
```

A full production restore is a separate recovery decision because it can discard later legitimate writes. If Android has reached a staged Play rollout, halt that rollout. Devices that already installed it require an approved fixed build with a higher version code. A server rollback can cause the new app’s directory section to show an empty or unavailable state until a compatible service API is restored.
