# Needs catalog restoration

Restored against GitHub commit `428425e` (the version before the catalog reorganization in `16b5081`). GitHub main was fetched and checked on 2026-11-28.

The mobile catalog retains all 94 original entries, original groups, names, ordering and parent relationships, followed by the 26 new entries. The separate Beauty & Spa card is restored. Local Services is appended as a new card. Counts reflect the actual browsable categories.

The later request explicitly restores Health as well. Android and iOS now use the complete catalog: the Android health filter, blocked navigation and blocked request checks have been removed. The new app no longer sends the restricted edition header. The API compatibility middleware has also been changed locally to ignore legacy edition headers without altering route authentication.

Verification on 2026-11-28:

- 25 mobile tests passed across eight suites, covering the historical catalog, retained additions, Android health search/results, API requests, navigation, and Settings.
- The API middleware regression test and API typecheck passed. The isolated catalog migration test passed during the preceding restoration work.
- Android release APK build passed. Installed on `emulator-5554` with `adb install -r`, preserving app data.
- Visually verified the Needs cards and opened Health. Its nine original services were visible: Doctors, Special Educator, Physiotherapist, Nursing Services, Pharmacy, Laboratory, Scan / CT / MRI, Medical Transport and Hospitals.
- Full mobile typecheck retains errors in unrelated files; no diagnostics appeared in the changed restoration files.

APK: `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`.

Server-side catalog restoration and legacy-header changes are local and await the next API deployment. The updated Android app displays the restored catalog without that deployment because it no longer requests the restricted edition.
