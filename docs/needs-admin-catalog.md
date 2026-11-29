# Admin-controlled Needs catalog

The initial catalog contains 9 enabled groups and 81 enabled top-level services, in the requested order. Other records are disabled, not deleted. Combined services retain aliases through the existing category parent relationship, preserving provider discovery (for example Carpenter is found under Plumbing & Carpenter).

- Admin: `/catalog/trees` manages groups; `/catalog/categories` manages services.
- Editors support create, rename, descriptions, icons, order, group/parent assignment, service action and enable/disable. Save applies edits together. Disabling a group hides its services without changing their individual visibility settings.
- Public `/v1/catalog/snapshot` reads groups and services in one database statement, including compatibility aliases. Tree and category APIs omit disabled groups and disabled parents.
- Mobile consumes the snapshot at startup, when returning to the foreground, and every 30 seconds while active. It caches the last successful catalog, including an intentionally empty catalog. Bundled offline defaults match the initial 81 services.
- Existing installed apps need this mobile update once to switch from their bundled catalog. Later admin changes do not require another mobile build.
- The `needs-admin-selected-services-v2` migration configures visibility once. Subsequent migrations/seeds preserve admin edits. Historical category IDs, provider records and bookings remain intact.

Validation: isolated PostgreSQL migration test, mobile catalog/search/navigation tests, admin production build and Android APK build. Full mobile typecheck currently reports pre-existing errors outside the changed catalog files. Android emulator confirms the nine groups and Health services; iOS device validation remains outstanding.

Production deployment: use a backup of the catalog data and existing checkout changes. Deploy only the catalog commit; unrelated pending local migrations must not be included. Run `syncServiceCatalog` once with the versioned migration ID, then recreate API/admin containers. Verify 9 groups and 81 categories from the public endpoints and verify admin visibility changes propagate to the snapshot.

## Entertainment and remote artwork

Entertainment adds Food, Love, Devotional, Motivation, Story, Cinema & Shows, Dance & Singing, Comedy and AI Video: 10 enabled groups and 90 services total. The additive `needs-entertainment-server-images-v3` upgrade preserves existing admin settings and custom image URLs.

Category, group, login/provider artwork and Shop category illustrations now use HTTPS URLs. Image files live only in `apps/api/assets/catalog`; the mobile source contains URL metadata and lightweight icon fallbacks. Admin image URLs can be changed or cleared. The public image route validates filenames and serves content-hashed WebP files with immutable caching. The former category artwork directory is not bundled in either mobile platform. Native brand/app icons remain platform assets.

Verified artifact size after removing stale generated React Native release assets: Android APK 293,016,292 → 102,710,888 bytes (64.9% smaller). `aapt2 dump resources` reports zero category artwork resources; the iOS bundle also contains no category artwork files. On an existing Android checkout, remove `apps/mobile/android/app/build/generated/res/react/release` before bundling after image removals, because Metro does not delete obsolete asset files automatically.
