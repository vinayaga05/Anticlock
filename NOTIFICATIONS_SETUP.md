# Anticlock notifications

The Android app uses Firebase project `anticlock-ba9db` and application ID `com.anticlock.app`. The Android Firebase config is at `apps/mobile/android/app/google-services.json`.

## Enable delivery

1. In the Firebase project, ensure the Firebase Cloud Messaging API is enabled. Set `FIREBASE_SERVICE_ACCOUNT_JSON` in the API environment to the single-line service account JSON for the project with permission to send FCM messages. Keep it in the deployment secret store or protected server environment file. Both Compose files pass this variable to the API.
2. Apply the API database migration with `pnpm --filter @anticlock/api db:migrate` using the intended database. A release container applies migrations through its entrypoint.
3. In Stream Chat, add an HTTPS webhook for `message.new` at `https://api.anticlock.online/webhooks/stream/chat`. The API verifies Stream's signature with the existing `STREAM_API_KEY` and `STREAM_API_SECRET`. Use a separate event hook if the Stream app already sends events to another endpoint.
4. Install the updated Android build. Sign in and complete onboarding. In **Account settings → Push notifications**, enable permission, then use Android's notification settings to manage **Bookings**, **Messages**, and **Activity**.

Booking changes and follow requests use the existing Hono event producers. Chat notifications come from Stream's signed webhook and are deduplicated by message and recipient. The Knock notification center has paginated history, an API-backed unread count, and actions to mark one or all as read. Android registration is tied to the mobile session and resynchronizes when the token changes or the app returns to the foreground. Devices that registered before this release refresh their server registration after opening the updated app.

The app uses a generic lock-screen message. A push tap loads the notification from the signed-in account before opening its booking, chat, follow requests, or the Knock inbox. iOS push delivery also requires the matching Firebase iOS configuration and APNs credentials for the app.

## Verify

1. In the admin **Push Notifications** page, select the signed-in test account and send a test notification. **Recent Notifications** reports whether Firebase accepted the push, the number of devices, and provider error codes. Acceptance confirms the send request, and the Android tray confirms device delivery.
2. While the app is foregrounded, check **Knock → Notifications** for the unread badge and the saved notification. With the app backgrounded or removed from Recents, tap the Android notification and confirm it opens Knock and marks the record read.
3. Repeat with a real booking update, a message from another account, and a follow request to a private profile. Verify each tap opens the corresponding booking, chat thread, or followers screen. Sign out and send another test to confirm the old session no longer receives pushes.
4. If Firebase accepted no pushes, check the recorded status, Android permission and category settings, the service account's project and permissions, and whether the device has opened the updated app. The in-app history is retained when push delivery fails.
