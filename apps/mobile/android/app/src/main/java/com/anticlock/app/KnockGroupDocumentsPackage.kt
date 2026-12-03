package com.anticlock.app

import android.content.ContentValues
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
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
  private val active = mutableSetOf<String>()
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
      active.add(id)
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
    if (ids.matches(id)) {
      active.remove(id)
      File(root, id).deleteRecursively()
    }
    promise.resolve(null)
  }

  @ReactMethod
  fun freeTempStorage(promise: Promise) {
    var removed = 0L
    for (directory in root.listFiles().orEmpty()) {
      if (!ids.matches(directory.name) || directory.name in active) continue
      for (file in directory.listFiles().orEmpty()) {
        if (!file.isFile) continue
        val bytes = file.length()
        if (file.delete()) removed += bytes
      }
      directory.delete()
    }
    promise.resolve(removed.toDouble())
  }

  @ReactMethod
  fun saveToPhotos(id: String, mimeType: String, promise: Promise) {
    val video = mimeType.startsWith("video/")
    val source = if (id in active && (video || mimeType.startsWith("image/"))) {
      File(root, id).listFiles()?.singleOrNull()?.takeIf { it.isFile }
    } else null
    if (source == null) {
      promise.reject("media_unavailable", "This media is no longer available.")
      return
    }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        saveScopedMedia(source, mimeType, video)
      } else {
        saveLegacyMedia(source, mimeType, video)
      }
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("media_save_failed", "Could not save this media to Photos.", error)
    }
  }

  private fun saveScopedMedia(source: File, mimeType: String, video: Boolean) {
    val resolver = reactApplicationContext.contentResolver
    val collection = if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    val folder = if (video) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, source.name)
      put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
      put(MediaStore.MediaColumns.RELATIVE_PATH, "$folder/Knock")
      put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val destination = checkNotNull(resolver.insert(collection, values))
    try {
      checkNotNull(resolver.openOutputStream(destination)).use { output ->
        source.inputStream().use { it.copyTo(output) }
      }
      values.clear()
      values.put(MediaStore.MediaColumns.IS_PENDING, 0)
      check(resolver.update(destination, values, null, null) == 1)
    } catch (error: Exception) {
      runCatching { resolver.delete(destination, null, null) }
      throw error
    }
  }

  @Suppress("DEPRECATION")
  private fun saveLegacyMedia(source: File, mimeType: String, video: Boolean) {
    val folder = if (video) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES
    val directory = File(Environment.getExternalStoragePublicDirectory(folder), "Knock")
    check(directory.isDirectory || directory.mkdirs())
    val suffix = source.extension.takeIf { it.isNotEmpty() }?.let { ".$it" }
    val destination = File.createTempFile("Knock-${source.nameWithoutExtension.take(64)}-", suffix, directory)
    try {
      source.copyTo(destination, overwrite = true)
      MediaScannerConnection.scanFile(reactApplicationContext, arrayOf(destination.absolutePath), arrayOf(mimeType), null)
    } catch (error: Exception) {
      destination.delete()
      throw error
    }
  }
}
