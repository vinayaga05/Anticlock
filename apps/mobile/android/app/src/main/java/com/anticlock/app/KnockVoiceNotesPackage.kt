package com.anticlock.app

import android.Manifest
import android.content.pm.PackageManager
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import androidx.core.content.ContextCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.io.File

class KnockVoiceNotesPackage : ReactPackage {
  @Suppress("OVERRIDE_DEPRECATION")
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(KnockVoiceNotesModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

private class KnockVoiceNotesModule(
  private val context: ReactApplicationContext,
) : ReactContextBaseJavaModule(context), LifecycleEventListener {
  private val root = File(context.cacheDir, "knock-voice-notes")
  private val uuid = Regex("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
  private var recorder: MediaRecorder? = null
  private var recordingId: String? = null
  private var resumedAt = 0L
  private var elapsed = 0L

  init {
    root.deleteRecursively()
    context.addLifecycleEventListener(this)
  }

  override fun getName() = "KnockVoiceNotes"

  private fun recordingFile(id: String) = File(root, "$id.m4a")

  private fun releaseRecorder() {
    recorder?.release()
    recorder = null
    recordingId = null
    resumedAt = 0
    elapsed = 0
  }

  @Suppress("DEPRECATION")
  @Synchronized
  @ReactMethod
  fun start(id: String, promise: Promise) {
    if (!id.matches(uuid) || recorder != null) {
      promise.reject("recording_busy", "A recording is already in progress.")
      return
    }
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      promise.reject("microphone_denied", "Allow microphone access to record a voice message.")
      return
    }
    val file = recordingFile(id)
    try {
      check(root.isDirectory || root.mkdirs())
      recordingId = id
      val active = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
      recorder = active
      active.setAudioSource(MediaRecorder.AudioSource.MIC)
      active.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
      active.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
      active.setAudioChannels(1)
      active.setAudioSamplingRate(44100)
      active.setAudioEncodingBitRate(64000)
      active.setOutputFile(file.absolutePath)
      active.prepare()
      active.start()
      resumedAt = SystemClock.elapsedRealtime()
      promise.resolve(null)
    } catch (_: Exception) {
      releaseRecorder()
      file.delete()
      promise.reject("recording_failed", "Could not start recording.")
    }
  }

  private fun changeRecording(id: String, promise: Promise, change: (MediaRecorder) -> Unit) {
    val active = recorder
    if (id != recordingId || active == null) {
      promise.reject("recording_ended", "This recording has ended.")
      return
    }
    try {
      change(active)
      promise.resolve(null)
    } catch (_: Exception) {
      cancel(id)
      promise.reject("recording_failed", "The recording was interrupted.")
    }
  }

  @Synchronized
  @ReactMethod
  fun pause(id: String, promise: Promise) = changeRecording(id, promise) { active ->
    active.pause()
    elapsed += SystemClock.elapsedRealtime() - resumedAt
    resumedAt = 0
  }

  @Synchronized
  @ReactMethod
  fun resume(id: String, promise: Promise) = changeRecording(id, promise) { active ->
    active.resume()
    resumedAt = SystemClock.elapsedRealtime()
  }

  @Synchronized
  @ReactMethod
  fun finish(id: String, promise: Promise) {
    val active = recorder
    if (id != recordingId || active == null) {
      promise.reject("recording_ended", "This recording has ended.")
      return
    }
    val file = recordingFile(id)
    val duration = elapsed + if (resumedAt > 0) SystemClock.elapsedRealtime() - resumedAt else 0L
    try {
      active.stop()
      releaseRecorder()
      check(file.length() > 0 && duration >= 300)
      promise.resolve(Arguments.createMap().apply {
        putString("uri", Uri.fromFile(file).toString())
        putDouble("durationMs", duration.toDouble())
        putDouble("fileSize", file.length().toDouble())
      })
    } catch (_: Exception) {
      releaseRecorder()
      file.delete()
      promise.reject("recording_failed", "Record at least a moment of audio and try again.")
    }
  }

  private fun cancel(id: String) {
    if (id == recordingId) releaseRecorder()
    if (id.matches(uuid)) recordingFile(id).delete()
  }

  @Synchronized
  @ReactMethod
  fun discard(id: String, promise: Promise) {
    cancel(id)
    promise.resolve(null)
  }

  override fun onHostResume() = Unit

  @Synchronized
  override fun onHostPause() {
    recordingId?.let { cancel(it) }
  }

  override fun onHostDestroy() = onHostPause()

  override fun invalidate() {
    onHostPause()
    context.removeLifecycleEventListener(this)
    super.invalidate()
  }
}
