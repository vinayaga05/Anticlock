package com.anticlock.app

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.bridge.ReactContext
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          add(GenieSpeechPackage())
          add(KnockVoiceNotesPackage())
          add(KnockUpdatePackage())
          add(KnockBuildInfoPackage())
          add(KnockChatLocationPackage())
          add(KnockGroupDocumentsPackage())
          add(KnockChatContactsPackage())
          add(KnockReferralPackage())
          add(KnockTabFeedbackPackage())
          add(KnockGlyphContrastPackage())
          add(ClipSwipePreviewPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    val notifications = getSystemService(NotificationManager::class.java)
    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
      notifications.createNotificationChannels(
        listOf(
          NotificationChannel("bookings", getString(R.string.notification_channel_bookings), NotificationManager.IMPORTANCE_DEFAULT),
          NotificationChannel("messages", getString(R.string.notification_channel_messages), NotificationManager.IMPORTANCE_DEFAULT),
          NotificationChannel("activity", getString(R.string.notification_channel_activity), NotificationManager.IMPORTANCE_DEFAULT),
        ),
      )
    }
    loadReactNative(this)
    reactHost.addReactInstanceEventListener(object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) {
        context.addExtraWindowEventListener(KeyboardInsets)
      }
    })
  }
}
