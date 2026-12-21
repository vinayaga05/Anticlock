# Knock Firebase builds

The mobile workspace uses React Native 0.86 with the New Architecture and React Native Firebase 26.4.0. Analytics and Crashlytics start with separate collection defaults set to off. The app controls consent independently, logs its own screen views, and disables advertising identifiers and ad consent signals. Android Firebase Remote Config and both platforms' Firebase Messaging remain available with the Firebase configuration for the selected build.

## Firebase projects and configuration files

In the Firebase console, enable Google Analytics and Crashlytics in a nonproduction Firebase project. Register both Staging apps using `com.anticlock.app.staging` and download their Firebase config files. For DebugView using a Metro build, register both Debug apps using `com.anticlock.app.debug` and download their own files. Debug and Staging can use the same nonproduction project or separate projects. Each platform and app ID needs its own registration and matching file. [Firebase multiple projects](https://firebase.google.com/docs/projects/multiprojects)

| Build | iOS configuration file | Android configuration file |
| --- | --- | --- |
| Debug | `apps/mobile/ios/Firebase/Debug/GoogleService-Info.plist` | `apps/mobile/android/app/src/debug/google-services.json` |
| Staging | `apps/mobile/ios/Firebase/Staging/GoogleService-Info.plist` | `apps/mobile/android/app/src/staging/google-services.json` |
| Release | `apps/mobile/ios/AnticlockTemp/GoogleService-Info.plist` | `apps/mobile/android/app/google-services.json` |

Debug can launch without a Firebase file. In that case Analytics, Crashlytics, push messaging and Android Remote Config have no Firebase app. Staging requires its own configuration, and both test variants reject the checked-in production project IDs. The app only packages the configuration selected for that build.

The checked-in Release Firebase projects are `anticlock-ba9db` on iOS and `gen-lang-client-0632349067` on Android. Continue using their existing app registrations and messaging configuration. Enable Analytics and Crashlytics in each production project and download refreshed files for the existing app registrations before verifying delivery there. The current iOS plist predates enabling Analytics. Use each project's Firebase app stream when configuring backend Measurement Protocol. For FCM smoke tests in Staging, provision its server credentials and, for iOS device delivery, an APNs key and matching signing capabilities.

## Staging release builds

Supply the HTTPS origin for the staging API. The Staging app disables API access when the origin is absent or invalid. Before testing checkout, verify the staging API uses a Razorpay test account and the matching staging Firebase app streams.

```sh
# From the repository root
pnpm install --frozen-lockfile

cd apps/mobile/android
./gradlew :app:assembleStaging -PKNOCK_STAGING_API_ORIGIN=https://staging-api.example.com
adb install -r app/build/outputs/apk/staging/app-staging.apk
```

```sh
# From the repository root
cd apps/mobile/ios
pod install
xcodebuild -workspace AnticlockTemp.xcworkspace -scheme Knock-Staging \
  -configuration Staging -destination 'generic/platform=iOS' \
  -archivePath /tmp/Knock-Staging.xcarchive \
  SOURCEMAP_FILE=/tmp/Knock-Staging.jsbundle.map \
  KNOCK_STAGING_API_ORIGIN=https://staging-api.example.com archive
```

For an iOS physical device, use the Apple signing profile for `com.anticlock.app.staging`. A simulator compile can use `-destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build` in place of the archive arguments.

## DebugView

Enable **Usage analytics** under **Data sharing** in Account Settings, or under **Data sharing options** on the login screen. Before launching on Android, run `adb shell setprop debug.firebase.analytics.app com.anticlock.app.staging` (or `com.anticlock.app.debug` for Debug). Reset after QA with `adb shell setprop debug.firebase.analytics.app .none.`. On iOS add `-FIRDebugEnabled` to the scheme launch arguments or run `xcrun simctl launch --terminate-running-process booted com.anticlock.app.staging -FIRDebugEnabled` on an installed simulator build. Use `-FIRDebugDisabled` on the next launch to reset. In Firebase DebugView, select the device and verify screen and event payloads. Use ordinary launches and GA4 Realtime for a separate check of reporting beyond DebugView. [Firebase DebugView](https://firebase.google.com/docs/analytics/debugview)

## Crashlytics validation and symbols

Use a Staging build on each platform and launch without an attached debugger. Under **Data sharing**, enable **Crash reports**, select **Send a staging native test crash**, and confirm. Relaunch the app to upload the previous crash, then find it under the correct staging app in the Crashlytics console. Repeat with **Send a staging JavaScript test crash**. Check the build, sanitized context, and readable application frames. [Firebase test crash](https://firebase.google.com/docs/crashlytics/force-a-crash)

- On iOS, Staging and Release device builds run the Firebase Crashlytics upload phase with the bundled configuration. Confirm that `/tmp/Knock-Staging.xcarchive/dSYMs/AnticlockTemp.app.dSYM` exists. If the console reports a missing UUID, compare `dwarfdump --uuid` for the binary and dSYM, then run `Pods/FirebaseCrashlytics/upload-symbols -gsp Firebase/Staging/GoogleService-Info.plist -p ios /tmp/Knock-Staging.xcarchive/dSYMs` from `apps/mobile/ios`. Keep the archive with the release artifacts. [Firebase readable iOS crash reports](https://firebase.google.com/docs/crashlytics/ios/get-deobfuscated-reports)
- On Android, Staging uses the release R8 settings. Keep `app/build/outputs/mapping/staging/mapping.txt` with the APK. Run `./gradlew :app:uploadCrashlyticsMappingFileStaging :app:uploadCrashlyticsSymbolFileStaging` from `apps/mobile/android` with the same staging build options when explicitly uploading Java/Kotlin mappings and native symbols. Verify symbolication in the console for the test build. [Firebase readable Android crash reports](https://firebase.google.com/docs/crashlytics/android/get-deobfuscated-reports), [React Native Firebase Android setup](https://rnfirebase.io/crashlytics/android-setup)

For JavaScript frames, keep the Hermes source map from the exact build beside its archive. Use `/tmp/Knock-Staging.jsbundle.map` for the iOS command above and `app/build/generated/sourcemaps/react/staging/index.android.bundle.map` for Android. To resolve minified frames locally, format the captured JavaScript frames as a React Native stack and run `pnpm exec metro-symbolicate /path/to/build.map < stacktrace.txt` from the repository root. [React Native release symbolication](https://reactnative.dev/docs/debugging-release-builds)
