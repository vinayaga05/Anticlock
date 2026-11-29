# Knock usernames

New OTP-authenticated accounts require a canonical username before using signed-in
features. Accounts present when the compatibility migration runs are exempt:
`username_setup_required=false` allows them to continue without a handle. They can
choose one voluntarily later. No placeholder handles or account resets are used.

Session responses and `/auth/mobile/me` derive `needsUsername` from both the stored
requirement flag and handle. Mobile navigation, notifications, content streams and
chat honor an explicit server `needsUsername=false`; older responses without the
flag retain the handle-based fallback. Guests remain unauthenticated previews.

`packages/contracts/src/username.ts` owns normalization and syntax. The API owns
reserved names (`RESERVED_USERNAMES` extends the built-in list). A CHECK constraint
requires canonical lowercase syntax for every non-null handle; the unique index
on `lower(handle)` arbitrates concurrent claims. No placeholder usernames,
phone-derived suggestions, backfills or account deletion are part of this change.

## Endpoints

- `GET /auth/mobile/username/availability?username=...`: authenticated, returns
  canonical username, available/taken/invalid status and up to three alternatives.
- `PUT /auth/mobile/username`, `{ "username": "arun.fit" }`: atomic initial claim
  or rename. Returns the updated user. Conflicts return `409 USERNAME_TAKEN`.
  Repeating the same successful claim for the owner succeeds.
- `GET /auth/mobile/me`: returns `handle` and derived `needsUsername` so restarts
  restore unfinished setup. The client also uses this to recover lost save responses.
- `GET /auth/mobile/users?q=@ARUN.FIT`: safe public profile cards, exact username
  first, then prefix, then display-name matches. `exact=true` performs normalized
  exact lookup. Inactive, incomplete and mutually blocked accounts are excluded.
- `PUT /auth/mobile/profile`: uses the same username validation and uniqueness.
  A completed account cannot clear its username.

Private content continues through the existing profile/content permission gates.
Follows, content authors, tags, chat channel IDs and profile share URLs use immutable
user/profile IDs. Existing tagged-user metadata already stores IDs; free-text
`@mention` parsing is not an existing supported feature. Renames release the old
handle. Query caches refresh locally and through the existing social refresh event.
Stream user metadata is updated after commit and repaired at the next connection
if the provider is unavailable.

## Migration

Use the reset dataset chosen for the release. Do not run an account reset as part
of this migration. Run from `apps/api` with that database in `DATABASE_URL`:

```sh
pnpm db:migrate:usernames
```

This dedicated command executes only `src/db/migrations/username.sql` inside a
transaction. It is idempotent and contains DDL only. The compatibility step adds
`username_setup_required` with `false` for existing rows, then sets the default to
`true` for future signups in the same transaction. Reruns preserve those flags. The normal migration runner
also includes this schema step, but its pre-existing seed/data operations remain;
use the dedicated command when only the username schema is wanted. Existing
noncanonical handles cause migration failure rather than silent data rewriting.

The migration was applied to the disposable local database
`knock_username_test` on `127.0.0.1:55439` in Docker container
`knock-usernames-test-20261126`. On 2026-11-26 the production API/admin release
`16b5081` also applied the username schema through the normal migration runner,
with demo seeding disabled. Production constraint validation was confirmed.

## Verification

PostgreSQL tests exercise OTP-created incomplete accounts, recovery, simultaneous
case variants, database constraints, conflicts, suggestions, private headers,
bidirectional blocks and rename continuity. Mobile tests exercise both iOS and
Android signup rendering, stale checks, offline/timeouts, suggestions, duplicate
saves and recovery after a lost response. Related profile, messaging and social
tests cover the existing ID-based relationships.

Current checks: 80 mobile tests and 54 API/regression tests passed. Production
JavaScript bundles completed for iOS and Android. Contracts and API builds passed.
The full mobile typecheck reports the same 23 pre-existing diagnostics as the
earlier workspace check, with no new diagnostics from this change.

Before shipping, run real-device OTP signup/restart/deep-link and rename scenarios
against the release backend on iOS and Android, including live Stream reconnect
and remote username updates. Jest platform rendering and Metro bundles do not
constitute those device/provider checks. Rebuild the mobile release after this
change; the earlier uploaded Play bundle does not contain it.

## Existing-account compatibility fix — 2026-11-27

Deployed the API compatibility patch on the Hostinger VPS, based on `16b5081`.
The dedicated username migration completed transactionally, and the API image was
rebuilt/restarted. Existing rows are exempt; the database default for future rows
is true. No usernames were generated and no accounts were reset.

Eight live authenticated GET probes returned 200 using a short-lived credential
refresh for the same existing, unrevoked OTP-verified session: session profile,
catalog trees, shop categories/products, bookings, provider applications,
interests and events. The profile returned `needsUsername=false` without a handle.
No new authentication session was created and no token or account content was
logged. This verifies existing-session API access, rather than a fresh SMS login.
Public health/catalog/Clips/marketplace/Flash checks passed. Anonymous protected
requests continued to return 401.

Regression checks: 7 username integration tests, 31 OTP/authentication tests and
63 mobile tests passed. API typecheck/build passed. Mobile typecheck retains 23
diagnostics in unaffected files, with none in the changed components.

The mobile source also honors the exemption for navigation, chat, notifications,
live updates and blank-username profile saves. Those client changes are local and
will ship in the next mobile release; the older app's server-side block is fixed.

Rollback material: `/root/anticlock-backups/username-compat-20261127` and image tag
`anticlock-api:before-username-compat-20261127`. The migration is backward-compatible
with the previous API image. The release is a working-tree patch, also present
locally, rather than a new Git commit.
