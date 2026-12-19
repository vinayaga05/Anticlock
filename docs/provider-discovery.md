# Puducherry provider discovery and Genie search

## Goal and scope

Start with doctors and clinics in Puducherry Municipality. Use the published Needs catalog for expansion. A ward is a unit of research. A candidate is a private lead. Only an approved service business can appear in search. E-commerce sellers remain in Shop. No migration should publish a lead, create an account or contact a person.

## Delivery plan

| Stage | Work and dependencies | Exit criteria |
| --- | --- | --- |
| 1. Map coverage | Seed UT → district → municipality → 33 wards, plus neighbourhood aliases. Record source, dates and unresolved geometry. Accept reviewed centres/radii and generate overlapping research cells where appropriate. | Re-running preserves edits. Gaps are visible. No guessed coordinates or PINs. |
| 2. Plan collection | Expand each ward by published category and query variant. Start with health.doctors. Track a task even for an empty result. | Reviewers can distinguish pending, in progress and checked, including zero matches. |
| 3. Acquire candidates | Use permissioned partner files, direct submissions and individually approved reusable sources. Record source, stable ID, permission reference and when observed. Reject malformed batches. | Repeat imports are safe. Shared contacts, similar names and adjacent wards trigger human review. No automatic merges. |
| 4. Review | Let admins inspect duplicates and provenance, shortlist or reject with an audit trail. Add provider matching, correction, suppression and retention workflows. | A lead remains private on every review path. Conflicting reviews fail safely. |
| 5. Claim and verify | With outreach approval, issue expiring single-use invitations, bind claims to OTP-verified ownership, enforce attempt limits and replay protection. Link to existing service onboarding and require provider confirmation, publication checks and admin review. | Resolve disputes manually. For clinicians record credential evidence, registration authority, specialty, reviewer and expiry separately. Never infer medical verification from ownership or profile approval. |
| 6. Discover | Apply catalog, privacy, blocks, PIN, area, distance, coverage, opening hours and price before paginating. Preserve the existing slot check for appointment availability. | No disabled, private, blocked or unavailable results. A nearby match beyond the old first page is returned. Test mobile permission denial and typed PIN. |
| 7. Rank | Embed only eligible public descriptions per offering. Use exact cosine ranking within the filtered set, with keyword fallback. Keep explicit closest/price/rating sorts authoritative. | Changing eligibility removes the listing immediately. Stale vectors are ignored. Evaluate Tamil, English and mixed requests with human relevance judgments before enabling a model. |
| 8. Expand | Review pilot precision, no-result rate, duplicate rate, latency and coverage gaps. Add licensed source adapters, scheduled refresh, owner edits, opt-out and re-verification. Expand to Oulgaret, the rest of the district and other UT regions separately. | Category-specific evidence requirements approved. Record each source's rights, refresh schedule, removal SLA and coverage limits. |

## Geographic baseline

