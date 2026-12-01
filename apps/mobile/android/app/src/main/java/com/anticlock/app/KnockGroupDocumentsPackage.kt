package com.anticlock.app

import android.net.Uri
import android.util.Base64
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.io.File
import java.util.UUID

class KnockGroupDocumentsPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(KnockGroupDocumentsModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class KnockGroupDocumentsModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val root = File(context.cacheDir, "knock-group-documents")
  private val ids = Regex("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
  private val limit = 40 * 1024 * 1024

  init {
    root.deleteRecursively()
  }

  override fun getName() = "KnockGroupDocuments"

  @ReactMethod
  fun stage(filename: String, data: String, promise: Promise) {
    val id = UUID.randomUUID().toString()
    val directory = File(root, id)
    try {
      require(data.length <= ((limit + 2) / 3) * 4)
      val bytes = Base64.decode(data, Base64.NO_WRAP)
      require(bytes.isNotEmpty() && bytes.size <= limit)
      require(directory.mkdirs())
      val safeName = filename.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_")
        .trim().takeLast(96).takeUnless { it.isEmpty() || it == "." || it == ".." } ?: "Attachment"
      val file = File(directory, safeName)
      file.writeBytes(bytes)
      promise.resolve(Arguments.createMap().apply {
        putString("id", id)
        putString("uri", Uri.fromFile(file).toString())
      })
    } catch (_: Exception) {
      directory.deleteRecursively()
      promise.reject("document_unavailable", "Could not prepare the document.")
    }
  }

  @ReactMethod
  fun discard(id: String, promise: Promise) {
    if (ids.matches(id)) File(root, id).deleteRecursively()
    promise.resolve(null)
  }
}
