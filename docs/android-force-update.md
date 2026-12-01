# Mandatory Android updates

Knock gates the React tree before AuthProvider, Stream Chat, RootNavigator and all
login, onboarding, main-tab and deep-link screens. iOS passes through unchanged.
The native KnockUpdate module uses Firebase Remote Config directly; no additional
JavaScript Firebase package or Analytics collection is required.

## Firebase configuration

Project: `gen-lang-client-0632349067`, account `anticlocksathish@gmail.com`.

| Parameter | Type | Initial published default |
| --- | --- | --- |
| `android_force_update_enabled` | Boolean | `false` |
| `android_min_supported_version_code` | Number | `25` |
| `android_play_store_url` | String | `https://play.google.com/store/apps/details?id=com.anticlock.app` |

The threshold 25 is an example, not the version code of this implementation.
Android's `BuildConfig.VERSION_CODE` is compared numerically with the threshold.
`versionName` is never compared. The existing release version is not incremented
by this change.

Ship an upload-signed Play release containing this implementation first. Select
an appropriate minimum and verify that build is installable by all intended
users on the intended track before publishing enforcement `true`. Staged and
closed releases may not be available to everyone. Publishing `false` lifts the
gate after devices fetch/activate the policy. Offline devices retain their last
valid blocking policy until they reconnect or install a qualifying build.
Previously installed releases without this code cannot be forced to update by
these parameters.

## Fetching and recovery

- Firebase fetch timeout: 3 seconds; first startup wait capped at 3.5 seconds.
- Native preferences hold the last valid activated policy. SDK activated values
  are read before requesting the network. Fresh installs default to enforcement
  off. Invalid enabled/minimum values preserve the last valid policy.
- Remote Config's fetch cache interval is 60 seconds; returning to the foreground
  triggers another check. Real-time config updates activate immediately and
  bypass the normal fetch interval through Firebase's listener.
- A cached blocking policy shows the blocking screen immediately, including
  offline. There is no skip action and Android Back is consumed.
- Only a valid HTTPS Google Play listing for the production package is accepted.
  The button tries the Play app's market URI, then HTTPS; failure shows a retryable
  error without revealing the app. Returning without updating leaves the gate.
- Unmounting the gate disposes JS listeners; invalidating the native module
  removes Firebase's real-time registration.

## Validation

Automated JS tests cover numeric builds 24/25/26 with minimum 25, disabled policy,
invalid URL fallback, market/browser opening, cached blocking offline, fresh
offline launch, startup timeout with a late result, Back handling, foreground
rechecks and real-time disabling/re-enabling. Android Kotlin compilation verifies
native SDK integration.

Before Play release, test on an Android device with a device-targeted Firebase
condition (do not globally enable an unshipped minimum):

1. Verify an older build sees Update required before login or an initial deep link.
2. Tap Update now, return without installing, and press Back: app stays blocked.
3. Restart offline with the cached blocking policy: app stays blocked.
4. Publish false for the test device: reconnect and verify the gate lifts.
5. Install equal/greater versionCode and verify the app opens.
6. Test without the Play app and offline on a fresh install.

Do not uninstall/clear application data for the cached-policy test.
