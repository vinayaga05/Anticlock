package com.anticlock.app

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.IllegalViewOperationException
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.ViewManager
import kotlin.math.roundToInt

class KnockGlyphContrastPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(KnockGlyphContrastModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

private class KnockGlyphContrastModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  override fun getName() = "KnockGlyphContrast"
  private val main = Handler(Looper.getMainLooper())
  private var frame: Bitmap? = null

  private fun textures(view: View, output: MutableList<TextureView>) {
    if (!view.isShown || view.alpha < 0.05f) return
    if (view is TextureView && view.isAvailable) output.add(view)
    if (view is ViewGroup) {
      for (index in 0 until view.childCount) textures(view.getChildAt(index), output)
    }
  }

  private fun luminance(pixel: Int) =
    (0.2126 * Color.red(pixel) + 0.7152 * Color.green(pixel) + 0.0722 * Color.blue(pixel)) / 255

  @ReactMethod
  fun sample(regions: ReadableArray, promise: Promise) {
    main.post {
      val activity = context.currentActivity
      if (Build.VERSION.SDK_INT < 26 || activity == null || !activity.hasWindowFocus()) {
        promise.resolve(Arguments.createArray())
        return@post
      }
      val window = activity.window
      val decor = window.decorView
      val width = decor.width
      val height = decor.height
      if (width <= 0 || height <= 0) {
        promise.resolve(Arguments.createArray())
        return@post
      }
      val scale = 320.0 / maxOf(width, height)
      val w = (width * scale).roundToInt().coerceAtLeast(1)
      val h = (height * scale).roundToInt().coerceAtLeast(1)
      val bitmap = frame?.takeIf { it.width == w && it.height == h }
        ?: Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).also { frame = it }
      val origin = IntArray(2)
      decor.getLocationInWindow(origin)
      val position = IntArray(2)
      val points = (0 until regions.size()).map { index ->
        val tag = regions.getMap(index)?.getInt("tag") ?: return@map null
        val view = try {
          UIManagerHelper.getUIManagerForReactTag(context, tag)?.resolveView(tag)
        } catch (_: IllegalViewOperationException) {
          null
        }
        if (view == null || !view.isShown || view.windowToken != decor.windowToken) return@map null
        view.getLocationInWindow(position)
        Triple(
          (position[0] - origin[0] + view.width / 2.0) * scale,
          (position[1] - origin[1] + view.height / 2.0) * scale,
          maxOf(view.width, view.height) * scale * 0.64,
        )
      }
      if (points.none { it != null }) {
        promise.resolve(Arguments.createArray())
        return@post
      }
      try {
        PixelCopy.request(window, bitmap, { status ->
          val result = Arguments.createArray()
          if (status == PixelCopy.SUCCESS) {
            val videoViews by lazy { mutableListOf<TextureView>().also { textures(decor, it) } }
            val videoFrames = mutableMapOf<TextureView, Bitmap?>()
            val videoOrigin = IntArray(2)
            val visible = Rect()
            for (point in points) {
              if (point == null) {
                result.pushNull()
                continue
              }
              val (x, y, radius) = point
              if (x < 0 || y < 0 || x >= w || y >= h || radius <= 0) {
                result.pushNull()
                continue
              }
              val samples = ArrayList<Double>(8)
              for (dx in -1..1) for (dy in -1..1) {
                if (dx == 0 && dy == 0) continue
                val px = (x + dx * radius).roundToInt()
                val py = (y + dy * radius).roundToInt()
                if (px !in 0 until w || py !in 0 until h) continue
                var luma = luminance(bitmap.getPixel(px, py))
                // Some Android compositors omit the video plane from a window copy.
                if (luma < 0.06) {
                  val windowX = px / scale + origin[0]
                  val windowY = py / scale + origin[1]
                  for (video in videoViews.asReversed()) {
                    if (video.width <= 0 || video.height <= 0 || !video.getLocalVisibleRect(visible)) continue
                    video.getLocationInWindow(videoOrigin)
                    val localX = windowX - videoOrigin[0]
                    val localY = windowY - videoOrigin[1]
                    if (!visible.contains(localX.toInt(), localY.toInt())) continue
                    val decoded = videoFrames.getOrPut(video) { video.getBitmap(48, 48) } ?: continue
                    val sx = (localX * decoded.width / video.width).toInt().coerceIn(0, decoded.width - 1)
                    val sy = (localY * decoded.height / video.height).toInt().coerceIn(0, decoded.height - 1)
                    luma = luminance(decoded.getPixel(sx, sy))
                    break
                  }
                }
                samples.add(luma)
              }
              if (samples.isEmpty()) result.pushNull()
              else result.pushDouble(samples.sorted()[samples.size / 2])
            }
            videoFrames.values.forEach { it?.recycle() }
          }
          promise.resolve(result)
        }, main)
      } catch (_: IllegalArgumentException) {
        promise.resolve(Arguments.createArray())
      }
    }
  }
}
