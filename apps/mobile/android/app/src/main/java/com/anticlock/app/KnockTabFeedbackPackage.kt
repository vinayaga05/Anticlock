package com.anticlock.app

import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.SoundEffectConstants
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class KnockTabFeedbackPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(KnockTabFeedbackModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

private class KnockTabFeedbackModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  override fun getName() = "KnockTabFeedback"

  @ReactMethod
  fun prepare() = Unit

  @ReactMethod
  fun play() {
    val activity = context.currentActivity ?: return
    activity.runOnUiThread {
      if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
      val view = activity.window.decorView
      // No ignore-settings flags or raw vibration: respect system touch haptics.
      view.performHapticFeedback(
        if (Build.VERSION.SDK_INT >= 34) HapticFeedbackConstants.SEGMENT_TICK
        else HapticFeedbackConstants.CLOCK_TICK,
      )
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      // Keep haptics independent of silent/vibrate mode and system sound volume.
      if (audio?.ringerMode == AudioManager.RINGER_MODE_NORMAL &&
          audio.getStreamVolume(AudioManager.STREAM_SYSTEM) > 0) {
        // View.playSoundEffect honors the system's touch-sound preference.
        view.playSoundEffect(SoundEffectConstants.CLICK)
      }
    }
  }
}