Use the [State Election Commission ward index](https://sec.py.gov.in/pondicherry-municipality-ward-maps) and [Local Administration Department municipality summary](https://lad.py.gov.in/puducherry-municipality). Ward numbers are local to this municipality. Locality names and postal codes are independent of ward numbers. Field-check aliases and use licensed boundaries before claiming geographic completeness. A research grid can extend across ward edges. Reuse the source identity across cells. A checked task records work performed, never a guarantee that every clinician has been found.

## Data and release boundaries

Do not scrape Google Search, Maps or third-party directories. [Places storage rules](https://developers.google.com/maps/documentation/places/web-service/policies) exclude using those results as a permanent seed. An online contact alone does not establish permission. Review usage rights and privacy, including retention and erasure, before accepting real data. No medical documents, patient data or externally copied reviews belong in this queue. Suppress deleted/opted-out leads on future imports.

Use staging with a backup and compare authorized samples with direct provider confirmations. Test concurrent imports, repeated decisions, duplicate shared clinic numbers, disabled catalog entries, expired credentials, private addresses, location denial, API failures and stale vectors. Verify result order and open actions on both mobile platforms. Release API before mobile, then enable embeddings only after cost and privacy review. Roll back using the previous app and API, disable embedding traffic and preserve audit records. Keep search indexes rebuildable. Consider OpenSearch or Qdrant only after measuring relevance and load against this baseline.

## Running the first slice

1. Prepare an isolated staging database with the existing Knock schema, including the business type and publication migrations and a populated service catalog. Set `DATABASE_URL` explicitly for the CLI. The targeted runner checks those columns, applies only the discovery migrations and does not run other pending migrations. The normal API migration also includes the new schema.
2. The current Compose image uses plain PostgreSQL 16. For spatial indexes and grid generation provision a PostgreSQL server with PostGIS 3.1+ supporting `ST_SquareGrid`. For vector ranking install pgvector on that server. On a database with those packages available, an authorized operator can run `CREATE EXTENSION IF NOT EXISTS postgis` and `CREATE EXTENSION IF NOT EXISTS vector`. Each is optional. Rerun the discovery migration after enabling either extension. Keep the existing database volume intact.
3. From the repository root run the following with the intended staging environment.

```sh
pnpm --filter @anticlock/contracts build
pnpm --filter @anticlock/api discovery:migrate
```

4. In **Admin → People & Providers → Provider Discovery**, choose Hospital & Doctors and plan all wards. The 33 wards × 10 query variants produce 330 unique tasks on the first run. The doctor list includes dental and eye care for research. Assign candidates to the appropriate published service, including separate Dental Care or Physiotherapy categories when applicable. Other categories use the published name by default. The tasks API can accept custom variants.
5. For each ward record the source and outcome, even when no leads were found. Add a surveyed centre, radius and geometry source only when known. The optional `discovery_grid` view generates intersecting 1 km squares in UTM zone 44N for reviewed pilot circles. It excludes missing coordinates. Cells support spatial planning, while progress is currently tracked by ward, category and variant.
6. Import a permitted batch in the admin panel. Existing identities are skipped, including rejected records. A changed source record currently requires manual review outside the importer. Each source ID must identify one provider at one practice site. Only source owners can establish that their agreement covers this use. The required reference is an audit field, not an automatic licence check.

### Private intake contract

All routes below require an active admin session and `provider.read`. Changes also require `provider.verify`. Use the prefix `/admin/provider-discovery`.

| Method and path | Input and outcome |
| --- | --- |
| GET /coverage | Optional categoryId. Returns areas, published categories and tasks |
| PUT /areas/:id | revision, aliases, geometry as null or {latitude, longitude, radiusM, source} |
| POST /tasks | categoryId and optional variants array. Safe to repeat |
| PUT /tasks/:id | revision, status of collecting or reviewed, and evidence |
| POST /candidates | One category, 1–100 records, up to 256 KiB. Reports inserted and skipped counts |
| GET /candidates | status of candidate, shortlisted or rejected and offset. Returns 25 rows per page and possible duplicates |
| POST /candidates/:id/review | status of shortlisted or rejected and reason. Concurrent decisions return 409 |

Synthetic example for isolated testing only

```json
{
  "sourceKind": "partner",
  "source": "Example association",
  "permissionRef": "TEST-ONLY",
  "observedAt": "2026-01-01T00:00:00Z",
  "categoryId": "health.doctors",
  "records": [{
    "sourceRef": "synthetic-clinic-1",
    "areaId": "py-pdy-ward-01",
    "name": "Example Clinic",
    "address": "1 Fictional Street",
    "specialty": "General medicine"
  }]
}
```

Allowed source kinds are `partner`, `licensed` and `provider`. Optional fields include phone, website, pincode and a coordinate pair. Review hints compare normalized names, phone, website, address and proximity for identical names across areas. They never transfer ownership. No candidate fields enter Genie, public search or Shop.

### Search and ranking

Use `POST /v1/marketplace/providers/search`. The following example requests the closest approved providers in a confirmed radius. For a postal search replace position, radiusKm and closest ordering with `"pincode": "605001"`. Combining both applies their intersection. A PIN alone never supplies an estimated GPS position.

```json
{
  "categoryId": "home.plumber",
  "position": {"latitude": 11.93, "longitude": 79.83},
  "radiusKm": 5,
  "sort": "closest",
  "limit": 20
}
```

- Additional fields are areaLabel, intent, mode, minRating, maxPrice, openNow and offset. The default radius with a point is 25 km. The current maximum is 100 km. Price means the matched offering's starting price. An unknown price fails a price cap. Opening hours use same-day India time. Appointment slots are checked separately on mobile for the loaded results.
- Radius searches require a confirmed public centre. PostGIS uses indexed [ST_DWithin](https://postgis.net/docs/ST_DWithin.html) with metres. Plain PostgreSQL uses a spherical distance calculation. A home request with GPS also requires the provider's service radius to cover the customer. Home-only businesses with private coordinates can be found by locality or PIN. Explicit service-area polygons and coverage unrelated to the business address remain future work.
- The Genie tool `search_service_providers` accepts a service noun, optional task description and explicit filters. The model cannot supply GPS. Mobile obtains consent before sending a point. Device-side recognition and the tool share server search. The tool returns up to five summaries. The service screen loads up to 50 providers. The API exposes `meta.nextOffset` for pagination.
- For semantic ranking set `sort` to `relevance` and supply a short `intent` such as "water heater repair". The query first limits records by publication, category, blocks, location, hours, price and rating. PostgreSQL computes exact cosine similarity for matching model, dimension and document hash. Offering validation and requested mode are rechecked before counting a page. Keyword ranking and distance break ties. Relevance indicates a possible match, never a confirmed capability or booking.
- The embedding endpoint is disabled by default. Set `DISCOVERY_EMBEDDING_URL` to the full approved embeddings endpoint, `DISCOVERY_EMBEDDING_MODEL` to a versioned multilingual model name, and `DISCOVERY_EMBEDDING_KEY` if required. Use the same settings for the API and indexer. The adapter posts JSON with model and input and reads data[0].embedding. Use a trusted HTTPS or isolated local endpoint. The API sends task text only on authenticated relevance searches. Review free-text privacy, enforce provider budgets and set request limits before enabling external processing.
- Run `pnpm --filter @anticlock/api discovery:index` with the staging database and approved endpoint. Each invocation scans up to 100 missing or changed offerings. If the output contains a non-null next UUID, pass it as the next positional argument. Starting without a cursor also prunes invalidated embeddings. Visibility is enforced at search time independently of the backfill. This release has no automatic scheduling. Disabled embeddings, missing vectors or an endpoint timeout leave structured search and keyword ranking available.

## Verification and remaining release work

For the optional isolated database suite, install `@electric-sql/pglite@0.6.3`, `@electric-sql/pglite-postgis@0.3.3` and `@electric-sql/pglite-pgvector@0.1.3` in a temporary prefix. Set `DISCOVERY_TEST_MODULES` to its absolute node_modules path and run `node --import tsx --test apps/api/src/provider/discovery.test.ts` from the repo root. The suite uses synthetic profiles, fixed test vectors, real SQL and local Hono requests. It does not measure embedding quality.

Still pending are real source agreements and adapters, authoritative ward geometry, a claims bridge with OTP and medical credential checks, suppression and retention jobs, coverage for mobile-only providers, model evaluation, staging load and query-plan checks, and physical device QA. Never infer total coverage from the number of research tasks.

## Admin profile photo fallback

Apply the discovery migration with the API workspace's `discovery:migrate` script and an explicit development `DATABASE_URL`. The migration adds the settings singleton and per-candidate lookup records. It does not issue Google requests.

Only enable live Google lookups if the deployment has an agreement allowing directory use. Review [Maps Platform terms](https://cloud.google.com/maps-platform/terms), [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) and [Place Photos](https://developers.google.com/maps/documentation/places/web-service/place-photos). Set `GOOGLE_PLACES_DIRECTORY_PERMITTED=true` and a restricted server-side `GOOGLE_PLACES_API_KEY` in the API runtime and restart it. The permission gate applies to both discovery and existing marketplace Google photo endpoints. Keep it off when permission is unknown.

In **Service Discovery → Photo settings**, admins with `settings.write` can change automatic loading, Place ID recheck hours (0 on every request, 24 daily, 168 weekly by default, 720 for 30 days, custom up to 8760), and failed lookup retry hours (1–720, default 24). Changes apply on subsequent requests. Turning automatic loading off keeps the gallery and reviewer refresh available when licensed.

- Visible cards and details try the preferred video, preferred image and existing portrait before requesting a live place photo. A place photo carries attribution and does not verify a person's identity. Uncertain matches leave initials visible.
- The server stores only the Place ID, a hash of the local candidate fields, and internal lookup timing. Changes to those fields invalidate the match. No scheduled crawl runs. An expired match triggers a new text search on demand. A fresh ID uses Place Details. Each fresh photo display still requires live Google requests.
- Photo names stay within the server request. The active view displays temporary photo URLs and credits without persisting Google responses. A gallery uses one matching lookup under normal conditions and up to six media requests. **Refresh fallback** requires `provider.verify` and bypasses the retry delay and saved match without replacing profile uploads.

## Media API monitoring

Open **Service Discovery → Media API activity** with an active admin session and both `provider.read` and `audit.read`. The panel fetches `GET /admin/provider-discovery/media-metrics` only when expanded. It refreshes every 30 seconds while visible. Each API process keeps up to 60 one-minute buckets in memory. Deploys clear the window and multiple replicas report independently. No identifiers, photo URLs, addresses or upstream response bodies are stored in metrics.

- Request totals include failures. Errors count HTTP 400 and above. HTTP 429 is a subset. Times measure API handling through response creation and Google requests through response headers. They exclude device rendering and download time.
- File bytes use the declared response length, excluding HEAD. File routes include shared media traffic. Known-size media reads only the requested storage range. Invalid ranges and HEAD skip storage reads. Legacy objects with unknown sizes retain the full read.
- Joined requests share ongoing work. Reused IDs skip text search but still need live details and photo calls. Throttled requests hit the per-process concurrency limit of 12 upstream fetches or the pause after a Google 429. A quota pause uses Retry-After seconds, defaulting to 60 and capped at 3,600. Throttling does not mark a profile as a failed match.
- Optional `GOOGLE_SEARCH_USD_PER_1000`, `GOOGLE_DETAILS_USD_PER_1000` and `GOOGLE_PHOTO_USD_PER_1000` use your own rates. An estimate appears only when every requested operation has a rate. This is an estimate based on attempts, before credits, discounts, volume tiers and billable status. Check the billing console for actual charges.

## Repeatable profile media integration check

Run from the repository root with the admin on localhost port 3000 configured for the local API on port 4000, Chrome, Playwright, FFmpeg and Docker. The browser redirects those API requests to a test process. Use a fresh disposable container and an unused port 4198 for each run. The fixture uses local object storage and a random signing secret. It creates synthetic private and public records independently. There is no private-to-public promotion.

```sh
set -e
export DATABASE_URL=postgres://postgres:phase9local@127.0.0.1:55498/postgres
export DOTENV_CONFIG_PATH=/dev/null API_HOST=127.0.0.1 API_PORT=4198 API_PUBLIC_URL=http://127.0.0.1:4198
export MEDIA_LOCAL_DIR="$(mktemp -d)" JWT_SECRET="$(openssl rand -hex 40)"
export AI_PROVIDER=groq GROQ_API_KEY=gsk_test OPENAI_API_KEY=sk_test
export R2_ACCOUNT_ID='' R2_ACCESS_KEY_ID='' R2_SECRET_ACCESS_KEY=''
export PROFILE_MEDIA_DISPOSABLE=yes PROFILE_MEDIA_MOCK_PLACES=yes
container=$(docker run --rm -d -p 127.0.0.1:55498:5432 -e POSTGRES_PASSWORD=phase9local postgres:16-alpine)
trap 'if [ -n "${api_pid:-}" ]; then kill "$api_pid" || true; fi; docker stop "$container"' EXIT
until docker exec "$container" pg_isready -U postgres -h 127.0.0.1; do sleep 1; done
node --import tsx apps/api/src/db/migrate.ts
node --import tsx --import ./apps/api/scripts/profile-media-places-fixture.mjs apps/api/src/index.ts &
api_pid=$!
until curl -fsS http://127.0.0.1:4198/health; do kill -0 "$api_pid"; sleep 1; done
node apps/api/scripts/profile-media-e2e.mjs
```

For disabled lookup coverage, omit the Places fixture preload, set `GOOGLE_PLACES_DIRECTORY_PERMITTED=false` and unset `PROFILE_MEDIA_MOCK_PLACES`. The test leaves generated local storage files in the temporary media directory. It checks actual Chrome upload, selection, removal, list/detail rendering, access control, range delivery, monitoring and the public mobile API responses. The native renderer is covered separately by the mobile Jest suites and simulator checks. No live Google requests are needed.
## Doctor imports from the admin panel

Open **Provider Discovery → Doctor imports**. Choose the source and location, then
start an import. **Admin entry** and **Backend import** accept up to 1,000 doctor
objects as JSON. The admin can add a permanent `doctorId` to a row in **Admin
entry** to edit an existing record. Include `fullName` and only the fields to
change. If the record has an external identifier, supply a stable `sourceRef`.
For example:

```json
[{
  "sourceRef": "directory-doctor-124",
  "fullName": "Dr. Example Physician",
  "specialty": "Cardiology",
  "registrationNumber": "EX-12345",
  "registrationCouncil": "Example Medical Council",
  "clinicName": "Example Clinic",
  "address": "10 Example Street",
  "city": "Puducherry"
}]
```

The source codes are **1** admin, **2** backend, **3** OpenStreetMap,
and **4** licensed feed. Set `DOCTOR_INGESTION_OVERPASS_URL` to a permitted
HTTPS Overpass endpoint, or set `DOCTOR_INGESTION_FEED_URL` and
`DOCTOR_INGESTION_FEED_PERMISSION` for a licensed HTTPS JSON feed.
The feed accepts a JSON array or `{"records":[...]}` using the same field names.
For OpenStreetMap ward searches, first set the map center and radius in Coverage
& research. The whole Puducherry city has a built-in search area.
OpenStreetMap results are limited to features that name an individual practitioner.
Google Places stays in the live lookup flow. An import does not make a record public.

The research instructions can be saved and copied. Each run records the
instruction version and optional prompt. When the online source has no explicit
specialty filter, a prompt that names a single supported specialty can fill that
filter. The adapter still controls where data comes from.

Every doctor uses the existing Provider Discovery UUID. Indexed keys narrow
matching to records with a relevant registration, contact, normalized name,
clinic or location. A strong match keeps the existing ID. Shared contacts,
initials, and conflicting identifiers can send the input to **Possible
duplicates**, where an admin may link it, create a distinct record, or dismiss
it. Admin fields take priority and blank input leaves existing values intact.
Import history stores row outcomes, IDs, and reasons. Full pending review rows
are cleared on decision, and the original inline payload is cleared when a run
ends. PostgreSQL stores the doctor records. Newly uploaded media for imported
doctors uses `service-provider/doctors/<specialty>/<asset-id>.<extension>` in
private storage.

Apply the discovery migration using the existing API migration command before
starting the updated API. The worker picks up queued runs after restart. If a run
was interrupted after making partial progress, its history keeps the results
committed so far and reports the interruption. Submit a new run to retry.
